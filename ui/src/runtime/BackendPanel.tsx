import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Alert,
  Box,
  Button,
  Chip,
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
  statusColor as statusColorByState,
  statusLabel,
  terminalStatus,
} from './types';
import { useRunStatus } from './useRunStatus';
import { ResourceBrowser } from './ResourceBrowser';
import PlayArrowRoundedIcon from '@mui/icons-material/PlayArrowRounded';
import StopRoundedIcon from '@mui/icons-material/StopRounded';
import TuneRoundedIcon from '@mui/icons-material/TuneRounded';
import FolderOpenRoundedIcon from '@mui/icons-material/FolderOpenRounded';
import HistoryRoundedIcon from '@mui/icons-material/HistoryRounded';
import CloseRoundedIcon from '@mui/icons-material/CloseRounded';
import RefreshRoundedIcon from '@mui/icons-material/RefreshRounded';
import DownloadRoundedIcon from '@mui/icons-material/DownloadRounded';

const inputKey = (id: string) => `p-graph:run-inputs:${id}:v1`;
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
    return localStorage.getItem(inputKey(id)) !== null;
  } catch {
    return false;
  }
}
function readAssignments(id: string): Record<string, string> {
  try {
    const value: unknown = JSON.parse(
      localStorage.getItem(inputKey(id)) ?? '{}',
    );
    if (!value || Array.isArray(value) || typeof value !== 'object') return {};
    return Object.fromEntries(
      Object.entries(value).filter(([, id]) => typeof id === 'string'),
    );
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
}) {
  const [panel, setPanel] = useState<'inputs' | 'runs' | null>(null);
  const [starting, setStarting] = useState(false);
  const [assignments, setAssignments] = useState(() =>
    readAssignments(pipelineId),
  );
  const [metadata, setMetadata] = useState<Record<string, Artifact | null>>({});
  const [picker, setPicker] = useState<string | null>(null);
  const [filesOpen, setFilesOpen] = useState(false);
  const [runs, setRuns] = useState<Run[] | null>(null);
  const [revisions, setRevisions] = useState<number[]>([]);
  const [outputs, setOutputs] = useState<RunOutput[]>([]);
  const [error, setError] = useState('');
  const [outputError, setOutputError] = useState('');
  const [busy, setBusy] = useState(false);
  const lock = useRef(false);
  const [refresh, setRefresh] = useState(0);
  const alive = useRef(true);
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
    let active = true;
    repository.listRuns(pipelineId)
      .then((nextRuns) => {
        if (!active) return;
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
        if (active) setError(err.message);
      });
    repository.listRevisions(pipelineId)
      .then((nextRevisions) => {
        if (active) setRevisions(nextRevisions.revisions);
      })
      .catch((err: Error) => {
        if (active) setError(err.message);
      });
    return () => {
      active = false;
    };
  }, [repository, pipelineId, refresh, selectRun]);
  useEffect(() => {
    let active = true;
    setMetadata({});
    Promise.all(
      [...new Set(Object.values(assignments))]
        .filter(Boolean)
        .map(async (id) => {
          try {
            return [id, await repository.getArtifact(id)] as const;
          } catch {
            return [id, null] as const;
          }
        }),
    ).then((entries) => {
      if (active) setMetadata(Object.fromEntries(entries));
    });
    return () => {
      active = false;
    };
  }, [repository, assignments, refresh]);
  useEffect(() => {
    if (!revisions.length || hasSavedAssignments(pipelineId)) return;
    let active = true;
    repository
      .getRevision(pipelineId, Math.max(...revisions))
      .then((revision) => {
        if (active && !hasSavedAssignments(pipelineId))
          setAssignments((current) =>
            Object.keys(current).length ? current : revision.inputs,
          );
      })
      .catch(() => {
        /* An empty pipeline has no saved run inputs. */
      });
    return () => {
      active = false;
    };
  }, [repository, pipelineId, revisions]);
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
  useEffect(() => {
    if (!runId) {
      setOutputs([]);
      setOutputError('');
      return;
    }
    let active = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let finalRetries = 0;
    setOutputs([]);
    setOutputError('');
    const load = async () => {
      let pending = true;
      try {
        const result = await repository.getOutputs(runId);
        if (!active) return;
        setOutputs(result.outputs);
        setOutputError('');
        pending = result.outputs.some((output) => output.status === 'NotReady');
      } catch (err) {
        if (active)
          setOutputError(
            err instanceof Error
              ? err.message
              : 'Не удалось получить результаты',
          );
      }
      if (
        active &&
        (!selectedStatus ||
          !terminalStatus(selectedStatus) ||
          (pending && finalRetries++ < 20))
      )
        timer = setTimeout(() => void load(), 3000);
    };
    void load();
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [repository, runId, refresh, selectedStatus]);
  const fileNodes = definition.nodes.filter(
    (node) => node.type === 'builtin.file-input',
  );
  const missing = fileNodes.some(
    (node) =>
      !assignments[String(node.config.inputName)] ||
      metadata[assignments[String(node.config.inputName)]!] === null,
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
  const assign = (artifact?: Artifact) => {
    if (picker === null) return;
    const next = { ...assignments };
    if (artifact) next[picker] = artifact.artifactId;
    else delete next[picker];
    setAssignments(next);
    try {
      localStorage.setItem(inputKey(pipelineId), JSON.stringify(next));
    } catch {
      setError(
        'Браузер не смог сохранить назначения файлов. Не закрывайте вкладку до запуска.',
      );
    }
    setPicker(null);
  };
  const selectedStatusColor = selectedStatus
    ? statusColorByState[selectedStatus]
    : 'default';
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
          fileNodes.map((node) => {
            const name = String(node.config.inputName);
            return [name, assignments[name]!];
          }),
        );
        const run = await repository.run(pipelineId, revision, inputs);
        if (!alive.current) return;
        setRuns((previous) => [
          { ...run, createdAt: new Date().toISOString() },
          ...(previous ?? []).filter((previousRun) => previousRun.runId !== run.runId),
        ]);
        selectRun(run.runId);
        setPanel(null);
        setRefresh((n) => n + 1);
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
        {runId && (
          <Tooltip title={connection || 'Открыть выбранный запуск'}>
            <Chip
              size="small"
              color={selectedStatusColor}
              label={
                selectedStatus
                  ? statusLabel[selectedStatus]
                  : 'Статус неизвестен'
              }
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
                  const name = String(node.config.inputName ?? '');
                  const id = assignments[name];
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
                          onClick={() => setPicker(name)}
                        >
                          {id ? 'Заменить файл' : 'Выбрать файл'}
                        </Button>
                        {id && (
                          <Tooltip title="Убрать файл">
                            <IconButton
                              size="small"
                              aria-label={`Убрать файл ${node.title ?? name}`}
                              disabled={disabled || busy}
                              onClick={() => {
                                const next = { ...assignments };
                                delete next[name];
                                setAssignments(next);
                                try {
                                  localStorage.setItem(
                                    inputKey(pipelineId),
                                    JSON.stringify(next),
                                  );
                                } catch {
                                  setError(
                                    'Не удалось сохранить назначения файлов',
                                  );
                                }
                              }}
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
                      Ревизия {run.revision} · {statusLabel[run.status]}
                      {run.createdAt
                        ? ` · ${new Date(run.createdAt).toLocaleString('ru-RU', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })}`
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
                      <Chip
                        size="small"
                        color={selectedStatusColor}
                        label={
                          selectedStatus
                            ? statusLabel[selectedStatus]
                            : 'Статус неизвестен'
                        }
                      />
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
                            <Chip
                              size="small"
                              color={statusColorByState[status]}
                              label={statusLabel[status]}
                            />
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
                      <Typography variant="body2" color="text.secondary">
                        Результаты пока отсутствуют.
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
        open={filesOpen || picker !== null}
        onClose={() => {
          setFilesOpen(false);
          setPicker(null);
        }}
        onArtifact={picker !== null ? assign : undefined}
      />
    </Box>
  );
}
