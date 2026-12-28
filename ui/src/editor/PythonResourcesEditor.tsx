import { MenuItem, Stack, TextField, Typography } from '@mui/material';
import type { PipelineNode } from '../domain/pipeline';
import { pythonResourcesIssues } from './pythonResources';

export function PythonResourcesEditor({
  node,
  onChange,
}: {
  node: PipelineNode;
  onChange: (name: string, value: unknown) => void;
}) {
  const config = node.config;
  const localIssues = pythonResourcesIssues(config);
  const bound = typeof config.bound === 'string' ? config.bound : '';
  const cpu = typeof config.cpu === 'number' ? config.cpu : '';
  const text = (name: 'ram' | 'vram' | 'diskSpace') =>
    typeof config[name] === 'string' ? (config[name] as string) : '';
  const error = (field: string) =>
    localIssues.find((issue) => issue.field === field)?.message;
  const changeText = (name: string, value: string) =>
    onChange(name, value.trim() === '' ? undefined : value);

  return (
    <Stack spacing={1.5}>
      <Typography variant="subtitle2">Ресурсы</Typography>
      <TextField
        select
        fullWidth
        size="small"
        label="Тип нагрузки"
        value={bound}
        helperText={error('bound') ?? 'Привязка задачи к CPU или GPU'}
        error={Boolean(error('bound'))}
        onChange={(event) => changeText('bound', event.target.value)}
      >
        <MenuItem value="">Не указан</MenuItem>
        <MenuItem value="cpu">cpu</MenuItem>
        <MenuItem value="gpu">gpu</MenuItem>
      </TextField>
      <TextField
        fullWidth
        size="small"
        type="number"
        label="CPU (vCPU)"
        value={cpu}
        placeholder="0.5"
        helperText={error('cpu') ?? 'Число vCPU, до трёх знаков после запятой'}
        error={Boolean(error('cpu'))}
        onChange={(event) => {
          const next = event.target.value;
          onChange('cpu', next === '' ? undefined : Number(next));
        }}
      />
      <TextField
        fullWidth
        size="small"
        label="RAM"
        value={text('ram')}
        placeholder="256Mi"
        helperText={error('ram') ?? 'Например 256Mi, 1Gi'}
        error={Boolean(error('ram'))}
        onChange={(event) => changeText('ram', event.target.value)}
      />
      <TextField
        fullWidth
        size="small"
        label="VRAM"
        value={text('vram')}
        placeholder="0"
        helperText={error('vram') ?? 'Для GPU-задач, например 8Gi'}
        error={Boolean(error('vram'))}
        onChange={(event) => changeText('vram', event.target.value)}
      />
      <TextField
        fullWidth
        size="small"
        label="Временный диск"
        value={text('diskSpace')}
        placeholder="1Gi"
        helperText={error('diskSpace') ?? 'Например 1Gi, 512Mi'}
        error={Boolean(error('diskSpace'))}
        onChange={(event) => changeText('diskSpace', event.target.value)}
      />
      <Typography variant="caption" color="text.secondary">
        Поля необязательны: заполненные передаются в Kubernetes как запросы
        ресурсов задачи.
      </Typography>
    </Stack>
  );
}
