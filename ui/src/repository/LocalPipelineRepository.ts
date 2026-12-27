import { demoRunId, mockNodeLogs } from '../mocks/nodeLogs';
import type { NodeCatalog, PipelineDraft } from '../domain/pipeline';
import { validateDefinition } from '../editor/validation';
import { migrateDefinition } from '../editor/migrateDefinition';
import { mockNodeCatalog } from '../mocks/nodeCatalog';
import { sampleDraft } from '../mocks/sampleDraft';
import { controlFlowDraft } from '../mocks/controlFlowDraft';
import { runtimeIssues } from '../runtime/contract';
import type { HttpPipelineRepository } from './HttpPipelineRepository';
import type { PipelineRepository } from './PipelineRepository';

const storageKey = (pipelineId: string) =>
  `p-graph:mock-draft:${pipelineId}:v1`;

function cloneDraft(draft: PipelineDraft): PipelineDraft {
  return structuredClone(draft);
}

function initialDraft(pipelineId: string): PipelineDraft {
  return cloneDraft(
    pipelineId === controlFlowDraft.pipelineId ? controlFlowDraft : sampleDraft,
  );
}

export class LocalPipelineRepository implements PipelineRepository {
  constructor(private readonly source?: {
    pipelineId: string;
    repository: Pick<HttpPipelineRepository, 'getLatestDraft' | 'getNodeCatalog'>;
  }) {}

  hasDraft(pipelineId: string) {
    try {
      return localStorage.getItem(storageKey(pipelineId)) !== null;
    } catch {
      return false;
    }
  }

  private initialDraft(pipelineId: string) {
    return this.source
      ? this.source.repository.getLatestDraft(this.source.pipelineId)
      : initialDraft(pipelineId);
  }

  async getNodeLogs(runId: string, nodeId: string) {
    if (runId !== demoRunId) return null;
    return structuredClone(
      Object.hasOwn(mockNodeLogs, nodeId)
        ? (mockNodeLogs[nodeId] ?? null)
        : null,
    );
  }

  async getNodeCatalog(version?: string) {
    if (this.source) {
      const prefix = `${storageKey(this.source.pipelineId)}:catalog:`;
      const key = prefix + (version ?? 'current');
      try {
        const saved = localStorage.getItem(key);
        if (saved) return JSON.parse(saved) as NodeCatalog;
      } catch {
        // The API is the source when the local catalog cache cannot be read.
      }
      const catalog = await this.source.repository.getNodeCatalog(version);
      try {
        const serialized = JSON.stringify(catalog);
        localStorage.setItem(key, serialized);
        localStorage.setItem(prefix + catalog.catalogVersion, serialized);
      } catch {
        // A catalog can be used without persisting the cache.
      }
      return catalog;
    }
    if (version && version !== mockNodeCatalog.catalogVersion) {
      throw new Error(`Mock-каталог версии ${version} не найден`);
    }

    return structuredClone(mockNodeCatalog);
  }

  async getDraft(pipelineId: string) {
    const stored = localStorage.getItem(storageKey(pipelineId));

    if (!stored) return this.initialDraft(pipelineId);

    let draft: PipelineDraft;
    try {
      draft = JSON.parse(stored) as PipelineDraft;
    } catch {
      localStorage.removeItem(storageKey(pipelineId));
      return this.initialDraft(pipelineId);
    }

    if (
      !this.source && draft.definition.schemaVersion === '0.1' &&
      draft.definition.nodeCatalogVersion === '0.1'
    ) {
      const migrated = {
        ...draft,
        definition: migrateDefinition(draft.definition),
      };
      const backupKey = `${storageKey(pipelineId)}:backup:0.1`;
      if (localStorage.getItem(backupKey) === null) {
        localStorage.setItem(backupKey, stored);
      }
      localStorage.setItem(storageKey(pipelineId), JSON.stringify(migrated));
      return migrated;
    }

    return draft;
  }

  async saveDraft(draft: PipelineDraft) {
    localStorage.setItem(storageKey(draft.pipelineId), JSON.stringify(draft));
  }

  async resetDraft(pipelineId: string) {
    const draft = await this.initialDraft(pipelineId);
    if (this.source)
      await this.getNodeCatalog(draft.definition.nodeCatalogVersion);
    localStorage.removeItem(storageKey(pipelineId));
    return draft;
  }

  async validateDraft(draft: PipelineDraft) {
    if (this.source) {
      const catalog = await this.getNodeCatalog(draft.definition.nodeCatalogVersion);
      const issues = runtimeIssues(draft.definition, catalog);
      return { valid: issues.length === 0, issues };
    }
    return validateDefinition(draft.definition, mockNodeCatalog);
  }
}

export const localPipelineRepository = new LocalPipelineRepository();
