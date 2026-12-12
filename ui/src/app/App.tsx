import { resolveNodeType } from '../editor/nodePorts';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Alert,
  AppBar,
  Box,
  Button,
  Chip,
  CircularProgress,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  Snackbar,
  Stack,
  Toolbar,
  Tooltip,
  Typography,
} from '@mui/material';
import AccountTreeRoundedIcon from '@mui/icons-material/AccountTreeRounded';
import CheckCircleOutlineRoundedIcon from '@mui/icons-material/CheckCircleOutlineRounded';
import CodeRoundedIcon from '@mui/icons-material/CodeRounded';
import RestartAltRoundedIcon from '@mui/icons-material/RestartAltRounded';
import SaveRoundedIcon from '@mui/icons-material/SaveRounded';
import ScienceRoundedIcon from '@mui/icons-material/ScienceRounded';
import { GraphCanvas, type NodeFocusRequest } from '../editor/GraphCanvas';
import { JsonPreviewDialog } from '../editor/JsonPreviewDialog';
import { NodeInspector, type InspectorMode } from '../editor/NodeInspector';
import { NodePalette } from '../editor/NodePalette';
import { serializeDefinition, toBackendJson } from '../editor/serialization';
import { useEditorStore } from '../editor/store';
import { localPipelineRepository } from '../repository/LocalPipelineRepository';
import {
  ApiError,
  httpPipelineRepository,
} from '../repository/HttpPipelineRepository';
import { controlFlowDraft } from '../mocks/controlFlowDraft';

import { BackendPanel } from '../runtime/BackendPanel';
import { ResourceBrowser } from '../runtime/ResourceBrowser';
import { runtimeIssues } from '../runtime/contract';
import { terminalStatus, type RunStatus } from '../runtime/types';
import { useRunStatus } from '../runtime/useRunStatus';

type SaveStatus = 'idle' | 'saving' | 'saved' | 'error';

interface ToastState {
  message: string;
  opensIssues?: boolean;
}

export function App() {
  const isControlExample =
    new URLSearchParams(window.location.search).get('example') === 'control';
  const isMock =
    isControlExample ||
    new URLSearchParams(window.location.search).get('mock') === 'true';
  const repository = isMock ? localPipelineRepository : httpPipelineRepository;
  const [httpPipelineId, setHttpPipelineId] = useState(
    () => new URLSearchParams(window.location.search).get('pipelineId') ?? '',
  );
  const pipelineId = isControlExample
    ? controlFlowDraft.pipelineId
    : isMock
      ? 'pipeline-print-file'
      : httpPipelineId;
  const [pipelinesOpen, setPipelinesOpen] = useState(!isMock && !pipelineId);
  const [pendingPipeline, setPendingPipeline] = useState<string | null>(null);
  const [loadedPipelineId, setLoadedPipelineId] = useState<string | null>(null);
  const [reload, setReload] = useState(0);
  const [runtimeBusy, setRuntimeBusy] = useState(false);
  const [baseRevision, setBaseRevision] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const operationLock = useRef(false);
  const [runId, setRunId] = useState<string | null>(null);
  const [cancellationRequests, setCancellationRequests] = useState(
    () => new Set<string>(),
  );
  const pendingNodeCancellations = useRef(new Set<string>());
  const { snapshot: liveSnapshot, connection } = useRunStatus(
    httpPipelineRepository,
    isMock ? null : runId,
  );
  const snapshot = useMemo(() => {
    if (!runId || !liveSnapshot || !cancellationRequests.size) return liveSnapshot;
    const statusWithCancellation = (key: string, status: RunStatus) =>
      cancellationRequests.has(key) && !terminalStatus(status)
        ? 'Cancelling'
        : status;
    return {
      ...liveSnapshot,
      status: statusWithCancellation(runId, liveSnapshot.status),
      nodes: liveSnapshot.nodes.map((node) => ({
        ...node,
        status: statusWithCancellation(`${runId}/${node.nodeId}`, node.status),
      })),
    };
  }, [cancellationRequests, liveSnapshot, runId]);
  const changePipeline = (id: string) => {
    setPipelinesOpen(false);
    if (id === pipelineId) return;
    if (loadedPipelineId === pipelineId && useEditorStore.getState().dirty) {
      setPendingPipeline(id);
      return;
    }
    openPipeline(id);
  };
  const openPipeline = (id: string) => {
    const url = new URL(window.location.href);
    url.searchParams.set('pipelineId', id);
    window.history.replaceState({}, '', url);
    setRunId(null);
    setHttpPipelineId(id);
    setPendingPipeline(null);
  };
  const definition = useEditorStore((state) => state.definition);
  const catalog = useEditorStore((state) => state.catalog);
  const selectedNodeId = useEditorStore((state) => state.selectedNodeId);
  const issues = useEditorStore((state) => state.issues);
  const dirty = useEditorStore((state) => state.dirty);
  const hydrate = useEditorStore((state) => state.hydrate);
  const addNode = useEditorStore((state) => state.addNode);
  const updateNodeTitle = useEditorStore((state) => state.updateNodeTitle);
  const updateNodeConfig = useEditorStore((state) => state.updateNodeConfig);
  const updateNodePorts = useEditorStore((state) => state.updateNodePorts);
  const updateNodeEnvironment = useEditorStore(
    (state) => state.updateNodeEnvironment,
  );
  const updateNodeCode = useEditorStore((state) => state.updateNodeCode);
  const removeNode = useEditorStore((state) => state.removeNode);
  const setIssues = useEditorStore((state) => state.setIssues);
  const markSaved = useEditorStore((state) => state.markSaved);
  const selectNode = useEditorStore((state) => state.selectNode);

  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [saveStatus, setSaveStatus] = useState<SaveStatus>('idle');
  const [jsonOpen, setJsonOpen] = useState(false);
  const [resetOpen, setResetOpen] = useState(false);
  const [importOpen, setImportOpen] = useState(false);
  const [toast, setToast] = useState<ToastState | null>(null);
  const [inspectorMode, setInspectorMode] = useState<InspectorMode>('settings');
  const [focusRequest, setFocusRequest] = useState<NodeFocusRequest | null>(
    null,
  );

  const markCancelling = useCallback((key: string) => {
    setCancellationRequests((previous) => new Set(previous).add(key));
  }, []);

  const nodeCancellationDisabled = busy || runtimeBusy || snapshot?.status === 'Cancelling';
  const cancelNode = useCallback(
    async (nodeId: string) => {
      if (!runId || !snapshot || terminalStatus(snapshot.status) || nodeCancellationDisabled)
        return;
      const node = snapshot.nodes.find((entry) => entry.nodeId === nodeId);
      if (!node || terminalStatus(node.status) || node.status === 'Cancelling') return;

      const key = `${runId}/${nodeId}`;
      if (pendingNodeCancellations.current.has(key)) return;

      pendingNodeCancellations.current.add(key);
      markCancelling(key);
      let message: string;
      try {
        const result = await httpPipelineRepository.cancelNode(runId, nodeId);
        if (result.accepted === true) return;
        message = 'Сервер отклонил запрос на отмену задачи';
      } catch {
        message = 'Не удалось отменить задачу';
      } finally {
        pendingNodeCancellations.current.delete(key);
      }
      setCancellationRequests((previous) => {
        const next = new Set(previous);
        next.delete(key);
        return next;
      });
      setToast({ message });
    },
    [markCancelling, nodeCancellationDisabled, runId, snapshot],
  );

  useEffect(() => {
    if (!pipelineId) {
      setLoading(false);
      return;
    }
    let active = true;
    setLoading(true);
    setLoadError(null);
    setSaveStatus('idle');

    Promise.all([repository.getDraft(pipelineId), repository.getNodeCatalog()])
      .then(async ([draft, nextCatalog]) => {
        if (nextCatalog.catalogVersion !== draft.definition.nodeCatalogVersion)
          nextCatalog = await repository.getNodeCatalog(
            draft.definition.nodeCatalogVersion,
          );
        if (active) {
          hydrate(draft.definition, nextCatalog);
          setBaseRevision(draft.baseRevision);
          setLoadedPipelineId(pipelineId);
        }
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

  const selectedNode = definition?.nodes.find(
    (node) => node.id === selectedNodeId,
  );
  const selectedNodeStatus = snapshot?.nodes.find(
    (node) => node.nodeId === selectedNodeId,
  );
  const runLinesUrl =
    !isMock &&
    runId &&
    snapshot &&
    !terminalStatus(snapshot.status) &&
    (selectedNodeStatus?.status === 'Running' ||
      selectedNodeStatus?.status === 'Cancelling')
      ? httpPipelineRepository.linesUrl(runId)
      : undefined;
  const selectedNodeType =
    catalog && selectedNode
      ? resolveNodeType(catalog, selectedNode)
      : undefined;
  const selectedIssues = issues.filter(
    (current) => current.location.nodeId === selectedNodeId,
  );

  const json = useMemo(
    () => (definition ? toBackendJson(definition) : ''),
    [definition],
  );

  const execute = useCallback(
    async (action: 'save' | 'validate' | 'run'): Promise<number | null> => {
      if (!definition || !catalog || operationLock.current) return null;
      operationLock.current = true;
      setBusy(true);
      setSaveStatus('saving');
      const draft = {
        pipelineId,
        baseRevision,
        definition: serializeDefinition(definition),
      };
      try {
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
          setInspectorMode('issues');
          setToast({
            message: `Найдено проблем: ${nextIssues.length}`,
            opensIssues: true,
          });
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
          setInspectorMode('issues');
        }
        setToast({
          message:
            error instanceof ApiError && error.status === 409
              ? 'Черновик изменён на сервере. Ваши правки сохранены в редакторе; откройте серверную версию в другой вкладке для сравнения.'
              : error instanceof Error
                ? error.message
                : 'Операция не выполнена',
          opensIssues: error instanceof ApiError && error.issues.length > 0,
        });
        return null;
      } finally {
        operationLock.current = false;
        setBusy(false);
      }
    },
    [
      definition,
      catalog,
      pipelineId,
      baseRevision,
      repository,
      markSaved,
      setIssues,
      isMock,
    ],
  );
  const save = () => execute('save');
  const validate = () => execute('validate');

  const reset = useCallback(async () => {
    if (operationLock.current) return;
    operationLock.current = true;
    setBusy(true);
    try {
      const [draft, nextCatalog] = await Promise.all([
        repository.resetDraft(pipelineId),
        repository.getNodeCatalog(),
      ]);
      hydrate(draft.definition, nextCatalog);
      setBaseRevision(draft.baseRevision);
      setResetOpen(false);
      setSaveStatus('idle');
      setInspectorMode('settings');
      setFocusRequest(null);
      setToast({
        message: isMock ? 'Демо-граф восстановлен' : 'Черновик сброшен',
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
  }, [hydrate, pipelineId, repository, isMock]);

  const pipelineBrowser = (
    <ResourceBrowser
      repository={httpPipelineRepository}
      mode="pipelines"
      open={pipelinesOpen}
      onClose={() => setPipelinesOpen(false)}
      onPipeline={(pipeline) => changePipeline(pipeline.pipelineId)}
    />
  );
  const switchDialog = (
    <Dialog
      open={pendingPipeline !== null}
      onClose={() => setPendingPipeline(null)}
    >
      <DialogTitle>Открыть другой pipeline?</DialogTitle>
      <DialogContent>
        В редакторе есть несохранённые изменения. Сохраните их перед
        переключением или подтвердите переход с потерей этих изменений.
      </DialogContent>
      <DialogActions>
        <Button onClick={() => setPendingPipeline(null)}>Остаться</Button>
        <Button
          color="warning"
          onClick={() => pendingPipeline && openPipeline(pendingPipeline)}
        >
          Перейти без сохранения
        </Button>
      </DialogActions>
    </Dialog>
  );

  if (!isMock && !pipelineId)
    return (
      <Box className="center-screen">
        <Stack spacing={2}>
          <Typography variant="h5">p-graph</Typography>
          <Button variant="contained" onClick={() => setPipelinesOpen(true)}>
            Выбрать или создать pipeline
          </Button>
          <Button component="a" href="?mock=true">
            Локальный редактор
          </Button>
          {pipelineBrowser}
          {switchDialog}
        </Stack>
      </Box>
    );

  if (loading || (loadedPipelineId !== pipelineId && !loadError)) {
    return (
      <Box className="center-screen">
        <Stack spacing={2} sx={{ alignItems: 'center' }}>
          <CircularProgress />
          <Typography color="text.secondary">Загружаем pipeline…</Typography>
        </Stack>
      </Box>
    );
  }

  if (loadError || !definition || !catalog) {
    return (
      <Box className="center-screen">
        <Stack spacing={2}>
          <Alert severity="error">{loadError ?? 'Нет данных редактора'}</Alert>
          <Button onClick={() => setReload((n) => n + 1)}>
            Повторить загрузку
          </Button>
          {!isMock && (
            <Button onClick={() => setPipelinesOpen(true)}>
              Выбрать другой pipeline
            </Button>
          )}
          {pipelineBrowser}
          {switchDialog}
          {!isMock && (
            <Button variant="outlined" component="a" href="?mock=true">
              Открыть локальный редактор
            </Button>
          )}
        </Stack>
      </Box>
    );
  }

  return (
    <Box className="app-shell">
      <AppBar
        position="static"
        color="transparent"
        elevation={0}
        sx={{
          borderBottom: '1px solid',
          borderColor: 'divider',
          bgcolor: 'rgba(8, 11, 20, 0.92)',
          backdropFilter: 'blur(16px)',
        }}
      >
        <Toolbar
          sx={{
            minHeight: '64px !important',
            gap: 1.5,
            flexWrap: 'wrap',
            py: 1,
          }}
        >
          <Box
            sx={{
              display: 'grid',
              placeItems: 'center',
              width: 36,
              height: 36,
              borderRadius: 1.5,
              bgcolor: 'primary.main',
              boxShadow: '0 8px 24px rgba(139, 92, 246, 0.35)',
            }}
          >
            <AccountTreeRoundedIcon />
          </Box>
          <Box>
            <Typography variant="h6" sx={{ lineHeight: 1.1 }}>
              p-graph
            </Typography>
            <Typography variant="caption" color="text.secondary">
              {isControlExample
                ? 'Пример: сигнал control'
                : 'Редактор pipeline'}
            </Typography>
          </Box>

          <Chip
            icon={<ScienceRoundedIcon />}
            label={isMock ? 'Mock backend' : 'HTTP API'}
            size="small"
            color="secondary"
            variant="outlined"
            sx={{ ml: 1 }}
          />

          <Box sx={{ flex: 1 }} />

          {!isMock && (
            <>
              <Button
                disabled={busy || runtimeBusy}
                onClick={() => setPipelinesOpen(true)}
              >
                Pipeline
              </Button>
              <Button
                disabled={busy || runtimeBusy}
                aria-label="Импорт локального черновика"
                onClick={() => setImportOpen(true)}
              >
                Импорт
              </Button>
            </>
          )}
          {!isMock && (
            <Button
              color="inherit"
              component="a"
              href="?mock=true"
              target="_blank"
              rel="noopener"
            >
              Локальный редактор
            </Button>
          )}
          {isMock && !isControlExample && (
            <Button
              color="inherit"
              component="a"
              href="?example=control"
              target="_blank"
              rel="noopener"
            >
              Пример control
            </Button>
          )}

          <Chip
            size="small"
            variant="outlined"
            color={dirty ? 'warning' : 'success'}
            icon={!dirty ? <CheckCircleOutlineRoundedIcon /> : undefined}
            label={
              saveStatus === 'saving'
                ? 'Сохранение…'
                : dirty
                  ? 'Есть изменения'
                  : saveStatus === 'saved'
                    ? isMock
                      ? 'Сохранено локально'
                      : 'Сохранено на сервере'
                    : 'Черновик загружен'
            }
          />

          <Tooltip
            title={
              isMock
                ? 'Вернуть исходный демонстрационный граф'
                : 'Сбросить черновик на сервере'
            }
          >
            <Button
              color="inherit"
              startIcon={<RestartAltRoundedIcon />}
              disabled={busy || runtimeBusy}
              onClick={() => setResetOpen(true)}
            >
              Сбросить
            </Button>
          </Tooltip>
          <Button
            color="inherit"
            startIcon={<CodeRoundedIcon />}
            onClick={() => setJsonOpen(true)}
          >
            JSON
          </Button>
          <Button
            variant="outlined"
            startIcon={<CheckCircleOutlineRoundedIcon />}
            disabled={busy || runtimeBusy}
            onClick={() => void validate()}
          >
            Проверить
          </Button>
          <Button
            variant="contained"
            startIcon={<SaveRoundedIcon />}
            disabled={!dirty || busy || runtimeBusy}
            onClick={() => void save()}
          >
            Сохранить
          </Button>
        </Toolbar>
      </AppBar>

      {pipelineBrowser}
      {switchDialog}
      {isControlExample && (
        <Alert severity="info">
          Пример control: «Напечатать текст» отправляет сигнал done → printed.
          Кубик «После вывода в консоль» зависит от завершения печати, без
          передачи текста по этой стрелке. Пример сохраняется отдельно от
          основного графа; выполнение и логи пока демонстрационные.
        </Alert>
      )}

      <Box
        className="editor-layout"
        sx={
          busy || runtimeBusy
            ? { pointerEvents: 'none', opacity: 0.65 }
            : undefined
        }
        inert={busy || runtimeBusy || undefined}
      >
        <NodePalette
          nodeTypes={catalog.nodeTypes}
          onAdd={(nodeType) => {
            addNode(nodeType);
            setInspectorMode('settings');
          }}
        />

        <Box component="main" className="canvas-wrap">
          <GraphCanvas
            statuses={snapshot?.nodes}
            onCancelNode={snapshot && !terminalStatus(snapshot.status) ? cancelNode : undefined}
            nodeCancellationDisabled={nodeCancellationDisabled}
            focusRequest={focusRequest}
            onInvalidConnection={() =>
              setToast({ message: 'Эти порты нельзя соединить' })
            }
            onOpenSettings={() => setInspectorMode('settings')}
          />
          {!isMock && (
            <BackendPanel
              key={pipelineId}
              repository={httpPipelineRepository}
              pipelineId={pipelineId}
              definition={definition}
              disabled={busy}
              onBusyChange={setRuntimeBusy}
              prepareRun={() => execute('run')}
              runId={runId}
              onRun={setRunId}
              snapshot={snapshot}
              connection={connection}
              onCancelNode={cancelNode}
              onRunCancellationAccepted={markCancelling}
            />
          )}
          {issues.length > 0 && (
            <Chip
              color="error"
              label={`Проблемы: ${issues.length}`}
              onClick={() => setInspectorMode('issues')}
              sx={{ position: 'absolute', right: 18, top: 18 }}
            />
          )}
        </Box>

        <NodeInspector
          repository={repository}
          logsAvailable={isMock || Boolean(runId)}
          runId={isMock ? undefined : (runId ?? undefined)}
          runtime={!isMock}
          nodeStatus={selectedNodeStatus}
          runLinesUrl={runLinesUrl}
          onTextChange={(text) => {
            if (selectedNodeId)
              useEditorStore.getState().updateNodeText(selectedNodeId, text);
          }}
          onEnvironmentChange={(patch) => {
            if (selectedNodeId) updateNodeEnvironment(selectedNodeId, patch);
          }}
          onCodeChange={(code) => {
            if (selectedNodeId) updateNodeCode(selectedNodeId, code);
          }}
          onPortsChange={(direction, ports, renamed) => {
            if (selectedNodeId)
              updateNodePorts(selectedNodeId, direction, ports, renamed);
          }}
          mode={inspectorMode}
          node={selectedNode}
          nodeType={selectedNodeType}
          issues={selectedIssues}
          allIssues={issues}
          onTitleChange={(title) => {
            if (selectedNodeId) updateNodeTitle(selectedNodeId, title);
          }}
          onConfigChange={(name, value) => {
            if (selectedNodeId) {
              updateNodeConfig(selectedNodeId, name, value);
            }
          }}
          onDelete={() => {
            if (selectedNodeId) removeNode(selectedNodeId);
          }}
          onModeChange={setInspectorMode}
          onIssueClick={(current) => {
            const edge = current.location.edgeId
              ? definition.edges.find(
                  (candidate) => candidate.id === current.location.edgeId,
                )
              : undefined;
            const nodeId = current.location.nodeId ?? edge?.target.nodeId;

            if (nodeId) {
              selectNode(nodeId);
              setFocusRequest((previous) => ({
                nodeId,
                requestId: (previous?.requestId ?? 0) + 1,
              }));
            }
            setInspectorMode('issues');
          }}
        />
      </Box>

      <JsonPreviewDialog
        open={jsonOpen}
        json={json}
        onClose={() => setJsonOpen(false)}
        onCopied={() => setToast({ message: 'JSON скопирован' })}
      />

      <Dialog open={importOpen} onClose={() => setImportOpen(false)}>
        <DialogTitle>Перенести локальный черновик в этот pipeline?</DialogTitle>
        <DialogContent>
          Граф редактора будет заменён локальным черновиком, включая Python-код
          и порты. Локальная копия останется доступна. Сервер обновится только
          после сохранения. Неподдерживаемые исполнителем связи будут отмечены
          при проверке.
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setImportOpen(false)}>Отмена</Button>
          <Button
            disabled={busy || runtimeBusy}
            onClick={() => {
              setImportOpen(false);
              void localPipelineRepository
                .getDraft('pipeline-print-file')
                .then((draft) => {
                  const imported = structuredClone(draft.definition);
                  imported.nodeCatalogVersion = catalog.catalogVersion;
                  imported.nodes = imported.nodes.map((node) => {
                    const current = catalog.nodeTypes.find(
                      (type) => type.type === node.type,
                    );
                    return current
                      ? { ...node, typeVersion: current.version }
                      : node;
                  });
                  hydrate(imported, catalog);
                  useEditorStore.setState({ dirty: true });
                  setToast({
                    message:
                      'Локальный черновик перенесён в редактор. Проверьте и сохраните его.',
                  });
                })
                .catch((error: unknown) =>
                  setToast({
                    message:
                      error instanceof Error
                        ? error.message
                        : 'Не удалось прочитать локальный черновик',
                  }),
                );
            }}
          >
            Перенести в редактор
          </Button>
        </DialogActions>
      </Dialog>
      <Dialog open={resetOpen} onClose={() => setResetOpen(false)}>
        <DialogTitle>
          {isMock
            ? 'Сбросить локальный черновик?'
            : 'Сбросить черновик на сервере?'}
        </DialogTitle>
        <DialogContent>
          {isMock
            ? 'Текущие изменения будут удалены из localStorage, после чего откроется исходный демонстрационный pipeline.'
            : 'Черновик на сервере будет сброшен. Текущие изменения будут потеряны.'}
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setResetOpen(false)}>Отмена</Button>
          <Button
            color="error"
            disabled={busy || runtimeBusy}
            onClick={() => void reset()}
          >
            Сбросить
          </Button>
        </DialogActions>
      </Dialog>

      <Snackbar
        open={Boolean(toast)}
        autoHideDuration={3200}
        onClose={(_, reason) => {
          if (reason !== 'clickaway') setToast(null);
        }}
        message={toast?.message}
        onClick={() => {
          if (toast?.opensIssues) setInspectorMode('issues');
        }}
        action={
          toast?.opensIssues ? (
            <Button
              color="inherit"
              size="small"
              onClick={() => setInspectorMode('issues')}
            >
              Показать
            </Button>
          ) : undefined
        }
        sx={{ cursor: toast?.opensIssues ? 'pointer' : 'default' }}
      />
    </Box>
  );
}
