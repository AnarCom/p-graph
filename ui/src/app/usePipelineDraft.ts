import { useEffect, useRef, useState } from 'react';
import { serializeDefinition } from '../editor/serialization';
import { useEditorStore } from '../editor/store';
import { ApiError, httpPipelineRepository } from '../repository/HttpPipelineRepository';
import type { PipelineRepository } from '../repository/PipelineRepository';
import { runtimeIssues } from '../runtime/contract';

type SaveStatus = 'idle' | 'saving' | 'saved' | 'error';

async function readDraft(
  repository: PipelineRepository,
  pipelineId: string,
  action: 'getDraft' | 'resetDraft',
) {
  const [draft, current] = await Promise.all([
    repository[action](pipelineId),
    repository.getNodeCatalog(),
  ]);
  const version = draft.definition.nodeCatalogVersion;
  const catalog = current.catalogVersion === version
    ? current
    : await repository.getNodeCatalog(version);
  return { draft, catalog };
}

interface Options {
  pipelineId: string;
  repository: PipelineRepository;
  isMock: boolean;
  hasDemoLogs: boolean;
  setToast: (toast: { message: string }) => void;
  onIssues: () => void;
  onReset: () => void;
}

export function usePipelineDraft({
  pipelineId, repository, isMock, hasDemoLogs, setToast, onIssues, onReset,
}: Options) {
  const hydrate = useEditorStore((state) => state.hydrate);
  const dirty = useEditorStore((state) => state.dirty);
  const [loadedPipelineId, setLoadedPipelineId] = useState<string | null>(null);
  const [reload, setReload] = useState(0);
  const [baseRevision, setBaseRevision] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const operationLock = useRef(false);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [saveStatus, setSaveStatus] = useState<SaveStatus>('idle');

  useEffect(() => {
    if (!pipelineId) {
      setLoading(false);
      return;
    }
    let active = true;
    setLoading(true);
    setLoadError(null);
    setSaveStatus('idle');

    readDraft(repository, pipelineId, 'getDraft')
      .then(({ draft, catalog }) => {
        if (!active) return;
        hydrate(draft.definition, catalog);
        setBaseRevision(draft.baseRevision);
        setLoadedPipelineId(pipelineId);
      })
      .catch((error: unknown) => {
        if (active) {
          setLoadError(
            error instanceof Error
              ? error.message
              : 'Не удалось загрузить pipeline',
          );
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
    };
  }, [hydrate, pipelineId, repository, reload]);

  useEffect(() => {
    if (dirty) setSaveStatus('idle');
  }, [dirty]);

  async function execute(action: 'save' | 'validate' | 'run'): Promise<number | null> {
    const { definition, catalog, markSaved, setIssues } = useEditorStore.getState();
    if (!definition || !catalog || operationLock.current) return null;
    operationLock.current = true;
    setBusy(true);
    setSaveStatus('saving');
    try {
      const draft = {
        pipelineId,
        baseRevision,
        definition: serializeDefinition(definition),
      };
      await repository.saveDraft(draft);
      if (useEditorStore.getState().definition === definition) markSaved();
      setSaveStatus('saved');
      if (action === 'save') {
        setToast({
          message: isMock
            ? 'Черновик сохранён в localStorage'
            : 'Черновик сохранён на сервере',
        });
        return null;
      }
      const localIssues = isMock ? [] : runtimeIssues(definition, catalog);
      const result = await repository.validateDraft(draft);
      const nextIssues = [...localIssues, ...result.issues];
      setIssues(nextIssues);
      if (nextIssues.length || !result.valid) {
        onIssues();
        setToast({ message: `Найдено проблем: ${nextIssues.length}` });
        return null;
      }
      if (action === 'run') {
        const published = await httpPipelineRepository.publish(pipelineId);
        setBaseRevision(published.revision);
        return published.revision;
      }
      setToast({ message: 'Граф готов к запуску' });
      return null;
    } catch (error) {
      setSaveStatus('error');
      if (error instanceof ApiError && error.issues.length) {
        setIssues(error.issues);
        onIssues();
      }
      setToast({
        message:
          error instanceof ApiError && error.status === 409
            ? 'Черновик изменён на сервере. Ваши правки сохранены в редакторе; откройте серверную версию в другой вкладке для сравнения.'
            : error instanceof Error
              ? error.message
              : 'Операция не выполнена',
      });
      return null;
    } finally {
      operationLock.current = false;
      setBusy(false);
    }
  }

  async function reset() {
    if (operationLock.current) return;
    operationLock.current = true;
    setBusy(true);
    try {
      const { draft, catalog } = await readDraft(repository, pipelineId, 'resetDraft');
      hydrate(draft.definition, catalog);
      setBaseRevision(draft.baseRevision);
      setSaveStatus('idle');
      onReset();
      setToast({
        message: hasDemoLogs
          ? 'Демо-граф восстановлен'
          : draft.baseRevision === null
            ? 'Открыт граф пайплайна'
            : `Открыта ревизия ${draft.baseRevision}`,
      });
    } catch (error) {
      setToast({
        message:
          error instanceof Error
            ? error.message
            : 'Не удалось сбросить черновик',
      });
    } finally {
      operationLock.current = false;
      setBusy(false);
    }
  }

  return {
    busy, dirty, loading, loadError, loadedPipelineId, saveStatus, reset,
    retry: () => setReload((n) => n + 1),
    save: () => execute('save'),
    validate: () => execute('validate'),
    prepareRun: () => execute('run'),
  };
}
