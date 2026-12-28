import type { NodeStatus } from '../runtime/types';
import { StatusChip } from '../runtime/RunStatusLabel';
import { EditorSidePanel } from './EditorSidePanel';
import { PythonEnvironmentEditor } from './PythonEnvironmentEditor';
import { PythonResourcesEditor } from './PythonResourcesEditor';
import { PortsEditor } from './PortsEditor';
import {
  Alert,
  Button,
  Divider,
  FormControlLabel,
  MenuItem,
  Stack,
  Switch,
  TextField,
} from '@mui/material';
import DeleteOutlineRoundedIcon from '@mui/icons-material/DeleteOutlineRounded';
import type {
  ConfigPropertySchema,
  NodeTypeDefinition,
  PipelineNode,
  PortDefinition,
  PythonImplementation,
  ValidationIssue,
} from '../domain/pipeline';

interface NodeInspectorProps {
  node?: PipelineNode;
  nodeType?: NodeTypeDefinition;
  issues: ValidationIssue[];
  onTitleChange: (title: string) => void;
  onConfigChange: (name: string, value: unknown) => void;
  nodeStatus?: NodeStatus;
  onEnvironmentChange: (
    patch: Pick<PythonImplementation, 'pythonVersion' | 'requirements'>,
  ) => void;
  onDelete: () => void;
  onClose: () => void;
}

type ValueField = Pick<PortDefinition, 'name' | 'title' | 'dataType'> & { value: string };

function fieldValue(value: unknown): string | number {
  if (typeof value === 'number' || typeof value === 'string') return value;
  return '';
}

function ConfigField({
  name,
  schema,
  value,
  error,
  onChange,
}: {
  name: string;
  schema: ConfigPropertySchema;
  value: unknown;
  error?: string;
  onChange: (value: unknown) => void;
}) {
  const label = schema.title ?? name;

  if (schema.type === 'array')
    return (
      <TextField
        multiline
        size="small"
        fullWidth
        label={label}
        value={Array.isArray(value) ? value.join('\n') : ''}
        error={Boolean(error)}
        helperText={error ?? 'По одному значению в строке'}
        onChange={(e) => onChange(e.target.value.split('\n').filter(Boolean))}
      />
    );

  if (schema.type === 'boolean') {
    return (
      <FormControlLabel
        control={
          <Switch
            checked={value === true}
            onChange={(_, checked) => onChange(checked)}
          />
        }
        label={label}
      />
    );
  }

  if (schema.enum) {
    return (
      <TextField
        select
        size="small"
        fullWidth
        label={label}
        value={fieldValue(value)}
        error={Boolean(error)}
        helperText={error ?? schema.description}
        onChange={(event) => onChange(event.target.value)}
      >
        {schema.enum.map((option) => (
          <MenuItem key={String(option)} value={fieldValue(option)}>
            {String(option)}
          </MenuItem>
        ))}
      </TextField>
    );
  }

  const numeric = schema.type === 'number' || schema.type === 'integer';

  return (
    <TextField
      size="small"
      fullWidth
      type={numeric ? 'number' : 'text'}
      label={label}
      value={fieldValue(value)}
      error={Boolean(error)}
      helperText={error ?? schema.description}
      onChange={(event) => {
        const next = event.target.value;
        onChange(numeric && next !== '' ? Number(next) : next);
      }}
    />
  );
}

export function NodeInspector({
  node,
  nodeType,
  issues,
  onTitleChange,
  onConfigChange,
  onDelete,
  onClose,
  onEnvironmentChange,
  nodeStatus,
}: NodeInspectorProps) {
  const valueFields = Array.isArray(node?.config.values)
    ? (node.config.values as ValueField[])
    : [];

  return (
    <EditorSidePanel title="Настройки кубика" onClose={onClose}>
      {!node ? (
        <Alert severity="info" variant="outlined">
          Выберите кубик на холсте, чтобы изменить его настройки.
        </Alert>
      ) : (
        <Stack spacing={2}>
          <TextField
            size="small"
            fullWidth
            label="Название кубика"
            value={node.title ?? ''}
            onChange={(event) => onTitleChange(event.target.value)}
          />

          {nodeStatus && <StatusChip status={nodeStatus.status} />}
          {node.type === 'builtin.value-input' && nodeType && (
            <PortsEditor
              key={node.id}
              direction="outputs"
              ports={valueFields}
              values={Object.fromEntries(
                valueFields.map(({ name, value }) => [name, value]),
              )}
              onSave={(ports, _renamed, values) =>
                onConfigChange('values', ports.map(({ name, title, dataType }) => ({
                  name, title, dataType, value: values?.[name] ?? '',
                })))
              }
            />
          )}
          {node.type === 'builtin.python' && (
            <PythonEnvironmentEditor
              key={node.id}
              implementation={node.implementation}
              onChange={onEnvironmentChange}
            />
          )}
          {node.type === 'builtin.python' && (
            <PythonResourcesEditor
              node={node}
              onChange={onConfigChange}
            />
          )}
          {nodeType && node.type !== 'builtin.value-input' &&
            Object.entries(nodeType.configSchema.properties)
              .filter(([name]) => {
                if (node.type === 'builtin.file-input') return name !== 'inputName';
                if (node.type === 'builtin.python') return !['pythonVersion', 'requirements', 'bound', 'cpu', 'ram', 'vram', 'diskSpace'].includes(name);
                return true;
              })
              .map(([name, schema]) => {
                const fieldIssue = issues.find(
                  (current) => current.location.configPath === `/${name}`,
                );
                return (
                  <ConfigField
                    key={name}
                    name={name}
                    schema={schema}
                    value={node.config[name]}
                    error={fieldIssue?.message}
                    onChange={(value) => onConfigChange(name, value)}
                  />
                );
              })}

          <Divider />
          <Button
            color="error"
            variant="outlined"
            startIcon={<DeleteOutlineRoundedIcon />}
            onClick={onDelete}
          >
            Удалить кубик
          </Button>
        </Stack>
      )}
    </EditorSidePanel>
  );
}
