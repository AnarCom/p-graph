import type { NodeStatus } from '../runtime/types';
import { statusLabel } from '../runtime/types';
import { PythonEnvironmentEditor } from './PythonEnvironmentEditor';
import { PortsEditor } from './PortsEditor';
import { lazy, Suspense } from 'react';
import { NodeLogsPanel } from './NodeLogsPanel';
import type { PipelineRepository } from '../repository/PipelineRepository';
import {
  Alert,
  Box,
  Button,
  ButtonBase,
  Chip,
  Divider,
  FormControlLabel,
  MenuItem,
  Stack,
  Switch,
  Tab,
  Tabs,
  TextField,
  Typography,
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
import {
  valueInputDataType,
  valueInputError,
  valueInputType,
  valueInputTypes,
} from '../domain/valueInput';

const PythonEditor = lazy(() =>
  import('./PythonEditor').then((module) => ({ default: module.PythonEditor })),
);

interface NodeInspectorProps {
  mode: InspectorMode;
  node?: PipelineNode;
  nodeType?: NodeTypeDefinition;
  issues: ValidationIssue[];
  allIssues: ValidationIssue[];
  onTitleChange: (title: string) => void;
  onConfigChange: (name: string, value: unknown) => void;
  repository: PipelineRepository;
  logsAvailable?: boolean;
  runId?: string;
  runLinesUrl?: string;
  runtime?: boolean;
  nodeStatus?: NodeStatus;
  onTextChange?: (text: string) => void;
  onCodeChange: (code: string) => void;
  onEnvironmentChange: (
    patch: Pick<PythonImplementation, 'pythonVersion' | 'requirements'>,
  ) => void;
  onPortsChange: (
    direction: 'inputs' | 'outputs',
    ports: PortDefinition[],
    renamed: Record<string, string>,
  ) => void;
  onDelete: () => void;
  onModeChange: (mode: InspectorMode) => void;
  onIssueClick: (issue: ValidationIssue) => void;
}

export type InspectorMode = 'settings' | 'issues' | 'logs';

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
  mode,
  node,
  nodeType,
  issues,
  allIssues,
  onTitleChange,
  onConfigChange,
  onDelete,
  onCodeChange,
  onEnvironmentChange,
  onPortsChange,
  repository,
  logsAvailable = true,
  runId,
  runLinesUrl,
  runtime = false,
  nodeStatus,
  onTextChange,
  onModeChange,
  onIssueClick,
}: NodeInspectorProps) {
  const valueType =
    node?.type === valueInputType ? valueInputDataType(node.config) : undefined;
  const locationLabel = (current: ValidationIssue) => {
    if (current.location.nodeId) return `Узел: ${current.location.nodeId}`;
    if (current.location.edgeId) return `Связь: ${current.location.edgeId}`;
    return 'Весь граф';
  };

  return (
    <Box
      component="aside"
      sx={{
        width: 320,
        minWidth: 320,
        borderLeft: '1px solid',
        borderColor: 'divider',
        bgcolor: 'background.paper',
        overflowY: 'auto',
      }}
    >
      <Tabs
        value={mode}
        onChange={(_, value: InspectorMode) => onModeChange(value)}
        variant="standard"
        sx={{
          minHeight: 56,
          '& .MuiTab-root': {
            minWidth: 0,
            flex: '1 1 auto',
            px: 1,
            whiteSpace: 'nowrap',
          },
        }}
      >
        <Tab value="settings" label="Настройки" />
        <Tab value="logs" label="Логи" />
        <Tab
          value="issues"
          aria-label={
            allIssues.length ? `Проблемы: ${allIssues.length}` : 'Проблемы'
          }
          label={
            <Box
              component="span"
              sx={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: 0.5,
                whiteSpace: 'nowrap',
              }}
            >
              Проблемы
              {allIssues.length > 0 && (
                <Box
                  component="span"
                  sx={{
                    px: 0.5,
                    minWidth: 16,
                    border: '1px solid',
                    borderColor: 'currentColor',
                    borderRadius: 1,
                    fontSize: 11,
                    lineHeight: 1.4,
                    fontVariantNumeric: 'tabular-nums',
                  }}
                >
                  {allIssues.length}
                </Box>
              )}
            </Box>
          }
        />
      </Tabs>
      <Divider />

      {mode === 'issues' ? (
        <Stack spacing={1.5} sx={{ p: 2 }}>
          {allIssues.length === 0 ? (
            <Alert severity="success" variant="outlined">
              После последней проверки проблем не найдено.
            </Alert>
          ) : (
            <>
              <Typography variant="body2" color="text.secondary">
                Нажмите на проблему, чтобы выбрать связанный элемент графа.
              </Typography>
              {allIssues.map((current, index) => (
                <ButtonBase
                  key={`${current.code}-${index}`}
                  onClick={() => onIssueClick(current)}
                  sx={{
                    display: 'block',
                    width: '100%',
                    p: 1.25,
                    textAlign: 'left',
                    border: '1px solid',
                    borderColor: 'rgba(251, 113, 133, 0.42)',
                    borderRadius: 1.5,
                    bgcolor: 'rgba(251, 113, 133, 0.06)',
                    '&:hover': {
                      bgcolor: 'rgba(251, 113, 133, 0.12)',
                      borderColor: 'error.main',
                    },
                  }}
                >
                  <Stack spacing={0.75}>
                    <Stack
                      direction="row"
                      sx={{ justifyContent: 'space-between', gap: 1 }}
                    >
                      <Chip
                        size="small"
                        color="error"
                        variant="outlined"
                        label={current.code}
                        sx={{ height: 22, maxWidth: 190 }}
                      />
                      <Typography variant="caption" color="text.secondary">
                        {locationLabel(current)}
                      </Typography>
                    </Stack>
                    <Typography variant="body2">{current.message}</Typography>
                  </Stack>
                </ButtonBase>
              ))}
            </>
          )}
        </Stack>
      ) : mode === 'logs' && node ? (
        logsAvailable ? (
          <NodeLogsPanel
            key={`${node.id}-${runId}`}
            runId={runId}
            runtime={runtime}
            nodeStatus={nodeStatus}
            nodeId={node.id}
            repository={repository}
          />
        ) : (
          <Alert severity="info" sx={{ m: 2 }}>
            Выберите запуск в панели над графом, чтобы посмотреть логи кубика.
          </Alert>
        )
      ) : !node ? (
        <Stack spacing={1.5} sx={{ p: 2 }}>
          <Alert severity="info" variant="outlined">
            Выберите узел на canvas, чтобы изменить его параметры.
          </Alert>
          {allIssues.length > 0 && (
            <Button
              color="error"
              variant="outlined"
              onClick={() => onModeChange('issues')}
            >
              Открыть проблемы ({allIssues.length})
            </Button>
          )}
        </Stack>
      ) : (
        <Stack spacing={2} sx={{ p: 2 }}>
          <TextField
            size="small"
            fullWidth
            label="Название блока"
            value={node.title ?? ''}
            onChange={(event) => onTitleChange(event.target.value)}
          />

          <Box>
            <Typography variant="caption" color="text.secondary">
              Тип
            </Typography>
            <Typography variant="body2">
              {node.type}@{node.typeVersion}
            </Typography>
          </Box>

          {nodeStatus && (
            <Chip
              label={`${statusLabel[nodeStatus.status]} · попытка ${nodeStatus.attempt}${nodeStatus.exitCode === undefined ? '' : ` · код ${nodeStatus.exitCode}`}`}
            />
          )}
          {valueType && (
            <>
              <TextField
                select
                size="small"
                label="Тип значения"
                value={Object.hasOwn(valueInputTypes, valueType) ? valueType : ''}
                onChange={(event) => {
                  const nextType = event.target.value;
                  onConfigChange('dataType', nextType);
                  if (nextType !== 'text')
                    onConfigChange('value', nextType === 'boolean' ? 'false' : '');
                }}
              >
                {Object.entries(valueInputTypes).map(([type, title]) => (
                  <MenuItem key={type} value={type}>
                    {title}
                  </MenuItem>
                ))}
              </TextField>
              {valueType === 'text' ? (
                <TextField
                  label="Значение"
                  multiline
                  minRows={5}
                  value={String(node.ui?.textContent ?? '')}
                  onChange={(event) => onTextChange?.(event.target.value)}
                />
              ) : valueType === 'boolean' ? (
                <TextField
                  select
                  size="small"
                  label="Значение"
                  value={String(node.config.value ?? '')}
                  onChange={(event) => onConfigChange('value', event.target.value)}
                >
                  <MenuItem value="true">Истина</MenuItem>
                  <MenuItem value="false">Ложь</MenuItem>
                </TextField>
              ) : (
                <TextField
                  size="small"
                  label="Значение"
                  multiline={valueType === 'json'}
                  minRows={valueType === 'json' ? 5 : undefined}
                  value={String(node.config.value ?? '')}
                  slotProps={{
                    htmlInput: {
                      inputMode: valueType === 'integer' ? 'numeric' : valueType === 'float' ? 'decimal' : undefined,
                    },
                  }}
                  helperText={valueInputError(node.config)}
                  onChange={(event) => onConfigChange('value', event.target.value)}
                />
              )}
            </>
          )}
          {nodeType?.editablePorts && (
            <>
              <PortsEditor
                runtime={runtime}
                direction="inputs"
                ports={nodeType.inputs}
                onSave={(ports, renamed) =>
                  onPortsChange('inputs', ports, renamed)
                }
              />
              <PortsEditor
                runtime={runtime}
                direction="outputs"
                ports={nodeType.outputs}
                returnInputs={
                  node.type === 'builtin.return' ? nodeType.inputs : undefined
                }
                onSave={(ports, renamed) =>
                  onPortsChange('outputs', ports, renamed)
                }
              />
            </>
          )}
          {node.type === 'builtin.python' && (
            <PythonEnvironmentEditor
              key={node.id}
              implementation={node.implementation}
              onChange={onEnvironmentChange}
            />
          )}
          {node.type === 'builtin.python' && (
            <Suspense fallback={<Typography>Загрузка редактора…</Typography>}>
              <PythonEditor
                key={node.id}
                nodeId={node.id}
                runLinesUrl={runLinesUrl}
                code={node.implementation?.code ?? ''}
                onChange={onCodeChange}
              />
            </Suspense>
          )}

          {nodeType &&
            Object.entries(nodeType.configSchema.properties)
              .filter(
                ([name]) =>
                  !(
                    node.type === valueInputType ||
                    (node.type === 'builtin.python' &&
                      ['pythonVersion', 'requirements'].includes(name))
                  ),
              )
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

          {issues.length > 0 && (
            <Stack spacing={1}>
              <Typography variant="subtitle2">Ошибки узла</Typography>
              {issues.map((current, index) => (
                <Alert
                  key={`${current.code}-${index}`}
                  severity="error"
                  variant="outlined"
                >
                  {current.message}
                </Alert>
              ))}
            </Stack>
          )}

          <Divider />
          <Button
            color="error"
            variant="outlined"
            startIcon={<DeleteOutlineRoundedIcon />}
            onClick={onDelete}
          >
            Удалить узел
          </Button>
        </Stack>
      )}
    </Box>
  );
}
