import { useEffect, useMemo, useState, type ReactNode } from 'react';
import {
  Accordion,
  AccordionDetails,
  AccordionSummary,
  Alert,
  Autocomplete,
  Box,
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
import { ResizableBottomPanel } from '../editor/ResizableBottomPanel';
import type { PipelineDefinition } from '../domain/pipeline';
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
  nodeIds: string[];
  onNodeIds: (ids: string[]) => void;
  loadRevisionDefinition?: (
    revision: number,
    signal: AbortSignal,
  ) => Promise<PipelineDefinition>;
}) {
  const [maximized, setMaximized] = useState(false);
  const [query, setQuery] = useState('');
  const [refresh, setRefresh] = useState(0);
  const [graphRefresh, setGraphRefresh] = useState(0);
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());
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
    open,
    runId,
    ready: scopeReady,
    nodes: selected,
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
  if (!open) return null;
  return (
    <ResizableBottomPanel
      label="Логи запуска"
      resizeLabel="Высота панели логов"
      storageKey="p-graph:logs-height"
      defaultHeight={300}
      maximized={maximized}
    >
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
    </ResizableBottomPanel>
  );
}
