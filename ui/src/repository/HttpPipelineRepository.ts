import { downloadBlob } from '../downloadBlob';
import type {
  NodeCatalog,
  NodeLogs,
  PipelineDraft,
  ValidationIssue,
  ValidationResult,
} from '../domain/pipeline';
import { BoundedCache } from './BoundedCache';
import type { PipelineRepository } from './PipelineRepository';
import type {
  Artifact,
  Folder,
  PipelineSummary,
  Run,
  RunOutput,
} from '../runtime/types';
import {
  backendDefinition,
  editorCatalog,
  editorDefinition,
} from '../runtime/contract';

export class ApiError extends Error {
  constructor(
    public status: number,
    message: string,
    public issues: ValidationIssue[] = [],
  ) {
    super(message);
  }
}
interface HttpPipelineRepositoryOptions {
  baseUrl?: string;
}
const segment = encodeURIComponent;
const pipelinePath = (id: string, suffix: string) =>
  `/pipelines/${segment(id)}/${suffix}`;

// Drain started requests before reporting failure so a retry cannot race an earlier save.
async function forEachContent<T>(items: T[], work: (item: T, index: number) => Promise<void>) {
  let index = 0;
  let stopped = false;
  const worker = async () => {
    while (!stopped && index < items.length) {
      try {
        const next = index++;
        await work(items[next]!, next);
      } catch (error) {
        stopped = true;
        throw error;
      }
    }
  };
  const results = await Promise.allSettled(Array.from({ length: Math.min(4, items.length) }, worker));
  const failure = results.find((result) => result.status === 'rejected');
  if (failure) throw failure.reason;
}

interface Revision {
  revision: number;
  definition: PipelineDraft['definition'];
  inputs: Record<string, string>;
}

export class HttpPipelineRepository implements PipelineRepository {
  private readonly reads = new Map<string, Promise<unknown>>();
  private readonly catalogs = new BoundedCache<NodeCatalog>(4);
  private readonly revisions = new BoundedCache<Revision>(8);
  private currentCatalog?: { value: NodeCatalog; expires: number };

  private shareRead<T>(key: string, load: () => Promise<T>): Promise<T> {
    const pending = this.reads.get(key);
    if (pending) return pending as Promise<T>;
    const request = load().finally(() => {
      if (this.reads.get(key) === request) this.reads.delete(key);
    });
    this.reads.set(key, request);
    return request;
  }

  readonly baseUrl: string;
  constructor(options: HttpPipelineRepositoryOptions = {}) {
    this.baseUrl = (
      options.baseUrl ??
      import.meta.env.VITE_API_BASE_URL ??
      'http://apiserver.local/api/v1'
    ).replace(/\/$/, '');
  }
  async request(path: string, init?: RequestInit): Promise<Response> {
    // A read started before a write must not satisfy a subsequent refresh.
    if (init?.method && init.method !== 'GET') this.reads.clear();
    if (init?.signal) {
      // Let a panel closed or remounted in the same tick cancel before fetch starts.
      await Promise.resolve();
      init.signal.throwIfAborted();
    }
    const headers = new Headers(init?.headers);
    if (typeof init?.body === 'string')
      headers.set('Content-Type', 'application/json');
    const response = await fetch(`${this.baseUrl}${path}`, {
      ...init,
      headers,
    });
    if (!response.ok) {
      let body: { message?: string; issues?: ValidationIssue[] } = {};
      try {
        const parsed: unknown = await response.json();
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed))
          body = parsed;
      } catch {
        /* Non-JSON gateway error. */
      }
      throw new ApiError(
        response.status,
        typeof body.message === 'string'
          ? body.message
          : `${response.status} ${response.statusText}`,
        Array.isArray(body.issues) ? body.issues : [],
      );
    }
    return response;
  }
  private json<T>(path: string, init?: RequestInit): Promise<T> {
    const load = async () => (await this.request(path, init)).json() as Promise<T>;
    // Callers with an AbortSignal own their request independently.
    return init?.method || init?.signal ? load() : this.shareRead(path, load);
  }
  private body(method: string, body: unknown): RequestInit {
    return { method, body: JSON.stringify(body) };
  }
  async getNodeCatalog(version?: string): Promise<NodeCatalog> {
    if (!version && this.currentCatalog && Date.now() < this.currentCatalog.expires)
      return this.currentCatalog.value;
    const cached = version && this.catalogs.get(version);
    if (cached) return cached;
    const catalog = editorCatalog(
      await this.json<NodeCatalog>(
        `/node-catalog${version ? `?version=${segment(version)}` : ''}`,
      ),
    );
    this.catalogs.set(catalog.catalogVersion, catalog);
    if (!version) this.currentCatalog = { value: catalog, expires: Date.now() + 60_000 };
    return catalog;
  }
  private async hydrateDraft(
    pipelineId: string,
    wire: Omit<PipelineDraft, 'pipelineId'>,
  ): Promise<PipelineDraft> {
    const definition = editorDefinition(wire.definition);
    await forEachContent(definition.nodes, async (node, index) => {
      if (!['builtin.python', 'builtin.text-input'].includes(node.type))
        return;
      let content: string | null = null;
      try {
        content = await (
          await this.request(
            pipelinePath(pipelineId, `nodes/${segment(node.id)}/content`),
          )
        ).text();
      } catch (error) {
        if (!(error instanceof ApiError && error.status === 404)) throw error;
      }
      if (node.type === 'builtin.text-input') {
        definition.nodes[index] = {
          ...node,
          ui: {
            ...node.ui,
            textContent: content ?? node.ui?.textContent ?? '',
          },
        };
        return;
      }
      definition.nodes[index] = {
        ...node,
        implementation: {
          language: 'python',
          code: content ?? node.implementation?.code ?? '',
          pythonVersion:
            typeof node.config.pythonVersion === 'string'
              ? node.config.pythonVersion
              : (node.implementation?.pythonVersion ?? '3.12'),
          requirements: Array.isArray(node.config.requirements)
            ? (node.config.requirements as string[])
            : (node.implementation?.requirements ?? []),
        },
      };
    });
    return { ...wire, pipelineId, definition };
  }
  getDraft(pipelineId: string): Promise<PipelineDraft> {
    return this.shareRead(`draft:${pipelineId}`, () => this.loadDraft(pipelineId));
  }
  private async loadDraft(pipelineId: string): Promise<PipelineDraft> {
    try {
      return await this.hydrateDraft(
        pipelineId,
        await this.json(pipelinePath(pipelineId, 'draft')),
      );
    } catch (error) {
      if (!(error instanceof ApiError && error.status === 404)) throw error;
      // A newly created pipeline exists but has neither a draft nor revisions.
      // listRevisions also checks existence; a genuinely missing pipeline stays an error.
      const revisions = await this.listRevisions(pipelineId);
      if (revisions.revisions.length) throw error;
      const catalog = await this.getNodeCatalog();
      return {
        pipelineId,
        baseRevision: null,
        definition: {
          schemaVersion: '0.2',
          nodeCatalogVersion: catalog.catalogVersion,
          inputs: {},
          nodes: [],
          edges: [],
        },
      };
    }
  }
  async saveDraft(draft: PipelineDraft) {
    const definition = backendDefinition(draft.definition);
    await this.request(
      pipelinePath(draft.pipelineId, 'draft'),
      this.body('PUT', { baseRevision: draft.baseRevision, definition }),
    );
    // Do not report a successful save until every content upload has succeeded.
    await forEachContent(draft.definition.nodes, async (node) => {
      if (!['builtin.python', 'builtin.text-input'].includes(node.type))
        return;
      const content =
        node.type === 'builtin.python'
          ? (node.implementation?.code ?? '')
          : String(node.ui?.textContent ?? '');
      const form = new FormData();
      form.append(
        'file',
        new Blob([content], { type: 'text/plain' }),
        node.type === 'builtin.python' ? 'code.py' : 'input.txt',
      );
      await this.request(
        pipelinePath(draft.pipelineId, `nodes/${segment(node.id)}/content`),
        { method: 'POST', body: form },
      );
    });
  }
  async resetDraft(pipelineId: string) {
    return this.hydrateDraft(
      pipelineId,
      await this.json(pipelinePath(pipelineId, 'draft'), { method: 'DELETE' }),
    );
  }
  validateDraft(draft: PipelineDraft): Promise<ValidationResult> {
    return this.json(pipelinePath(draft.pipelineId, 'draft/validate'), {
      method: 'POST',
    });
  }
  async getNodeLogs(
    runId: string,
    nodeId: string,
    signal?: AbortSignal,
  ): Promise<NodeLogs | null> {
    try {
      const text = await (
        await this.request(
          `/runs/${segment(runId)}/nodes/${segment(nodeId)}/logs`,
          { signal },
        )
      ).text();
      return { runId, nodeId, attempt: 1, text, entries: [] };
    } catch (error) {
      if (
        error instanceof ApiError &&
        error.status === 404 &&
        !error.message.includes('run not found')
      )
        return null;
      throw error;
    }
  }
  listFolders(parentId?: string): Promise<Folder[]> {
    return this.json(
      `/folders${parentId ? `?parentId=${segment(parentId)}` : ''}`,
    );
  }
  createFolder(name: string, parentId?: string): Promise<Folder> {
    return this.json('/folders', this.body('POST', { name, parentId }));
  }
  listArtifacts(folderId?: string): Promise<Artifact[]> {
    return this.json(
      `/artifacts${folderId ? `?folderId=${segment(folderId)}` : ''}`,
    );
  }
  getArtifact(id: string): Promise<Artifact> {
    return this.json(`/artifacts/${segment(id)}`);
  }
  uploadArtifact(file: File, folderId?: string): Promise<Artifact> {
    const form = new FormData();
    form.append('file', file);
    return this.json(
      `/artifacts${folderId ? `?folderId=${segment(folderId)}` : ''}`,
      { method: 'POST', body: form },
    );
  }
  listPipelines(folderId?: string): Promise<PipelineSummary[]> {
    return this.json(
      `/pipelines${folderId ? `?folderId=${segment(folderId)}` : ''}`,
    );
  }
  createPipeline(name: string, folderId?: string): Promise<PipelineSummary> {
    return this.json('/pipelines', this.body('POST', { name, folderId }));
  }

  publish(pipelineId: string): Promise<{ revision: number }> {
    return this.json(pipelinePath(pipelineId, 'draft/publish'), {
      method: 'POST',
    });
  }
  async run(
    pipelineId: string,
    revision: number,
    inputs: Record<string, string>,
  ): Promise<Run> {
    const run = await this.json<Run>(
      pipelinePath(pipelineId, 'run'),
      this.body('POST', { revision, inputs }),
    );
    this.invalidateRevision(pipelineId, revision);
    return run;
  }
  cancelRun(runId: string): Promise<{ accepted: boolean }> {
    return this.json(`/runs/${segment(runId)}/cancel`, { method: 'POST' });
  }
  cancelNode(runId: string, nodeId: string): Promise<{ accepted: boolean }> {
    return this.json(`/runs/${segment(runId)}/nodes/${segment(nodeId)}/cancel`, {
      method: 'POST',
    });
  }
  listRuns(pipelineId: string): Promise<Run[]> {
    return this.json(pipelinePath(pipelineId, 'runs'));
  }
  listRevisions(pipelineId: string): Promise<{ revisions: number[] }> {
    return this.json(pipelinePath(pipelineId, 'revisions'));
  }
  private async latestRevision(pipelineId: string) {
    const wire = await this.json<Revision>(pipelinePath(pipelineId, 'revisions/latest'));
    this.revisions.set(pipelinePath(pipelineId, `revisions/${wire.revision}`), wire);
    return wire;
  }
  async getLatestDraft(pipelineId: string) {
    let revision: Revision;
    try {
      revision = await this.latestRevision(pipelineId);
    } catch (error) {
      if (error instanceof ApiError && error.status === 404) return this.getDraft(pipelineId);
      throw error;
    }
    return this.hydrateDraft(pipelineId, {
      definition: revision.definition,
      baseRevision: revision.revision,
    });
  }
  async getLatestRevisionInputs(pipelineId: string) {
    return (await this.latestRevision(pipelineId)).inputs ?? {};
  }
  invalidateRevision(pipelineId: string, revision: number) {
    this.revisions.delete(pipelinePath(pipelineId, `revisions/${revision}`));
  }
  async getRevision(pipelineId: string, revision: number) {
    const path = pipelinePath(pipelineId, `revisions/${revision}`);
    const cached = this.revisions.get(path);
    if (cached) return cached;
    // History, logs and input previews can request the same revision concurrently.
    const wire = await this.json<Revision>(path);
    this.revisions.set(path, wire);
    return wire;
  }
  async getRevisionDefinition(
    pipelineId: string,
    revision: number,
    signal?: AbortSignal,
  ): Promise<PipelineDraft['definition']> {
    signal?.throwIfAborted();
    const wire = await this.getRevision(pipelineId, revision);
    signal?.throwIfAborted();
    return editorDefinition(wire.definition);
  }
  getOutputs(runId: string, signal?: AbortSignal): Promise<{ outputs: RunOutput[] }> {
    return this.json(`/runs/${segment(runId)}/outputs`, { signal });
  }
  statusUrl(runId: string) {
    return this.runSocketUrl(runId, 'status');
  }
  linesUrl(runId: string) {
    return this.runSocketUrl(runId, 'lines');
  }
  private runSocketUrl(runId: string, stream: 'status' | 'lines') {
    const url = new URL(
      `${this.baseUrl}/runs/${segment(runId)}/${stream}`,
      window.location.href,
    );
    url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:';
    return url.href;
  }
  async download(path: string, filename: string) {
    const blob = await (await this.request(path)).blob();
    downloadBlob(blob, filename);
  }
}

export const httpPipelineRepository = new HttpPipelineRepository();
