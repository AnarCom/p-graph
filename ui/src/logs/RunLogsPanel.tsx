import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import {
  Accordion,
  AccordionDetails,
  AccordionSummary,
  Alert,
  Autocomplete,
  Box,
  Button,
  Chip,
  CircularProgress,
  IconButton,
  InputAdornment,
  MenuItem,
  Stack,
  TextField,
  Tooltip,
  Typography,
} from '@mui/material';
import TerminalRoundedIcon from '@mui/icons-material/TerminalRounded';
import CloseRoundedIcon from '@mui/icons-material/CloseRounded';
import RefreshRoundedIcon from '@mui/icons-material/RefreshRounded';
import DownloadRoundedIcon from '@mui/icons-material/DownloadRounded';
import OpenInFullRoundedIcon from '@mui/icons-material/OpenInFullRounded';
import CloseFullscreenRoundedIcon from '@mui/icons-material/CloseFullscreenRounded';
import SearchRoundedIcon from '@mui/icons-material/SearchRounded';
import ExpandMoreRoundedIcon from '@mui/icons-material/ExpandMoreRounded';
import type { PipelineDefinition, PipelineNode } from '../domain/pipeline';
import type { PipelineRepository } from '../repository/PipelineRepository';
import { statusLabel, terminalStatus, type Run, type RunSnapshot } from '../runtime/types';
import { StatusChip, formatRunDate } from '../runtime/RunStatusLabel';
import { collectLogNodes, exportLogs } from './runLogs';
import { useRunLogs } from './useRunLogs';

function highlighted(text: string, query: string): ReactNode {
  if (!query) return text;
  const escaped = query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return text.split(new RegExp(`(${escaped})`, 'gi')).map((part, i) =>
    i % 2 ? (
      <Box
        component="mark"
        key={i}
        sx={{ bgcolor: 'rgba(251, 191, 36, 0.3)', color: 'inherit' }}
      >
        {part}
      </Box>
    ) : (
      part
    ),
  );
}
const heightKey = 'p-graph:logs-height';
function initialHeight() {
  try {
    const height = Number(localStorage.getItem(heightKey));
    if (Number.isFinite(height) && height >= 180) return height;
  } catch {
    /* Optional preference. */
  }
  return 300;
}

export function RunLogsPanel({
  open,
  onClose,
  repository,
  pipelineId,
  definition,
  runId,
  run,
  runs,
  onRun,
  snapshot,
  mock = false,
  nodeIds,
  onNodeIds,
  loadRevisionDefinition,
  inlineNode,
  onChooseRunForNode,
}: {
  open: boolean;
  onClose: () => void;
  repository: PipelineRepository;
  pipelineId: string;
  definition: PipelineDefinition;
  runId: string | null;
  run: Run | null;
  runs: Run[];
  onRun: (id: string | null) => void;
  snapshot: RunSnapshot | null;
  mock?: boolean;
  inlineNode?: PipelineNode;
  onChooseRunForNode?: (nodeId: string) => void;
  nodeIds: string[];
  onNodeIds: (ids: string[]) => void;
  loadRevisionDefinition?: (
    revision: number,
    signal: AbortSignal,
  ) => Promise<PipelineDefinition>;
}) {
  const [height, setHeight] = useState(initialHeight);
  const [availableHeight, setAvailableHeight] = useState(700);
  const [maximized, setMaximized] = useState(false);
  const [query, setQuery] = useState('');
  const [refresh, setRefresh] = useState(0);
  const [graphRefresh, setGraphRefresh] = useState(0);
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());
  const panelRef = useRef<HTMLDivElement>(null);
  const drag = useRef<{ y: number; height: number } | null>(null);
  const scopeKey = `${pipelineId}:${runId ?? 'none'}:${run?.revision ?? 'unknown'}`;
  const [scope, setScope] = useState<{
    key: string;
    definition: PipelineDefinition | null;
    ready: boolean;
    error: string;
  }>({ key: '', definition: null, ready: false, error: '' });
  useEffect(() => {
    setQuery('');
    setCollapsed(new Set());
  }, [scopeKey]);
  useEffect(() => {
    setCollapsed(new Set());
  }, [query]);
  useEffect(() => {
    if (!open) setMaximized(false);
  }, [open]);
  useLayoutEffect(() => {
    if (!open) return;
    const parent = panelRef.current?.parentElement;
    if (!parent) return;
    const measure = () =>
      setAvailableHeight(parent.clientHeight || window.innerHeight - 100);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(parent);
    window.addEventListener('resize', measure);
    return () => {
      observer.disconnect();
      window.removeEventListener('resize', measure);
    };
  }, [open]);
  useEffect(() => {
    if (!open || mock || !runId || !run || !loadRevisionDefinition) return;
    let active = true;
    const controller = new AbortController();
    setScope({ key: scopeKey, definition: null, ready: false, error: '' });
    loadRevisionDefinition(run.revision, controller.signal)
      .then((definition) => {
        if (active)
          setScope({ key: scopeKey, definition, ready: true, error: '' });
      })
      .catch((error: unknown) => {
        if (active)
          setScope({
            key: scopeKey,
            definition: null,
            ready: true,
            error:
              error instanceof Error
                ? error.message
                : 'Не удалось загрузить ревизию запуска',
          });
      });
    return () => {
      active = false;
      controller.abort();
    };
  }, [
    open,
    mock,
    runId,
    run?.revision,
    loadRevisionDefinition,
    scopeKey,
    graphRefresh,
  ]);
  const inline = !open && Boolean(inlineNode);
  const inlineStatus = snapshot?.nodes.find((entry) => entry.nodeId === inlineNode?.id);
  const inlineNodes = inlineNode && (!snapshot || inlineStatus || mock)
    ? [{ id: inlineNode.id, title: inlineNode.title || inlineNode.id, ...inlineStatus }]
    : [];
  const runStatus = snapshot?.status ?? run?.status;
  const scopedDefinition = mock
    ? definition
    : scope.key === scopeKey
      ? scope.definition
      : null;
  const nodes = useMemo(
    () => collectLogNodes(scopedDefinition, snapshot, mock),
    [scopedDefinition, snapshot, mock],
  );
  const scopeReady = mock || (scope.key === scopeKey && scope.ready);
  const selected = nodeIds.length
    ? nodes.filter((node) => nodeIds.includes(node.id))
    : nodes;
  const records = useRunLogs({
    open: open || inline,
    runId,
    ready: inline || scopeReady,
    nodes: inline ? inlineNodes : selected,
    repository,
    status: runStatus,
    refresh,
  });
  const search = query.trim();
  const matches = selected.filter((node) =>
    records[node.id]?.text
      .toLocaleLowerCase()
      .includes(search.toLocaleLowerCase()),
  );
  const visible = search
    ? selected.filter(
        (node) => !records[node.id]?.available || matches.includes(node),
      )
    : selected;
  const loading = selected.some((node) => records[node.id]?.loading);
  const maxHeight = Math.max(180, availableHeight - 120);
  const actualHeight = Math.min(height, maxHeight);
  const resize = useCallback(
    (next: number) => {
      const value = Math.max(180, Math.min(next, maxHeight));
      setHeight(value);
      try {
        localStorage.setItem(heightKey, String(value));
      } catch {
        /* Optional preference. */
      }
    },
    [maxHeight],
  );
  useEffect(() => {
    if (!open) return;
    const move = (event: PointerEvent) => {
      if (drag.current)
        resize(drag.current.height + drag.current.y - event.clientY);
    };
    const finish = () => {
      drag.current = null;
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', finish);
    window.addEventListener('pointercancel', finish);
    return () => {
      finish();
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', finish);
      window.removeEventListener('pointercancel', finish);
    };
  }, [open, resize]);
  const download = () => {
    if (!run) return;
    const blob = new Blob([exportLogs(run, selected, records, mock)], {
      type: 'text/plain;charset=utf-8',
    });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `pgraph-${run.runId.slice(0, 8)}.log`;
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };
  if (inline && inlineNode) {
    if (!runId && onChooseRunForNode) {
      return (
        <Box sx={{ px: 2, pb: 1.5 }}>
          <Button size="small" onClick={() => onChooseRunForNode(inlineNode.id)}>
            Выбрать запуск для логов
          </Button>
        </Box>
      );
    }
    const record = records[inlineNode.id];
    const waiting = runId && inlineNodes.length > 0 &&
      (inlineStatus ? !terminalStatus(inlineStatus.status) : !runStatus || !terminalStatus(runStatus));
    if (waiting || record?.loading || record?.error) {
      return (
        <Stack direction="row" spacing={1} sx={{ alignItems: 'center', px: 2, pb: 1.5 }}>
          <Typography role="status" variant="body2" color={record?.error ? 'error' : 'text.secondary'}>
            {record?.error
              ? `Не удалось загрузить логи: ${record.error}`
              : record?.loading ? 'Загрузка логов…' : 'Логи появятся после завершения кубика'}
          </Typography>
          {record?.error && (
            <IconButton
              size="small"
              aria-label="Обновить логи кубика"
              onClick={() => setRefresh((value) => value + 1)}
            >
              <RefreshRoundedIcon fontSize="small" />
            </IconButton>
          )}
        </Stack>
      );
    }
    return record?.text ? (
      <Box sx={{ px: 2, pb: 1.5 }}>
        <Typography variant="subtitle2" sx={{ mb: 0.5 }}>Логи</Typography>
        <Box component="pre" className="node-log-output" role="log" aria-label="Логи кубика">
          {record.text}
        </Box>
      </Box>
    ) : null;
  }
  if (!open) return null;
  return (
    <Box
      ref={panelRef}
      component="section"
      aria-label="Логи запуска"
      sx={{
        ...(maximized
          ? { position: 'absolute', inset: 0, zIndex: 20 }
          : { height: actualHeight, flexShrink: 0 }),
        minHeight: 0,
        display: 'flex',
        flexDirection: 'column',
        bgcolor: '#0b1020',
        borderTop: '1px solid',
        borderColor: 'divider',
        overflow: 'hidden',
      }}
    >
      {!maximized && (
        <Box
          role="separator"
          aria-label="Высота панели логов"
          aria-orientation="horizontal"
          aria-valuemin={180}
          aria-valuemax={maxHeight}
          aria-valuenow={actualHeight}
          tabIndex={0}
          onPointerDown={(event) => {
            event.preventDefault();
            drag.current = { y: event.clientY, height: actualHeight };
          }}
          onKeyDown={(event) => {
            if (['ArrowUp', 'ArrowDown', 'Home', 'End'].includes(event.key)) {
              event.preventDefault();
              resize(
                event.key === 'Home'
                  ? 180
                  : event.key === 'End'
                    ? maxHeight
                    : actualHeight + (event.key === 'ArrowUp' ? 24 : -24),
              );
            }
          }}
          sx={{
            height: 7,
            flexShrink: 0,
            cursor: 'row-resize',
            touchAction: 'none',
            '&:hover, &:focus-visible': { bgcolor: 'primary.main' },
          }}
        />
      )}
      <Stack
        direction="row"
        sx={{
          alignItems: 'center',
          px: 1.5,
          py: 0.5,
          gap: 1,
          flexWrap: 'wrap',
        }}
      >
        <TerminalRoundedIcon fontSize="small" color="primary" />
        <Typography variant="subtitle2" sx={{ whiteSpace: 'nowrap' }}>
          Логи запуска
        </Typography>
        {mock ? (
          <Chip size="small" label="Демо" variant="outlined" />
        ) : (
          <TextField
            select
            size="small"
            label="Запуск"
            value={runId ?? ''}
            onChange={(event) => onRun(event.target.value || null)}
            sx={{ flex: 1, minWidth: 150, maxWidth: 340 }}
          >
            <MenuItem value="">Выберите запуск</MenuItem>
            {runId && !runs.some((current) => current.runId === runId) && (
              <MenuItem value={runId}>Загрузка запуска…</MenuItem>
            )}
            {runs.map((current) => (
              <MenuItem key={current.runId} value={current.runId}>
                Ревизия {current.revision} ·{' '}
                {
                  statusLabel[
                    current.runId === runId && snapshot
                      ? snapshot.status
                      : current.status
                  ]
                }
                {current.createdAt
                  ? ` · ${formatRunDate(current.createdAt)}`
                  : ''}
              </MenuItem>
            ))}
          </TextField>
        )}
        <Box sx={{ flex: 1 }} />
        <Tooltip title="Обновить логи">
          <span>
            <IconButton
              size="small"
              aria-label="Обновить логи"
              disabled={!runId || loading}
              onClick={() => {
                setRefresh((value) => value + 1);
                if (scope.error) setGraphRefresh((value) => value + 1);
              }}
            >
              {loading ? (
                <CircularProgress size={18} />
              ) : (
                <RefreshRoundedIcon fontSize="small" />
              )}
            </IconButton>
          </span>
        </Tooltip>
        <Tooltip title="Скачать загруженные логи выбранных кубиков целиком">
          <span>
            <IconButton
              size="small"
              aria-label="Скачать логи"
              disabled={
                !run || !selected.some((node) => records[node.id]?.available)
              }
              onClick={download}
            >
              <DownloadRoundedIcon fontSize="small" />
            </IconButton>
          </span>
        </Tooltip>
        <Tooltip
          title={maximized ? 'Восстановить размер' : 'Развернуть панель'}
        >
          <IconButton
            size="small"
            aria-label={
              maximized
                ? 'Восстановить размер панели логов'
                : 'Развернуть панель логов'
            }
            onClick={() => setMaximized((value) => !value)}
          >
            {maximized ? (
              <CloseFullscreenRoundedIcon fontSize="small" />
            ) : (
              <OpenInFullRoundedIcon fontSize="small" />
            )}
          </IconButton>
        </Tooltip>
        <Tooltip title="Закрыть логи">
          <IconButton size="small" aria-label="Закрыть логи" onClick={onClose}>
            <CloseRoundedIcon fontSize="small" />
          </IconButton>
        </Tooltip>
      </Stack>
      <Box
        sx={{
          display: 'grid',
          gridTemplateColumns: 'minmax(0, 1fr) minmax(0, 1fr)',
          px: 1.5,
          py: 1,
          gap: 1,
        }}
      >
        <Autocomplete
          multiple
          size="small"
          disableCloseOnSelect
          limitTags={1}
          options={nodes}
          getOptionLabel={(node) => node.title}
          getOptionKey={(node) => node.id}
          isOptionEqualToValue={(a, b) => a.id === b.id}
          value={nodes.filter((node) => nodeIds.includes(node.id))}
          onChange={(_, value) => onNodeIds(value.map((node) => node.id))}
          clearText="Весь запуск"
          openText="Выбрать кубики"
          closeText="Закрыть список"
          disabled={!runId || !scopeReady}
          renderInput={(params) => (
            <TextField
              {...params}
              label="Кубики"
              placeholder={nodeIds.length ? undefined : 'Весь запуск'}
            />
          )}
        />
        <TextField
          size="small"
          label="Поиск в логах"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          slotProps={{
            input: {
              startAdornment: (
                <InputAdornment position="start">
                  <SearchRoundedIcon fontSize="small" />
                </InputAdornment>
              ),
            },
          }}
        />
      </Box>
      <Box sx={{ px: 1.5, pb: 0.75 }}>
        <Typography variant="caption" color="text.secondary">
          {nodeIds.length
            ? `Выбрано кубиков: ${nodeIds.length}`
            : 'Весь запуск'}{' '}
          · блоки по кубикам{search ? ` · совпадения в ${matches.length}` : ''}
        </Typography>
      </Box>
      <Box sx={{ minHeight: 0, flex: 1, overflow: 'auto', px: 1.5, pb: 1.5 }}>
        {!runId ? (
          <Alert severity="info">
            Выберите запуск, чтобы посмотреть его логи.
          </Alert>
        ) : !scopeReady ? (
          <Stack direction="row" spacing={1} sx={{ alignItems: 'center' }}>
            <CircularProgress size={18} />
            <Typography variant="body2">Загружаем состав запуска…</Typography>
          </Stack>
        ) : (
          <>
            {scope.key === scopeKey && scope.error && (
              <Alert severity="warning" sx={{ mb: 1 }}>
                Не удалось загрузить состав запуска: {scope.error}. Показаны
                кубики из доступного статуса.
              </Alert>
            )}
            {!nodes.length && (
              <Alert severity="info">
                В этом запуске нет кубиков с доступными логами.
              </Alert>
            )}
            {nodes.length > 0 && !selected.length && (
              <Alert
                severity="info"
                action={
                  <IconButton
                    size="small"
                    aria-label="Сбросить фильтр кубиков"
                    onClick={() => onNodeIds([])}
                  >
                    <CloseRoundedIcon />
                  </IconButton>
                }
              >
                Выбранного кубика нет в этом запуске. Выберите другой запуск или
                сбросьте фильтр.
              </Alert>
            )}
            {selected.length > 0 && !visible.length && (
              <Alert severity="info">Совпадений нет.</Alert>
            )}
            {visible.map((node) => {
              const record = records[node.id];
              const pending = node.status
                ? !terminalStatus(node.status)
                : !runStatus || !terminalStatus(runStatus);
              if (!record?.available && !record?.error) {
                if (!pending && !record?.loading) return null;
                return (
                  <Typography key={node.id} component="p" variant="body2" color="text.secondary">
                    {node.title} · {record?.loading ? 'Загрузка логов…' : statusLabel[node.status ?? runStatus ?? 'Pending']}
                  </Typography>
                );
              }
              return (
                <Accordion
                  key={node.id}
                  expanded={!collapsed.has(node.id)}
                  onChange={(_, expanded) =>
                    setCollapsed((previous) => {
                      const next = new Set(previous);
                      if (expanded) next.delete(node.id);
                      else next.add(node.id);
                      return next;
                    })
                  }
                  disableGutters
                  slotProps={{ transition: { unmountOnExit: true } }}
                  sx={{
                    mb: 1,
                    border: '1px solid',
                    borderColor: 'divider',
                    bgcolor: '#101522',
                    '&:before': { display: 'none' },
                  }}
                >
                  <AccordionSummary
                    expandIcon={<ExpandMoreRoundedIcon />}
                    aria-label={`Логи кубика ${node.title}`}
                    sx={{
                      minHeight: 40,
                      '& .MuiAccordionSummary-content': {
                        alignItems: 'center',
                        gap: 1,
                        minWidth: 0,
                      },
                    }}
                  >
                    <Tooltip title={node.id}>
                      <Typography variant="body2" noWrap sx={{ flex: 1 }}>
                        {node.title}
                      </Typography>
                    </Tooltip>
                    {record?.loading && <CircularProgress size={14} />}
                    {node.status && <StatusChip status={node.status} />}
                    {node.attempt !== undefined && (
                      <Typography variant="caption" color="text.secondary">
                        #{node.attempt}
                        {node.exitCode === undefined
                          ? ''
                          : ` · код ${node.exitCode}`}
                      </Typography>
                    )}
                  </AccordionSummary>
                  <AccordionDetails sx={{ pt: 0 }}>
                    {record?.error ? (
                      <Alert severity="error">
                        Не удалось загрузить логи: {record.error}
                      </Alert>
                    ) : !record.text ? (
                      <Typography variant="body2" color="text.secondary">
                        Лог пуст.
                      </Typography>
                    ) : (
                      <Box
                        component="pre"
                        role="log"
                        aria-label={`Вывод ${node.title}`}
                        sx={{
                          m: 0,
                          whiteSpace: 'pre-wrap',
                          overflowWrap: 'anywhere',
                          fontFamily: 'monospace',
                          fontSize: 12,
                          lineHeight: 1.65,
                        }}
                      >
                        {highlighted(record.text, search)}
                      </Box>
                    )}
                  </AccordionDetails>
                </Accordion>
              );
            })}
          </>
        )}
      </Box>
    </Box>
  );
}
