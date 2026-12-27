import { resolveNodeType } from '../editor/nodePorts';
import { useCallback, useMemo, useState } from 'react';
import {
  Alert,
  Box,
  Button,
  CircularProgress,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  Drawer,
  useMediaQuery,
  IconButton,
  Snackbar,
  Stack,
  Tooltip,
  Typography,
} from '@mui/material';
import ErrorOutlineRoundedIcon from '@mui/icons-material/ErrorOutlineRounded';
import ChevronRightRoundedIcon from '@mui/icons-material/ChevronRightRounded';
import { GraphCanvas, type NodeFocusRequest } from '../editor/GraphCanvas';
import { PipelineHeader } from './PipelineHeader';
import { GraphIssuesPanel } from '../editor/GraphIssuesPanel';
import { NodeInspector } from '../editor/NodeInspector';
import { NodePalette } from '../editor/NodePalette';
import { useEditorStore } from '../editor/store';
import { LocalPipelineRepository, localPipelineRepository } from '../repository/LocalPipelineRepository';
import { httpPipelineRepository } from '../repository/HttpPipelineRepository';

import TerminalRoundedIcon from '@mui/icons-material/TerminalRounded';
import { NodeContentPanel } from '../editor/NodeContentPanel';
import { RunLogsPanel } from '../logs/RunLogsPanel';
import type { Run } from '../runtime/types';
import { demoRunId } from '../mocks/nodeLogs';
import { BackendPanel } from '../runtime/BackendPanel';
import { ResourceBrowser } from '../runtime/ResourceBrowser';
import { usePipelineDraft } from './usePipelineDraft';
import { useRunCancellation } from '../runtime/useRunCancellation';
import { terminalStatus } from '../runtime/types';
import { runListHint } from '../runtime/RunSelect';
import { useRunInputs } from '../runtime/useRunInputs';
import { useRunSelection } from '../runtime/useRunSelection';
import { useRunStatus } from '../runtime/useRunStatus';

type WorkspaceMode = 'canvas' | 'content' | 'settings' | 'issues';

interface ToastState {
  message: string;
}

export function App() {
  const [params] = useState(() => new URLSearchParams(window.location.search));
  const isMock = params.get('mock') === 'true';
  const draftSourceId = isMock ? params.get('returnPipelineId') : null;
  const [pipelineId, setPipelineId] = useState(
    isMock ? draftSourceId ?? 'pipeline-print-file' : params.get('pipelineId') ?? '',
  );

  function openPipeline(id: string) {
    const url = new URL(window.location.href);
    url.searchParams.set('pipelineId', id);
    window.history.replaceState({}, '', url);
    setPipelineId(id);
  }

  return (
    <PipelineWorkspace
      key={pipelineId}
      pipelineId={pipelineId}
      isMock={isMock}
      draftSourceId={draftSourceId}
      openPipeline={openPipeline}
    />
  );
}

interface WorkspaceProps {
  pipelineId: string;
  isMock: boolean;
  draftSourceId: string | null;
  openPipeline: (id: string) => void;
}

function PipelineWorkspace({ pipelineId, isMock, draftSourceId, openPipeline }: WorkspaceProps) {
  const hasDemoLogs = isMock && !draftSourceId;
  const repository = useMemo(() => {
    if (draftSourceId)
      return new LocalPipelineRepository({ pipelineId: draftSourceId, repository: httpPipelineRepository });
    return isMock ? localPipelineRepository : httpPipelineRepository;
  }, [draftSourceId, isMock]);
  const [pipelinesOpen, setPipelinesOpen] = useState(!isMock && !pipelineId);
  const [pendingPipeline, setPendingPipeline] = useState<string | null>(null);
  const compact = useMediaQuery('(max-width: 959px)');
  const narrow = useMediaQuery('(max-width: 639px)');
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [runtimeBusy, setRuntimeBusy] = useState(false);
  const { runId, selectRun, previewInputs, logNodeIds, setLogNodeIds } = useRunSelection(pipelineId);
  const [runListFailed, setRunListFailed] = useState(false);
  const [runs, setRuns] = useState<Run[] | null>(null);
  const [logsOpen, setLogsOpen] = useState(false);
  const [filePickerNodeId, setFilePickerNodeId] = useState<string | null>(null);
  const [filenames, setFilenames] = useState<Record<string, string>>({});
  const demoRun: Run = { runId: demoRunId, revision: 0, status: 'Succeeded' };
  const loadRevisionDefinition = useCallback(
    (revision: number, signal: AbortSignal) =>
      httpPipelineRepository.getRevisionDefinition(
        pipelineId,
        revision,
        signal,
      ),
    [pipelineId],
  );
  const { snapshot: liveSnapshot, connection } = useRunStatus(
    httpPipelineRepository,
    isMock ? null : runId,
  );
  const changePipeline = (id: string) => {
    setPipelinesOpen(false);
    if (id === pipelineId) return;
    if (pipelineId && !loading && !loadError && dirty) {
      setPendingPipeline(id);
      return;
    }
    openPipeline(id);
  };
  const definition = useEditorStore((state) => state.definition);
  const catalog = useEditorStore((state) => state.catalog);
  const selectedNodeId = useEditorStore((state) => state.selectedNodeId);
  const issues = useEditorStore((state) => state.issues);
  const addNode = useEditorStore((state) => state.addNode);
  const updateNodeTitle = useEditorStore((state) => state.updateNodeTitle);
  const updateNodeConfig = useEditorStore((state) => state.updateNodeConfig);
  const updateNodeEnvironment = useEditorStore(
    (state) => state.updateNodeEnvironment,
  );
  const updateNodeCode = useEditorStore((state) => state.updateNodeCode);
  const removeNode = useEditorStore((state) => state.removeNode);
  const selectNode = useEditorStore((state) => state.selectNode);

  const [canvasVersion, setCanvasVersion] = useState(0);
  const [toast, setToast] = useState<ToastState | null>(null);
  const [workspaceMode, setWorkspaceMode] = useState<WorkspaceMode>('content');
  const [focusRequest, setFocusRequest] = useState<NodeFocusRequest | null>(
    null,
  );

  const draft = usePipelineDraft({
    pipelineId, repository, isMock, hasDemoLogs, setToast,
    onIssues: () => setWorkspaceMode('issues'),
    onReset: () => {
      setCanvasVersion((version) => version + 1);
      setWorkspaceMode('content');
      setFocusRequest(null);
    },
  });

  const { busy, dirty, loading, loadError, retry, prepareRun } = draft;

  const openNodeSettings = useCallback((nodeId: string) => {
    selectNode(nodeId);
    setWorkspaceMode('settings');
    setLogsOpen(false);
  }, [selectNode]);

  const { snapshot, markCancelling, nodeCancellationDisabled, cancelNode } =
    useRunCancellation(runId, liveSnapshot, busy || runtimeBusy, setToast);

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
  const nodeTitle = selectedNode?.title || selectedNodeType?.title || 'Кубик';
  const logsRun = hasDemoLogs ? demoRun : runs?.find((run) => run.runId === runId) ?? null;
  const inputPreview = useRunInputs(
    httpPipelineRepository, pipelineId, previewInputs ? logsRun?.revision : undefined, definition,
  );
  const logsRunId = hasDemoLogs ? demoRunId : runId;
  const selectedIssues = issues.filter(
    (current) => current.location.nodeId === selectedNodeId,
  );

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
      <DialogTitle>Открыть другой граф?</DialogTitle>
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
            Выбрать или создать граф
          </Button>
          <Button component="a" href="?mock=true">
            Черновик
          </Button>
          {pipelineBrowser}
          {switchDialog}
        </Stack>
      </Box>
    );

  if (loading) {
    return (
      <Box className="center-screen">
        <Stack spacing={2} sx={{ alignItems: 'center' }}>
          <CircularProgress />
          <Typography color="text.secondary">Загружаем граф…</Typography>
        </Stack>
      </Box>
    );
  }

  if (loadError || !definition || !catalog) {
    return (
      <Box className="center-screen">
        <Stack spacing={2}>
          <Alert severity="error">{loadError ?? 'Нет данных редактора'}</Alert>
          <Button onClick={retry}>
            Повторить загрузку
          </Button>
          {!isMock && (
            <Button onClick={() => setPipelinesOpen(true)}>
              Выбрать другой граф
            </Button>
          )}
          {pipelineBrowser}
          {switchDialog}
          {!isMock && (
            <Button variant="outlined" component="a" href="?mock=true">
              Открыть черновик
            </Button>
          )}
        </Stack>
      </Box>
    );
  }

  const palette = (
    <NodePalette
      nodeTypes={catalog.nodeTypes}
      onClose={compact ? () => setPaletteOpen(false) : undefined}
      onAdd={(nodeType) => {
        setPaletteOpen(false);
        addNode(nodeType);
        setWorkspaceMode('content');
      }}
    />
  );

  return (
    <Box className="app-shell">
      <PipelineHeader
        definition={definition}
        draft={draft}
        busy={busy || runtimeBusy}
        isMock={isMock}
        draftSourceId={draftSourceId}
        onBrowse={() => setPipelinesOpen(true)}
        onOpenPalette={compact ? () => setPaletteOpen(true) : undefined}
        onCopied={() => setToast({ message: 'JSON скопирован' })}
      />

      <Box sx={{ position: 'relative' }}>
        <Snackbar
          anchorOrigin={{ vertical: 'top', horizontal: 'center' }}
          open={Boolean(toast)}
          autoHideDuration={3200}
          onClose={(_, reason) => {
            if (reason !== 'clickaway') setToast(null);
          }}
          message={toast?.message}
          sx={{
            position: 'absolute',
            top: { xs: 80, sm: 80 },
            pointerEvents: 'none',
            '& .MuiSnackbarContent-root': {
              minWidth: 0,
              maxWidth: 440,
              flexGrow: 0,
              overflowWrap: 'anywhere',
            },
          }}
        />
      </Box>

      {pipelineBrowser}
      {switchDialog}

      <Box
        className="editor-layout"
        sx={
          busy || runtimeBusy
            ? { pointerEvents: 'none', opacity: 0.65 }
            : undefined
        }
        inert={busy || runtimeBusy || undefined}
      >
        {compact ? (
          <Drawer open={paletteOpen} onClose={() => setPaletteOpen(false)}>
            {palette}
          </Drawer>
        ) : palette}

        <Box component="main" className="graph-workspace">
          <Box className="canvas-wrap">
            <GraphCanvas
              key={canvasVersion}
              statuses={snapshot?.nodes}
              onCancelNode={
                snapshot && !terminalStatus(snapshot.status) ? cancelNode : undefined
              }
              nodeCancellationDisabled={nodeCancellationDisabled}
              focusRequest={focusRequest}
              onInvalidConnection={() =>
                setToast({ message: 'Эти порты нельзя соединить' })
              }
              onOpenNode={() => {
                setWorkspaceMode('content');
                setLogsOpen(false);
              }}
              onOpenSettings={openNodeSettings}
              filenames={inputPreview?.filenames ?? filenames}
              onChooseFile={isMock || inputPreview ? undefined : setFilePickerNodeId}
            />
            {!isMock && (
              <BackendPanel
                repository={httpPipelineRepository}
                pipelineId={pipelineId}
                definition={definition}
                disabled={busy}
                onBusyChange={setRuntimeBusy}
                prepareRun={prepareRun}
                loadRevisionDefinition={loadRevisionDefinition}
                runId={runId}
                onRun={selectRun}
                inputPreview={inputPreview}
                runs={runs}
                setRuns={setRuns}
                setRunListFailed={setRunListFailed}
                logsOpen={logsOpen}
                onToggleLogs={() => setLogsOpen((value) => !value)}
                snapshot={snapshot}
                connection={connection}
                onCancelNode={cancelNode}
                onRunCancellationAccepted={markCancelling}
                filePickerNodeId={filePickerNodeId}
                onCloseFilePicker={() => setFilePickerNodeId(null)}
                onArtifactsChange={setFilenames}
              />
            )}
            {hasDemoLogs && (
              <Tooltip title="Логи запуска">
                <IconButton
                  aria-label="Логи запуска"
                  aria-expanded={logsOpen}
                  onClick={() => setLogsOpen((value) => !value)}
                  sx={{
                    position: 'absolute',
                    top: 16,
                    left: 16,
                    zIndex: 5,
                    bgcolor: 'background.paper',
                    border: '1px solid',
                    borderColor: 'divider',
                  }}
                >
                  <TerminalRoundedIcon />
                </IconButton>
              </Tooltip>
            )}
            {issues.length > 0 && workspaceMode !== 'issues' && (
              <Button
                variant="contained"
                color="error"
                size="small"
                className="show-issues"
                aria-label={`Показать проблемы (${issues.length})`}
                title="Показать проблемы"
                endIcon={<ChevronRightRoundedIcon />}
                onClick={() => setWorkspaceMode('issues')}
                sx={{
                  position: 'absolute',
                  right: 18,
                  top: 18,
                  zIndex: 5,
                  borderRadius: '999px',
                  pl: 1.75,
                  pr: 1.25,
                }}
              >
                <span>Показать проблемы ({issues.length})</span>
                <span className="issue-count"><ErrorOutlineRoundedIcon fontSize="small" />{issues.length}</span>
              </Button>
            )}
          </Box>
          {selectedNode && workspaceMode === 'content' && !logsOpen && (
            <NodeContentPanel
              node={selectedNode}
              title={nodeTitle}
              onClose={() => setWorkspaceMode('canvas')}
              runLinesUrl={runLinesUrl}
              onCodeChange={(code) => updateNodeCode(selectedNode.id, code)}
              textPreview={inputPreview?.text(selectedNode.id)}
              onTextChange={(text) => useEditorStore.getState().updateNodeText(selectedNode.id, text)}
              logs={
                (!isMock || hasDemoLogs) &&
                ['builtin.python', 'builtin.console-print'].includes(selectedNode.type)
                  ? {
                      repository,
                      runId: logsRunId,
                      run: logsRun,
                      noRunsMessage: runListHint(runs, runListFailed),
                      snapshot,
                      mock: hasDemoLogs,
                      onChooseRun: () => {
                        setLogNodeIds([selectedNode.id]);
                        setLogsOpen(true);
                      },
                    }
                  : undefined
              }
            />
          )}
          <RunLogsPanel
            open={logsOpen}
            onClose={() => setLogsOpen(false)}
            repository={repository}
            pipelineId={pipelineId}
            definition={definition}
            runId={logsRunId}
            run={logsRun}
            runs={runs}
            runListFailed={runListFailed}
            onRun={selectRun}
            snapshot={snapshot}
            mock={hasDemoLogs}
            nodeIds={logNodeIds}
            onNodeIds={setLogNodeIds}
            loadRevisionDefinition={isMock ? undefined : loadRevisionDefinition}
          />
        </Box>

        {workspaceMode === 'settings' && (
          <NodeInspector
            node={selectedNode}
            nodeType={selectedNodeType}
            nodeStatus={selectedNodeStatus}
            issues={selectedIssues}
            onEnvironmentChange={(patch) => {
              if (selectedNodeId) updateNodeEnvironment(selectedNodeId, patch);
            }}
            onTitleChange={(title) => {
              if (selectedNodeId) updateNodeTitle(selectedNodeId, title);
            }}
            onConfigChange={(name, value) => {
              if (selectedNodeId) updateNodeConfig(selectedNodeId, name, value);
            }}
            onDelete={() => {
              if (selectedNodeId) removeNode(selectedNodeId);
              setWorkspaceMode('content');
            }}
            onClose={() => setWorkspaceMode('content')}
          />
        )}
        {workspaceMode === 'issues' && (
          <GraphIssuesPanel
            definition={definition}
            issues={issues}
            onClose={() => setWorkspaceMode('content')}
            onFocusNode={(nodeId) => {
              if (narrow) setWorkspaceMode('canvas');
              selectNode(nodeId);
              setFocusRequest((previous) => ({
                nodeId,
                requestId: (previous?.requestId ?? 0) + 1,
              }));
            }}
          />
        )}
      </Box>
    </Box>
  );
}
