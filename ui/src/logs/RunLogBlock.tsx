import {
  Accordion, AccordionDetails, AccordionSummary, Alert, CircularProgress, Tooltip, Typography,
} from '@mui/material';
import ExpandMoreRoundedIcon from '@mui/icons-material/ExpandMoreRounded';
import { statusLabel, terminalStatus, type RunStatus } from '../runtime/types';
import { StatusChip } from '../runtime/RunStatusLabel';
import type { LogNode, LogRecord, LogSearch } from './runLogs';
import { LogOutput } from './LogOutput';

export function RunLogBlock({
  node, record, runStatus, expanded, onExpanded, search,
}: {
  node: LogNode;
  record?: LogRecord;
  runStatus?: RunStatus;
  expanded: boolean;
  onExpanded: (expanded: boolean) => void;
  search?: LogSearch;
}) {
  const pending = node.status
    ? !terminalStatus(node.status)
    : !runStatus || !terminalStatus(runStatus);
  if (!record?.available && !record?.error) {
    if (!pending && !record?.loading) return null;
    return (
      <Typography component="p" variant="body2" color="text.secondary">
        {node.title} · {record?.loading ? 'Загрузка логов…' : statusLabel[node.status ?? runStatus ?? 'Pending']}
      </Typography>
    );
  }
  return (
    <Accordion
      expanded={expanded}
      onChange={(_, value) => onExpanded(value)}
      disableGutters
      slotProps={{ transition: { timeout: 150, unmountOnExit: true } }}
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
          <LogOutput
            label={`Вывод ${node.title}`}
            text={record.text}
            search={search}
          />
        )}
      </AccordionDetails>
    </Accordion>
  );
}
