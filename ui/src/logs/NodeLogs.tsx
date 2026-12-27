import { useState } from 'react';
import { Box, Button, IconButton, Stack, Typography } from '@mui/material';
import RefreshRoundedIcon from '@mui/icons-material/RefreshRounded';
import type { PipelineNode } from '../domain/pipeline';
import type { PipelineRepository } from '../repository/PipelineRepository';
import { terminalStatus, type Run, type RunSnapshot } from '../runtime/types';
import { LogOutput } from './LogOutput';
import { useRunLogs } from './useRunLogs';

export function NodeLogs({
  node,
  columns,
  repository,
  runId,
  run,
  snapshot,
  mock,
  onChooseRun,
  noRunsMessage,
}: {
  node: PipelineNode;
  columns: boolean;
  repository: PipelineRepository;
  runId: string | null;
  run: Run | null;
  snapshot: RunSnapshot | null;
  mock: boolean;
  onChooseRun: () => void;
  noRunsMessage: string | null;
}) {
  const [refresh, setRefresh] = useState(0);
  const status = snapshot?.nodes.find((entry) => entry.nodeId === node.id);
  const eligible = !snapshot || Boolean(status) || mock;
  const runStatus = snapshot?.status ?? run?.status;
  const records = useRunLogs({
    open: true,
    ready: true,
    runId,
    nodes: eligible ? [{ id: node.id, title: node.title || node.id, ...status }] : [],
    repository,
    status: runStatus,
    refresh,
  });
  if (!runId) {
    return (
      <Box>
        {columns && <Typography variant="subtitle2">Логи</Typography>}
        {noRunsMessage ? (
          <Typography variant="body2" color="text.secondary">{noRunsMessage}</Typography>
        ) : (
          <Button size="small" onClick={onChooseRun}>
            Выбрать запуск для логов
          </Button>
        )}
      </Box>
    );
  }
  const record = records[node.id];
  const waiting = eligible &&
    (status ? !terminalStatus(status.status) : !runStatus || !terminalStatus(runStatus));
  if (waiting || record?.loading || record?.error) {
    return (
      <Stack direction="row" spacing={1} sx={{ alignItems: 'center' }}>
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
  if (!record?.text && !columns) return null;
  return (
    <>
      <Typography variant="subtitle2" sx={{ mb: 0.5 }}>Логи</Typography>
      {record?.text ? (
        <LogOutput text={record.text} label="Логи кубика" />
      ) : (
        <Typography variant="body2" color="text.secondary">Нет записей для этого кубика</Typography>
      )}
    </>
  );
}
