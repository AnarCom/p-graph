import { downloadBlob } from '../downloadBlob';
import { useDeferredValue, useEffect, useMemo, useState } from 'react';
import {
  Alert,
  Box,
  Chip,
  CircularProgress,
  IconButton,
  Stack,
  Tooltip,
  Typography,
} from '@mui/material';
import TerminalRoundedIcon from '@mui/icons-material/TerminalRounded';
import CloseRoundedIcon from '@mui/icons-material/CloseRounded';
import RefreshRoundedIcon from '@mui/icons-material/RefreshRounded';
import DownloadRoundedIcon from '@mui/icons-material/DownloadRounded';
import { PanelCloseButton, PanelExpandButton, ResizableBottomPanel } from '../editor/ResizableBottomPanel';
import type { PipelineDefinition } from '../domain/pipeline';
import type { PipelineRepository } from '../repository/PipelineRepository';
import type { Run, RunSnapshot } from '../runtime/types';
import { RunSelect } from '../runtime/RunSelect';
import { collectLogNodes, exportLogs, logSearch } from './runLogs';
import { RunLogBlock } from './RunLogBlock';
import { LogFilters } from './LogFilters';
import { useRunLogs } from './useRunLogs';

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
  const selected = useMemo(
    () => nodeIds.length ? nodes.filter((node) => nodeIds.includes(node.id)) : nodes,
    [nodes, nodeIds],
  );
  const records = useRunLogs({
    open,
    runId,
    ready: scopeReady,
    nodes: selected,
    repository,
    status: runStatus,
    refresh,
  });
  const deferredQuery = useDeferredValue(query.trim());
  const search = useMemo(() => logSearch(deferredQuery), [deferredQuery]);
  const matches = useMemo(
    () => new Set(
      search && open
        ? selected.filter((node) => search.pattern.test(records[node.id]?.text ?? ''))
        : [],
    ),
    [search, open, selected, records],
  );
  const visible = search
    ? selected.filter((node) => !records[node.id]?.available || matches.has(node))
    : selected;
  const loading = selected.some((node) => records[node.id]?.loading);
  function setExpanded(id: string, expanded: boolean) {
    setCollapsed((previous) => {
      const next = new Set(previous);
      if (expanded) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  const download = () => {
    if (!run) return;
    const blob = new Blob([exportLogs(run, selected, records, mock)], {
      type: 'text/plain;charset=utf-8',
    });
    downloadBlob(blob, `pgraph-${run.runId.slice(0, 8)}.log`);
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
        className="log-toolbar"
        direction="row"
        sx={{
          alignItems: 'center',
          px: 1.5,
          pt: maximized ? 2 : 0.5,
          pb: 0.5,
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
          <RunSelect compact runs={runs} runId={runId} status={runStatus} onChange={onRun} />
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
        <PanelExpandButton
          panel="логов"
          maximized={maximized}
          onToggle={() => setMaximized((value) => !value)}
        />
        <PanelCloseButton label="Закрыть логи" onClose={onClose} />
      </Stack>
      <LogFilters
        nodes={nodes}
        nodeIds={nodeIds}
        onNodeIds={onNodeIds}
        query={query}
        onQuery={setQuery}
        disabled={!runId || !scopeReady}
        matchCount={search ? matches.size : undefined}
      />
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
            {visible.map((node) => (
              <RunLogBlock
                key={node.id}
                node={node}
                record={records[node.id]}
                runStatus={runStatus}
                expanded={!collapsed.has(node.id)}
                onExpanded={(expanded) => setExpanded(node.id, expanded)}
                search={search}
              />
            ))}
          </>
        )}
      </Box>
    </ResizableBottomPanel>
  );
}
