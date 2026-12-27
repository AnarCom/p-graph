import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Alert,
  Box,
  Button,
  Divider,
  Grow,
  IconButton,
  Paper,
  Tooltip,
  type TooltipProps,
  Badge,
  CircularProgress,
  Stack,
  Typography,
} from '@mui/material';
import type { PipelineDefinition } from '../domain/pipeline';
import type { HttpPipelineRepository } from '../repository/HttpPipelineRepository';
import type { Artifact, Run, RunSnapshot } from './types';
import { terminalStatus } from './types';
import { useRunDefinition, type LoadRevision } from './useRunDefinition';
import { useRunHistory } from './useRunHistory';
import { useRunOutputs } from './useRunOutputs';
import { inputName, useFileAssignments } from './useFileAssignments';
import { PanelCloseButton } from '../editor/PanelCloseButton';
import { RunSelect, runListHint } from './RunSelect';
import { StatusChip } from './RunStatusLabel';
import { ResourceBrowser } from './ResourceBrowser';
import PlayArrowRoundedIcon from '@mui/icons-material/PlayArrowRounded';
import StopRoundedIcon from '@mui/icons-material/StopRounded';
import TuneRoundedIcon from '@mui/icons-material/TuneRounded';
import FolderOpenRoundedIcon from '@mui/icons-material/FolderOpenRounded';
import TerminalRoundedIcon from '@mui/icons-material/TerminalRounded';
import HistoryRoundedIcon from '@mui/icons-material/HistoryRounded';
import CloseRoundedIcon from '@mui/icons-material/CloseRounded';
import RefreshRoundedIcon from '@mui/icons-material/RefreshRounded';
import DownloadRoundedIcon from '@mui/icons-material/DownloadRounded';

function ToolbarTooltip(props: Pick<TooltipProps, 'children' | 'title'>) {
  const [state, setState] = useState<'closed' | 'open' | 'dismissed'>('closed');
  const close = () => setState('closed');

  return (
    <Tooltip
      {...props}
      disableInteractive
      open={state === 'open'}
      onOpen={() => setState((current) => current === 'dismissed' ? current : 'open')}
      onClose={close}
      onMouseLeave={close}
      onBlur={close}
      onClickCapture={() => setState('dismissed')}
      slotProps={state === 'dismissed' ? { transition: { timeout: 0 } } : undefined}
    />
  );
}

export function BackendPanel({
  repository,
  pipelineId,
  definition,
  disabled,
  prepareRun,
  loadRevisionDefinition,
  runId,
  onRun: selectRun,
  inputPreview,
  snapshot,
  connection,
  onBusyChange,
  onCancelNode,
  onRunCancellationAccepted,
  runs,
  setRuns,
  setRunListFailed,
  logsOpen,
  onToggleLogs,
  filePickerNodeId,
  onCloseFilePicker,
  onArtifactsChange,
}: {
  repository: HttpPipelineRepository;
  pipelineId: string;
  definition: PipelineDefinition;
  disabled: boolean;
  loadRevisionDefinition: LoadRevision;
  prepareRun: () => Promise<number | null>;
  runId: string | null;
  inputPreview?: { revision: number; filenames: Record<string, string>; reload: () => void };
  onRun: (id: string | null, previewInputs?: boolean) => void;
  snapshot: RunSnapshot | null;
  connection: string;
  onBusyChange: (busy: boolean) => void;
  onCancelNode: (nodeId: string) => Promise<void>;
  onRunCancellationAccepted: (runId: string) => void;
  runs: Run[] | null;
  setRuns: React.Dispatch<React.SetStateAction<Run[] | null>>;
  setRunListFailed: (failed: boolean) => void;
  logsOpen: boolean;
  onToggleLogs: () => void;
  filePickerNodeId: string | null;
  onCloseFilePicker: () => void;
  onArtifactsChange: (files: Record<string, string>) => void;
}) {
  // Grow keeps the panel mounted during exit. Keep rendering the same view until it unmounts.
  const [{ view, open }, setPanel] = useState<{ view: 'inputs' | 'runs'; open: boolean }>({
    view: 'inputs', open: false,
  });
  const panel = open ? view : null;
  const closePanel = useCallback(() => {
    setPanel((current) => current.open ? { ...current, open: false } : current);
  }, []);
  const [starting, setStarting] = useState(false);
  useEffect(() => {
    if (logsOpen) closePanel();
  }, [logsOpen, closePanel]);
  const [picker, setPicker] = useState<string | null>(null);
  const [filesOpen, setFilesOpen] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const lock = useRef(false);
  const [refresh, setRefresh] = useState(0);
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      onBusyChange(false);
    };
  }, [onBusyChange]);
  const { currentRun, selectedStatus, activeRun, activeRunId, addRun, markStopping } =
    useRunHistory({
      repository, pipelineId, refresh, runId, selectRun, snapshotStatus: snapshot?.status,
      runs, setRuns, setError, setRunListFailed,
    });
  const { fileNodes, assignments, metadata, missing, assignFile, clearMetadata, runInputs } =
    useFileAssignments(repository, pipelineId, definition, refresh, onArtifactsChange, setError);
  const revision = useRunDefinition(
    pipelineId, panel === 'runs' ? currentRun?.revision : undefined, loadRevisionDefinition, refresh,
  );
  const titles = useMemo(
    () => new Map(revision?.definition?.nodes.map((node) => [node.id, node.title])),
    [revision],
  );
  const stopping = activeRun?.status === 'Cancelling';
  const outputsReady = Boolean(selectedStatus && terminalStatus(selectedStatus));
  const { outputs, outputError, loadingOutputs } = useRunOutputs(
    repository, outputsReady && panel === 'runs' ? runId : null, refresh,
  );
  const pickerNode = fileNodes.find((node) => node.id === (filePickerNodeId ?? picker));
  const startBlockedReason = inputPreview
    ? 'Чтобы запустить граф, вернитесь к черновику'
    : runs === null
      ? 'Проверка запусков…'
      : missing ? 'Сначала выберите входные файлы' : null;
  const perform = async (action: () => Promise<void>) => {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    onBusyChange(true);
    setError('');
    try {
      await action();
    } catch (err) {
      if (alive.current)
        setError(err instanceof Error ? err.message : 'Операция не выполнена');
    } finally {
      lock.current = false;
      if (alive.current) {
        setBusy(false);
        onBusyChange(false);
      }
    }
  };
  const assign = (nodeId: string, artifact?: Artifact) => {
    assignFile(nodeId, artifact);
    setPicker(null);
    onCloseFilePicker();
  };
  const backToDraft = inputPreview && (
    <Button
      size="small"
      variant="outlined"
      onClick={() => selectRun(null)}
      sx={{ bgcolor: 'background.paper', pointerEvents: 'auto', borderRadius: 2 }}
    >
      Входы ревизии {inputPreview.revision} · К черновику
    </Button>
  );
  const filesTitle = inputPreview ? 'Файлы ревизии' : 'Файлы для запуска';
  const panelTitle = view === 'inputs' ? filesTitle : 'Запуски и результаты';
  const runButtonLabel = stopping
    ? 'Останавливается'
    : activeRun ? 'Остановить' : 'Запустить';
  const start = () => {
    if (activeRun || startBlockedReason || disabled) return;
    void perform(async () => {
      setStarting(true);
      try {
        const revision = await prepareRun();
        if (revision === null || !alive.current) return;
        const run = await repository.run(pipelineId, revision, runInputs());
        if (!alive.current) return;
        addRun(run);
        closePanel();
      } finally {
        if (alive.current) setStarting(false);
      }
    });
  };
  const stop = () => {
    if (!activeRunId || stopping || disabled) return;
    void perform(async () => {
      const result = await repository.cancelRun(activeRunId).catch((err: unknown) => {
        throw new Error('Не удалось остановить запуск', { cause: err });
      });
      if (result.accepted !== true)
        throw new Error('Сервер отклонил запрос на остановку запуска');
      if (alive.current) {
        onRunCancellationAccepted(activeRunId);
        markStopping();
      }
    });
  };
  const togglePanel = (next: 'inputs' | 'runs') =>
    setPanel((current) => ({ view: next, open: !current.open || current.view !== next }));
  return (
    <Box
      sx={{ position: 'absolute', inset: 16, zIndex: 5, pointerEvents: 'none' }}
    >
      <Paper
        className="run-toolbar"
        elevation={6}
        sx={{
          display: 'flex',
          alignItems: 'center',
          gap: 0.5,
          p: 0.5,
          width: 'fit-content',
          maxWidth: '100%',
          pointerEvents: 'auto',
          border: '1px solid',
          borderColor: 'divider',
          borderRadius: 2,
          bgcolor: 'rgba(16, 21, 34, 0.96)',
          backdropFilter: 'blur(12px)',
        }}
      >
        <ToolbarTooltip
          title={
            starting
              ? 'Подготовка запуска…'
              : stopping
                ? 'Ожидаем отмену запуска'
                : activeRun
                  ? 'Остановить текущий запуск'
                  : startBlockedReason ?? 'Запустить граф'
          }
        >
          <span>
            <IconButton
              aria-label={runButtonLabel}
              aria-busy={starting || stopping}
              disabled={disabled || busy || stopping || (!activeRun && Boolean(startBlockedReason))}
              onClick={activeRun ? stop : start}
              sx={{
                width: 44,
                height: 44,
                borderRadius: 1.5,
                bgcolor: activeRun ? 'error.main' : 'primary.main',
                color: '#fff',
                '&:hover': { bgcolor: activeRun ? 'error.dark' : 'primary.light' },
                '&.Mui-disabled': { bgcolor: 'action.disabledBackground' },
              }}
            >
              {starting || stopping ? (
                <CircularProgress size={22} color="inherit" />
              ) : activeRun ? (
                <StopRoundedIcon sx={{ fontSize: 28 }} />
              ) : (
                <PlayArrowRoundedIcon sx={{ fontSize: 28 }} />
              )}
            </IconButton>
          </span>
        </ToolbarTooltip>
        <Divider orientation="vertical" flexItem sx={{ my: 1, mx: 0.25 }} />
        <ToolbarTooltip title={filesTitle}>
          <IconButton
            size="small"
            aria-label={filesTitle}
            aria-expanded={panel === 'inputs'}
            disabled={disabled || busy}
            color={panel === 'inputs' ? 'primary' : 'default'}
            onClick={() => togglePanel('inputs')}
            sx={{ width: 36, height: 36 }}
          >
            <Badge color="warning" variant="dot" invisible={!missing || Boolean(inputPreview)}>
              <TuneRoundedIcon fontSize="small" />
            </Badge>
          </IconButton>
        </ToolbarTooltip>
        <ToolbarTooltip title="Каталог файлов">
          <IconButton
            size="small"
            aria-label="Каталог файлов"
            disabled={disabled || busy}
            onClick={() => setFilesOpen(true)}
            sx={{ width: 36, height: 36 }}
          >
            <FolderOpenRoundedIcon fontSize="small" />
          </IconButton>
        </ToolbarTooltip>
        <ToolbarTooltip title="Запуски и результаты">
          <IconButton
            size="small"
            aria-label="Запуски и результаты"
            aria-expanded={panel === 'runs'}
            disabled={disabled || busy}
            color={panel === 'runs' ? 'primary' : 'default'}
            onClick={() => togglePanel('runs')}
            sx={{ width: 36, height: 36 }}
          >
            <HistoryRoundedIcon fontSize="small" />
          </IconButton>
        </ToolbarTooltip>
        <ToolbarTooltip title="Логи запуска">
          <IconButton
            size="small"
            aria-label="Логи запуска"
            aria-expanded={logsOpen}
            disabled={disabled || busy}
            color={logsOpen ? 'primary' : 'default'}
            onClick={() => {
              closePanel();
              onToggleLogs();
            }}
            sx={{ width: 36, height: 36 }}
          >
            <TerminalRoundedIcon fontSize="small" />
          </IconButton>
        </ToolbarTooltip>
        {runId && (
          <ToolbarTooltip title={connection || 'Открыть выбранный запуск'}>
            <StatusChip
              status={selectedStatus}
              onClick={() => togglePanel('runs')}
              sx={{ maxWidth: 140, minWidth: 0, mr: 0.5 }}
            />
          </ToolbarTooltip>
        )}
      </Paper>
      {!panel && !error && backToDraft && <Box sx={{ mt: 1 }}>{backToDraft}</Box>}
      {error && !panel && (
        <Alert
          severity="error"
          onClose={() => setError('')}
          sx={{
            position: 'absolute',
            top: 64,
            width: 360,
            maxWidth: '100%',
            pointerEvents: 'auto',
          }}
        >
          {error}
        </Alert>
      )}
      <Grow
        in={open}
        mountOnEnter
        unmountOnExit
        style={{ transformOrigin: 'top left' }}
      >
        <Paper
          role="region"
          aria-label={panelTitle}
          inert={!open || undefined}
          elevation={8}
          sx={{
            position: 'absolute',
            top: 64,
            left: 0,
            width: 360,
            maxWidth: '100%',
            maxHeight: 'calc(100% - 64px)',
            overflowY: 'auto',
            pointerEvents: 'auto',
            border: '1px solid',
            borderColor: 'divider',
            borderRadius: 2,
          }}
        >
          <Stack
            direction="row"
            sx={{ alignItems: 'center', px: 2, py: 1, gap: 1 }}
          >
            <Typography variant="subtitle2" sx={{ flex: 1 }}>
              {panelTitle}
            </Typography>
            <Tooltip title="Обновить">
              <IconButton
                size="small"
                aria-label="Обновить запуск и файлы"
                disabled={busy || disabled}
                onClick={() => {
                  setError('');
                  inputPreview?.reload();
                  clearMetadata();
                  setRefresh((n) => n + 1);
                }}
              >
                <RefreshRoundedIcon fontSize="small" />
              </IconButton>
            </Tooltip>
            <PanelCloseButton label="Закрыть панель запуска" onClose={closePanel} />
          </Stack>
          <Divider />
          <Stack spacing={2} sx={{ p: 2 }}>
            {error && (
              <Alert severity="error" onClose={() => setError('')}>
                {error}
              </Alert>
            )}
            {panel && backToDraft}
            {view === 'inputs' ? (
              <>
                {!fileNodes.length && (
                  <Typography variant="body2" color="text.secondary">
                    В графе нет файловых входов.
                  </Typography>
                )}
                {fileNodes.map((node) => {
                  const name = inputName(node);
                  const id = assignments[node.id];
                  const file = id ? metadata[id] : undefined;
                  return (
                    <Paper variant="outlined" key={node.id} sx={{ p: 1.5 }}>
                      <Typography variant="subtitle2" sx={{ mb: 0.5 }}>
                        {node.title || name || 'Файловый вход'}
                      </Typography>
                      <Typography
                        variant="body2"
                        color={!inputPreview && file === null ? 'error' : 'text.secondary'}
                        sx={{ overflowWrap: 'anywhere' }}
                      >
                        {inputPreview?.filenames[node.id] ?? file?.filename ??
                          (file === null
                            ? 'Файл недоступен — выберите заново'
                            : id
                              ? 'Загрузка файла…'
                              : 'Файл не выбран')}
                      </Typography>
                      {!inputPreview && (
                        <Stack
                          direction="row"
                          sx={{ alignItems: 'center', mt: 1, gap: 1 }}
                        >
                          <Button
                            size="small"
                            disabled={disabled || busy || !name}
                            onClick={() => setPicker(node.id)}
                          >
                            {id ? 'Заменить файл' : 'Выбрать файл'}
                          </Button>
                          {id && (
                            <Tooltip title="Убрать файл">
                              <IconButton
                                size="small"
                                aria-label={`Убрать файл ${node.title ?? name}`}
                                disabled={disabled || busy}
                                onClick={() => assign(node.id)}
                              >
                                <CloseRoundedIcon fontSize="small" />
                              </IconButton>
                            </Tooltip>
                          )}
                        </Stack>
                      )}
                    </Paper>
                  );
                })}
                {!inputPreview && missing && (
                  <Alert severity="info">
                    Выберите файл для каждого входа, затем нажмите ▶ на графе.
                  </Alert>
                )}
                <Button
                  startIcon={<FolderOpenRoundedIcon />}
                  onClick={() => setFilesOpen(true)}
                  disabled={disabled || busy}
                >
                  Открыть каталог файлов
                </Button>
              </>
            ) : (
              <>
                <RunSelect
                  runs={runs ?? []}
                  runId={runId}
                  status={selectedStatus}
                  disabled={disabled || busy}
                  onChange={selectRun}
                />
                {!error && !runs?.length && (
                  <Typography variant="body2" color="text.secondary">
                    {runListHint(runs)}
                  </Typography>
                )}
                {runId && (
                  <>
                    <Stack
                      direction="row"
                      sx={{ alignItems: 'center', gap: 1 }}
                    >
                      <StatusChip status={selectedStatus} />
                      {currentRun && (
                        <Typography variant="caption" color="text.secondary">
                          Ревизия {currentRun.revision}
                        </Typography>
                      )}
                    </Stack>
                    {connection &&
                      !['Подключено', 'Завершён'].includes(connection) && (
                        <Alert severity="info">{connection}</Alert>
                      )}
                    {revision?.error && (
                      <Alert severity="warning">Не удалось загрузить названия кубиков. Показаны идентификаторы.</Alert>
                    )}
                    {snapshot?.nodes.map((node) => {
                      const title = titles.get(node.nodeId) || node.nodeId;
                      const status = node.status;
                      const showCancel =
                        !terminalStatus(status) &&
                        (!selectedStatus || !terminalStatus(selectedStatus));

                      return (
                        <Stack
                          key={node.nodeId}
                          direction="row"
                          sx={{ alignItems: 'center', gap: 1 }}
                        >
                          <Typography
                            variant="body2"
                            sx={{ flex: 1, minWidth: 0, overflowWrap: 'anywhere' }}
                          >
                            {title}
                          </Typography>
                          <Tooltip
                            title={`Попытка ${node.attempt}${node.exitCode === undefined ? '' : ` · код ${node.exitCode}`}`}
                          >
                            <StatusChip status={status} />
                          </Tooltip>
                          {showCancel && (
                            <Tooltip title="Отменить задачу">
                              <span>
                                <IconButton
                                  size="small"
                                  aria-label={`Отменить задачу ${title}`}
                                  disabled={
                                    disabled ||
                                    busy ||
                                    status === 'Cancelling' ||
                                    selectedStatus === 'Cancelling'
                                  }
                                  onClick={() => void onCancelNode(node.nodeId)}
                                >
                                  <StopRoundedIcon fontSize="small" />
                                </IconButton>
                              </span>
                            </Tooltip>
                          )}
                        </Stack>
                      );
                    })}
                    <Divider />
                    <Typography variant="subtitle2">Результаты</Typography>
                    {outputError && (
                      <Alert severity="warning">{outputError}</Alert>
                    )}
                    {!outputs.length && !outputError && (
                      <Typography variant="body2" color="text.secondary" role="status">
                        {!outputsReady
                          ? 'Результаты появятся после завершения запуска'
                          : loadingOutputs
                            ? 'Загрузка результатов…'
                            : 'Результатов нет'}
                      </Typography>
                    )}
                    {outputs.map((output) => (
                      <Button
                        key={output.port}
                        startIcon={<DownloadRoundedIcon />}
                        disabled={busy || output.status !== 'Ready'}
                        onClick={() =>
                          void perform(() =>
                            repository.download(
                              `/runs/${encodeURIComponent(runId)}/outputs/${encodeURIComponent(output.port)}`,
                              output.port,
                            ),
                          )
                        }
                      >
                        {output.port} ·{' '}
                        {output.status === 'Ready'
                          ? 'Скачать'
                          : output.status === 'Error'
                            ? 'Ошибка'
                            : 'Не готов'}
                      </Button>
                    ))}
                    <Typography variant="caption" color="text.secondary">
                      Статусы, логи и результаты относятся к выбранному запуску.
                    </Typography>
                  </>
                )}
              </>
            )}
          </Stack>
        </Paper>
      </Grow>
      <ResourceBrowser
        repository={repository}
        open={filesOpen || Boolean(pickerNode)}
        onClose={() => {
          setFilesOpen(false);
          setPicker(null);
          onCloseFilePicker();
        }}
        title={pickerNode ? `Выбрать файл · ${pickerNode.title || inputName(pickerNode)}` : undefined}
        onArtifact={pickerNode ? (file) => assign(pickerNode.id, file) : undefined}
      />
    </Box>
  );
}
