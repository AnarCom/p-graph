import { MenuItem, TextField } from '@mui/material';
import { StatusIcon, formatRunDate } from './RunStatusLabel';
import { statusLabel, type Run, type RunStatus } from './types';

interface Props {
  runs: Run[];
  runId: string | null;
  status?: RunStatus;
  compact?: boolean;
  disabled?: boolean;
  onChange: (runId: string | null) => void;
}

export function RunSelect({ runs, runId, status, compact, disabled, onChange }: Props) {
  return (
    <TextField
      select
      size="small"
      label="Запуск"
      value={runId ?? ''}
      disabled={disabled}
      fullWidth={!compact}
      slotProps={{ select: { sx: { fontSize: 14 } } }}
      sx={compact ? { flex: 1, minWidth: 150, maxWidth: 340 } : undefined}
      onChange={(event) => onChange(event.target.value || null)}
    >
      <MenuItem value="">Выберите запуск</MenuItem>
      {runId && !runs.some((run) => run.runId === runId) && (
        <MenuItem value={runId}>Загрузка запуска…</MenuItem>
      )}
      {runs.map((run) => {
        const current = run.runId === runId && status ? status : run.status;
        return (
          <MenuItem key={run.runId} value={run.runId} sx={{ whiteSpace: 'normal' }}>
            {!compact && <StatusIcon status={current} sx={{ mr: 1 }} />}
            Ревизия {run.revision} · {statusLabel[current]}
            {run.createdAt ? ` · ${formatRunDate(run.createdAt)}` : ''}
          </MenuItem>
        );
      })}
    </TextField>
  );
}
