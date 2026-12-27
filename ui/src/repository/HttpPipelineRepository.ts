import type {
  NodeCatalog,
  NodeLogs,
  PipelineDraft,
  ValidationIssue,
  ValidationResult,
} from '../domain/pipeline';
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
export interface HttpPipelineRepositoryOptions {
  baseUrl?: string;
}
const segment = encodeURIComponent;
const pipelinePath = (id: string, suffix: string) =>
  `/pipelines/${segment(id)}/${suffix}`;

export class HttpPipelineRepository implements PipelineRepository {
  readonly baseUrl: string;
  constructor(options: HttpPipelineRepositoryOptions = {}) {
    this.baseUrl = (
      options.baseUrl ??
      import.meta.env.VITE_API_BASE_URL ??
      'http://apiserver.local/api/v1'
    ).replace(/\/$/, '');
  }
  async request(path: string, init?: RequestInit): Promise<Response> {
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
  private async json<T>(path: string, init?: RequestInit): Promise<T> {
    return (await this.request(path, init)).json() as Promise<T>;
  }
  private body(method: string, body: unknown): RequestInit {
    return { method, body: JSON.stringify(body) };
  }
  async getNodeCatalog(version?: string): Promise<NodeCatalog> {
    return editorCatalog(
      await this.json(
        `/node-catalog${version ? `?version=${segment(version)}` : ''}`,
      ),
    );
  }
  private async hydrateDraft(
    pipelineId: string,
    wire: Omit<PipelineDraft, 'pipelineId'>,
  ): Promise<PipelineDraft> {
    const definition = editorDefinition(wire.definition);
    definition.nodes = await Promise.all(
      definition.nodes.map(async (node) => {
        if (!['builtin.python', 'builtin.text-input'].includes(node.type))
          return node;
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
        if (node.type === 'builtin.text-input')
          return {
            ...node,
            ui: {
              ...node.ui,
              textContent: content ?? node.ui?.textContent ?? '',
            },
          };
        return {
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
      }),
    );
    return { ...wire, pipelineId, definition };
  }
  async getDraft(pipelineId: string): Promise<PipelineDraft> {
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
    for (const node of draft.definition.nodes) {
      if (!['builtin.python', 'builtin.text-input'].includes(node.type))
        continue;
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
    }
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
  run(
    pipelineId: string,
    revision: number,
    inputs: Record<string, string>,
  ): Promise<Run> {
    return this.json(
      pipelinePath(pipelineId, 'run'),
      this.body('POST', { revision, inputs }),
    );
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
  async getLatestDraft(pipelineId: string) {
    let revision: { revision: number; definition: PipelineDraft['definition'] };
    try {
      revision = await this.json(pipelinePath(pipelineId, 'revisions/latest'));
    } catch (error) {
      if (error instanceof ApiError && error.status === 404) return this.getDraft(pipelineId);
      throw error;
    }
    return this.hydrateDraft(pipelineId, {
      definition: revision.definition,
      baseRevision: revision.revision,
    });
  }
  async getRevisionInputs(pipelineId: string, revision: number) {
    const { inputs } = await this.json<{ inputs: Record<string, string> }>(
      pipelinePath(pipelineId, `revisions/${revision}`),
    );
    return inputs;
  }
  async getRevisionDefinition(
    pipelineId: string,
    revision: number,
    signal?: AbortSignal,
  ): Promise<PipelineDraft['definition']> {
    const wire = await this.json<{ definition: PipelineDraft['definition'] }>(
      pipelinePath(pipelineId, `revisions/${revision}`),
      { signal },
    );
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
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = filename;
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
}

export const httpPipelineRepository = new HttpPipelineRepository();
