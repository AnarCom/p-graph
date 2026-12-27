import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Alert,
  Box,
  Button,
  Divider,
  Grow,
  IconButton,
  Paper,
  Tooltip,
  Badge,
  CircularProgress,
  MenuItem,
  Stack,
  TextField,
  Typography,
} from '@mui/material';
import type { PipelineDefinition } from '../domain/pipeline';
import type { HttpPipelineRepository } from '../repository/HttpPipelineRepository';
import type { Artifact, Run, RunOutput, RunSnapshot, RunStatus } from './types';
import {
  statusLabel,
  terminalStatus,
} from './types';
import { useRunStatus } from './useRunStatus';
import { StatusChip, StatusIcon, formatRunDate } from './RunStatusLabel';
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

const inputKey = (id: string) => `p-graph:run-inputs:${id}:v2`;
const legacyInputKey = (id: string) => `p-graph:run-inputs:${id}:v1`;
const isFileNode = (node: PipelineDefinition['nodes'][number]) => node.type === 'builtin.file-input';
const inputName = (node: PipelineDefinition['nodes'][number]) => String(node.config.inputName ?? '');
const assignmentsByNode = (definition: PipelineDefinition, assignments: Record<string, string>) =>
  Object.fromEntries(definition.nodes.filter(isFileNode).flatMap((node) => {
    const id = assignments[inputName(node)];
    return id ? [[node.id, id]] : [];
  }));
const runSelectionKey = (id: string) => `p-graph:selected-run:${id}:v1`;

function readRunSelection(pipelineId: string) {
  try {
    return sessionStorage.getItem(runSelectionKey(pipelineId));
  } catch {
    return null;
  }
}

function mergeRunStatus(
  current: RunStatus | undefined,
  next: RunStatus,
): RunStatus {
  if (
    current &&
    (terminalStatus(current) || (current === 'Cancelling' && !terminalStatus(next)))
  ) {
    return current;
  }
  return next;
}

function hasSavedAssignments(id: string): boolean {
  try {
    return localStorage.getItem(inputKey(id)) !== null || localStorage.getItem(legacyInputKey(id)) !== null;
  } catch {
    return false;
  }
}
function readAssignments(id: string, definition: PipelineDefinition): Record<string, string> {
  try {
    const saved = localStorage.getItem(inputKey(id));
    const value: unknown = JSON.parse(saved ?? localStorage.getItem(legacyInputKey(id)) ?? '{}');
    if (!value || Array.isArray(value) || typeof value !== 'object') return {};
    const assignments = Object.fromEntries(
      Object.entries(value).filter((entry): entry is [string, string] => typeof entry[1] === 'string'),
    );
    return saved !== null ? assignments : assignmentsByNode(definition, assignments);
  } catch {
    return {};
  }
}

export function BackendPanel({
  repository,
  pipelineId,
  definition,
  disabled,
  prepareRun,
  runId,
  onRun,
  snapshot,
  connection,
  onBusyChange,
  onCancelNode,
  onRunCancellationAccepted,
  onRunsChange,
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
  prepareRun: () => Promise<number | null>;
  runId: string | null;
  onRun: (id: string | null) => void;
  snapshot: RunSnapshot | null;
  connection: string;
  onBusyChange: (busy: boolean) => void;
  onCancelNode: (nodeId: string) => Promise<void>;
  onRunCancellationAccepted: (runId: string) => void;
  onRunsChange: (runs: Run[]) => void;
  logsOpen: boolean;
  onToggleLogs: () => void;
  filePickerNodeId: string | null;
  onCloseFilePicker: () => void;
  onArtifactsChange: (files: Record<string, string>) => void;
}) {
  const [panel, setPanel] = useState<'inputs' | 'runs' | null>(null);
  const [starting, setStarting] = useState(false);
  useEffect(() => {
    if (logsOpen) setPanel(null);
  }, [logsOpen]);
  const [assignments, setAssignments] = useState(() =>
    readAssignments(pipelineId, definition),
  );
  const [metadata, setMetadata] = useState<Record<string, Artifact | null>>({});
  const [picker, setPicker] = useState<string | null>(null);
  const [filesOpen, setFilesOpen] = useState(false);
  const [runs, setRuns] = useState<Run[] | null>(null);
  useEffect(() => onRunsChange(runs ?? []), [runs, onRunsChange]);
  const [outputs, setOutputs] = useState<RunOutput[]>([]);
  const [error, setError] = useState('');
  const [outputError, setOutputError] = useState('');
  const [busy, setBusy] = useState(false);
  const lock = useRef(false);
  const [refresh, setRefresh] = useState(0);
  const alive = useRef(true);
  const currentDefinition = useRef(definition);
  currentDefinition.current = definition;
  const runsRequest = useRef(0);
  const selectionRestored = useRef(runId !== null);
  const selectRun = useCallback(
    (id: string | null) => {
      selectionRestored.current = true;
      onRun(id);
      try {
        sessionStorage.setItem(runSelectionKey(pipelineId), id ?? '');
      } catch {
        /* The current selection still works when session storage is unavailable. */
      }
    },
    [onRun, pipelineId],
  );
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      onBusyChange(false);
    };
  }, [onBusyChange]);
  useEffect(() => {
    const request = ++runsRequest.current;
    repository.listRuns(pipelineId)
      .then((nextRuns) => {
        if (request !== runsRequest.current) return;
        setRuns((previous) => {
          const knownStatuses = new Map(
            previous?.map((run) => [run.runId, run.status]),
          );
          return nextRuns.map((run) => ({
            ...run,
            status: mergeRunStatus(knownStatuses.get(run.runId), run.status),
          }));
        });
        if (selectionRestored.current) return;
        selectionRestored.current = true;
        const savedRunId = readRunSelection(pipelineId);
        if (savedRunId === '') return;
        const selectedRun =
          nextRuns.find((run) => run.runId === savedRunId) ??
          nextRuns.find((run) => !terminalStatus(run.status)) ??
          nextRuns[0];
        if (selectedRun) selectRun(selectedRun.runId);
      })
      .catch((err: Error) => {
        if (request === runsRequest.current) setError(err.message);
      });
    return () => {
      runsRequest.current++;
    };
  }, [repository, pipelineId, refresh, selectRun]);
  useEffect(() => {
    let active = true;
    const missingIds = [...new Set(Object.values(assignments))]
      .filter((id) => id && !Object.hasOwn(metadata, id));
    if (!missingIds.length) return;
    Promise.all(
      missingIds.map(async (id) => {
        try {
          return [id, await repository.getArtifact(id)] as const;
        } catch {
          return [id, null] as const;
        }
      }),
    ).then((entries) => {
      if (active) setMetadata((previous) => ({ ...previous, ...Object.fromEntries(entries) }));
    });
    return () => {
      active = false;
    };
  }, [repository, assignments, metadata]);
  const hasFileNodes = definition.nodes.some(isFileNode);
  useEffect(() => {
    if (!hasFileNodes || hasSavedAssignments(pipelineId)) return;
    let active = true;
    repository
      .getLatestRevisionInputs(pipelineId)
      .then((inputs) => {
        if (active && !hasSavedAssignments(pipelineId))
          setAssignments((current) =>
            Object.keys(current).length ? current : assignmentsByNode(currentDefinition.current, inputs),
          );
      })
      .catch(() => {
        /* An empty pipeline has no saved run inputs. */
      });
    return () => {
      active = false;
    };
  }, [repository, pipelineId, hasFileNodes, refresh]);
  const currentRun = runs?.find((run) => run.runId === runId);
  const selectedStatus = snapshot
    ? mergeRunStatus(currentRun?.status, snapshot.status)
    : currentRun?.status;
  const activeRun = runs?.find((run) => !terminalStatus(run.status));
  const activeRunId = activeRun?.runId ?? null;
  const backgroundRunId = activeRunId === runId ? null : activeRunId;
  const { snapshot: backgroundSnapshot } = useRunStatus(
    repository,
    backgroundRunId,
  );
  const backgroundStatus = backgroundSnapshot?.status;
  const snapshotStatus = snapshot?.status;
  useEffect(() => {
    if (!snapshotStatus && !backgroundStatus) return;
    setRuns((previous) => previous?.map((run) => {
      const status = run.runId === runId ? snapshotStatus : backgroundStatus;
      const watched = run.runId === runId || run.runId === backgroundRunId;
      return watched && status
        ? { ...run, status: mergeRunStatus(run.status, status) }
        : run;
    }) ?? null);
  }, [runId, snapshotStatus, backgroundRunId, backgroundStatus]);
  const stopping = activeRun?.status === 'Cancelling';
  const outputsReady = Boolean(selectedStatus && terminalStatus(selectedStatus));
  const outputCache = useRef(new Map<string, {
    refresh: number;
    outputs: RunOutput[];
  }>());
  const [loadingOutputs, setLoadingOutputs] = useState(false);
  useEffect(() => {
    setOutputs([]);
    setOutputError('');
    setLoadingOutputs(false);
    if (!runId || !outputsReady || panel !== 'runs') return;
    const cached = outputCache.current.get(runId);
    if (cached?.refresh === refresh) {
      setOutputs(cached.outputs);
      return;
    }
    const controller = new AbortController();
    setLoadingOutputs(true);
    repository.getOutputs(runId, controller.signal)
      .then(({ outputs }) => {
        if (controller.signal.aborted) return;
        outputCache.current.set(runId, { refresh, outputs });
        setOutputs(outputs);
      })
      .catch((err: unknown) => {
        if (!controller.signal.aborted)
          setOutputError(err instanceof Error ? err.message : 'Не удалось получить результаты');
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoadingOutputs(false);
      });
    return () => controller.abort();
  }, [repository, runId, refresh, outputsReady, panel]);
  const fileNodes = definition.nodes.filter(isFileNode);
  const pickerNode = fileNodes.find((node) => node.id === (filePickerNodeId ?? picker));
  useEffect(() => {
    const filenames = Object.fromEntries(
      Object.entries(assignments).flatMap(([name, id]) => {
        const file = metadata[id];
        return file ? [[name, file.filename]] : [];
      }),
    );
    onArtifactsChange(filenames);
  }, [assignments, metadata, onArtifactsChange]);
  const missing = fileNodes.some(
    (node) =>
      !assignments[node.id] ||
      metadata[assignments[node.id]!] === null,
  );
  const startUnavailable = runs === null || missing;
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
    const next = { ...assignments };
    if (artifact) {
      next[nodeId] = artifact.artifactId;
      setMetadata((previous) => ({ ...previous, [artifact.artifactId]: artifact }));
    } else delete next[nodeId];
    setAssignments(next);
    try {
      localStorage.setItem(inputKey(pipelineId), JSON.stringify(next));
    } catch {
      setError(
        'Браузер не смог сохранить назначения файлов. Не закрывайте вкладку до запуска.',
      );
    }
    setPicker(null);
    onCloseFilePicker();
  };
  const panelTitle =
    panel === 'inputs' ? 'Файлы для запуска' : 'Запуски и результаты';
  const runButtonLabel = stopping
    ? 'Останавливается'
    : activeRun ? 'Остановить' : 'Запустить';
  const start = () => {
    if (activeRun || startUnavailable || disabled) return;
    void perform(async () => {
      setStarting(true);
      try {
        const revision = await prepareRun();
        if (revision === null || !alive.current) return;
        const inputs = Object.fromEntries(
          fileNodes.map((node) => [inputName(node), assignments[node.id]!]),
        );
        const run = await repository.run(pipelineId, revision, inputs);
        if (!alive.current) return;
        // A refresh started before this launch cannot contain the new run.
        runsRequest.current++;
        setRuns((previous) => [
          { ...run, createdAt: run.createdAt ?? new Date().toISOString() },
          ...(previous ?? []).filter((previousRun) => previousRun.runId !== run.runId),
        ]);
        selectRun(run.runId);
        setPanel(null);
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
        setRuns((previous) => previous?.map((run) =>
          run.runId === activeRunId
            ? { ...run, status: mergeRunStatus(run.status, 'Cancelling') }
            : run,
        ) ?? null);
      }
    });
  };
  const togglePanel = (next: 'inputs' | 'runs') =>
    setPanel((current) => (current === next ? null : next));
  return (
    <Box
      sx={{ position: 'absolute', inset: 16, zIndex: 5, pointerEvents: 'none' }}
    >
      <Paper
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
        <Tooltip
          title={
            starting
              ? 'Подготовка запуска…'
              : stopping
                ? 'Ожидаем отмену запуска'
                : activeRun
                  ? 'Остановить текущий запуск'
                  : runs === null
                    ? 'Проверка запусков…'
                    : missing
                      ? 'Сначала выберите входные файлы'
                      : 'Запустить pipeline'
          }
        >
          <span>
            <IconButton
              aria-label={runButtonLabel}
              aria-busy={starting || stopping}
              disabled={disabled || busy || stopping || (!activeRun && startUnavailable)}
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
        </Tooltip>
        <Divider orientation="vertical" flexItem sx={{ my: 1, mx: 0.25 }} />
        <Tooltip title="Файлы для запуска">
          <IconButton
            size="small"
            aria-label="Файлы для запуска"
            aria-expanded={panel === 'inputs'}
            disabled={disabled || busy}
            color={panel === 'inputs' ? 'primary' : 'default'}
            onClick={() => togglePanel('inputs')}
            sx={{ width: 36, height: 36 }}
          >
            <Badge color="warning" variant="dot" invisible={!missing}>
              <TuneRoundedIcon fontSize="small" />
            </Badge>
          </IconButton>
        </Tooltip>
        <Tooltip title="Каталог файлов">
          <IconButton
            size="small"
            aria-label="Каталог файлов"
            disabled={disabled || busy}
            onClick={() => setFilesOpen(true)}
            sx={{ width: 36, height: 36 }}
          >
            <FolderOpenRoundedIcon fontSize="small" />
          </IconButton>
        </Tooltip>
        <Tooltip title="Запуски и результаты">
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
        </Tooltip>
        <Tooltip title="Логи запуска">
          <IconButton
            size="small"
            aria-label="Логи запуска"
            aria-expanded={logsOpen}
            disabled={disabled || busy}
            color={logsOpen ? 'primary' : 'default'}
            onClick={() => {
              setPanel(null);
              onToggleLogs();
            }}
            sx={{ width: 36, height: 36 }}
          >
            <TerminalRoundedIcon fontSize="small" />
          </IconButton>
        </Tooltip>
        {runId && (
          <Tooltip title={connection || 'Открыть выбранный запуск'}>
            <StatusChip
              status={selectedStatus}
              onClick={() => togglePanel('runs')}
              sx={{ maxWidth: 140, minWidth: 0, mr: 0.5 }}
            />
          </Tooltip>
        )}
      </Paper>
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
        in={panel !== null}
        mountOnEnter
        unmountOnExit
        style={{ transformOrigin: 'top left' }}
      >
        <Paper
          role="region"
          aria-label={panelTitle}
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
                  setMetadata({});
                  setRefresh((n) => n + 1);
                }}
              >
                <RefreshRoundedIcon fontSize="small" />
              </IconButton>
            </Tooltip>
            <IconButton
              size="small"
              aria-label="Закрыть панель запуска"
              onClick={() => setPanel(null)}
            >
              <CloseRoundedIcon fontSize="small" />
            </IconButton>
          </Stack>
          <Divider />
          <Stack spacing={2} sx={{ p: 2 }}>
            {error && (
              <Alert severity="error" onClose={() => setError('')}>
                {error}
              </Alert>
            )}
            {panel === 'inputs' ? (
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
                        color={file === null ? 'error' : 'text.secondary'}
                        sx={{ overflowWrap: 'anywhere' }}
                      >
                        {file?.filename ??
                          (file === null
                            ? 'Файл недоступен — выберите заново'
                            : id
                              ? 'Загрузка файла…'
                              : 'Файл не выбран')}
                      </Typography>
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
                    </Paper>
                  );
                })}
                {missing && (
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
                <TextField
                  select
                  size="small"
                  fullWidth
                  label="Запуск"
                  value={runId ?? ''}
                  disabled={disabled || busy}
                  onChange={(e) => selectRun(e.target.value || null)}
                >
                  <MenuItem value="">Выберите запуск</MenuItem>
                  {runs?.map((run) => (
                    <MenuItem
                      value={run.runId}
                      key={run.runId}
                      sx={{ whiteSpace: 'normal' }}
                    >
                      <StatusIcon status={run.status} sx={{ mr: 1 }} />
                      Ревизия {run.revision} · {statusLabel[run.status]}
                      {run.createdAt
                        ? ` · ${formatRunDate(run.createdAt)}`
                        : ''}
                    </MenuItem>
                  ))}
                </TextField>
                {runs?.length === 0 && (
                  <Typography variant="body2" color="text.secondary">
                    Запусков пока нет. Нажмите ▶ на графе, чтобы выполнить
                    pipeline.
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
                    {snapshot?.nodes.map((node) => {
                      const title = definition.nodes.find(
                        (current) => current.id === node.nodeId,
                      )?.title ?? node.nodeId;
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
