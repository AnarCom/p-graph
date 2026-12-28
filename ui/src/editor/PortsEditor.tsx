import { useState } from 'react';
import {
  Alert,
  Button,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  MenuItem,
  Stack,
  TextField,
} from '@mui/material';
import type { PortDefinition } from '../domain/pipeline';
import {
  portTypeLabel,
  validPortDefinitions,
  valueOutputDataType,
} from './nodePorts';

const portDataTypes = [
  'text',
  'number',
  'boolean',
  'json',
  'multipart',
  'artifact.file',
  'control',
  'any',
];
const valueDataTypes = ['text', 'integer', 'float', 'boolean', 'json'];
const runtimePortDataTypes = [
  ...valueDataTypes,
  'multipart',
  'artifact.file',
  'control',
  'any',
];

interface Props {
  direction: 'inputs' | 'outputs';
  ports: PortDefinition[];
  returnInputs?: PortDefinition[];
  values?: Record<string, string>;
  onSave: (
    ports: PortDefinition[],
    renamed: Record<string, string>,
    values?: Record<string, string>,
  ) => void;
  runtime?: boolean;
}

export function PortsEditor({
  direction,
  ports,
  returnInputs,
  values,
  onSave,
  runtime = false,
}: Props) {
  const [open, setOpen] = useState(false);
  const [rows, setRows] = useState<
    { original?: string; port: PortDefinition; value?: string }[]
  >([]);
  const input = direction === 'inputs';
  const valueInput = values !== undefined;
  const valueType = valueOutputDataType(rows.map(({ port }) => port));
  const availableTypes = valueInput
    ? valueDataTypes
    : runtime
      ? runtimePortDataTypes
      : portDataTypes;
  const label = input ? 'Входные параметры' : 'Выходные параметры';
  const editLabel = input ? 'Редактировать входы' : 'Редактировать выходы';
  const update = (index: number, patch: Partial<PortDefinition>) =>
    setRows((current) =>
      current.map((row, i) =>
        i === index ? { ...row, port: { ...row.port, ...patch } } : row,
      ),
    );
  const changeValue = (index: number, value: string) =>
    setRows((current) =>
      current.map((row, i) => (i === index ? { ...row, value } : row)),
    );
  const valid =
    validPortDefinitions(
      rows.map((row) => row.port),
      input,
    ) &&
    (!valueInput ||
      (rows.length > 0 &&
        rows.every(({ port }) => valueDataTypes.includes(port.dataType)))) &&
    (!returnInputs ||
      rows.every(({ port }) =>
        returnInputs.some((source) => source.name === port.sourcePort),
      ));
  return (
    <>
      <Button
        variant="outlined"
        onClick={() => {
          setRows(
            ports.map((port) => ({
              original: port.name,
              port: structuredClone(port),
              value: values?.[port.name],
            })),
          );
          setOpen(true);
        }}
      >
        {valueInput ? 'Редактировать значения' : editLabel} ({ports.length})
      </Button>
      <Dialog
        open={open}
        onClose={() => setOpen(false)}
        maxWidth="md"
        fullWidth
      >
        <DialogTitle>{valueInput ? 'Значения' : label}</DialogTitle>
        <DialogContent>
          <Stack spacing={2} sx={{ pt: 1 }}>
            <Alert severity="info">
              {valueInput ? (
                <>
                  {rows.length > 0 && (
                    <>Тип выхода — {valueType}. </>
                  )}
                  Одно поле передаётся в своём типе, несколько — как multipart.
                </>
              ) : (
                <>
                  Имена: латинские буквы, цифры и _. Удаление порта удалит его
                  связи. Переименование сохранит связи.
                  {input &&
                    (runtime
                      ? ' Для запуска каждый вход требует одну связь. Разветвление выхода на разные входы разрешено.'
                      : ' Для нескольких стрелок оставьте максимум пустым; значение передаётся списком.')}
                  {returnInputs &&
                    ' Выходы return возвращают значения выбранных входов как результаты pipeline.'}
                </>
              )}
            </Alert>
            {rows.map(({ port, value }, index) => (
              <Stack
                key={index}
                spacing={1}
                sx={{
                  border: '1px solid',
                  borderColor: 'divider',
                  p: 1.5,
                  borderRadius: 1,
                }}
              >
                <Stack direction="row" spacing={1}>
                  <TextField
                    fullWidth
                    size="small"
                    label={`Имя ${valueInput ? 'поля' : 'порта'} ${index + 1}`}
                    value={port.name}
                    onChange={(event) =>
                      update(index, { name: event.target.value })
                    }
                  />
                  <TextField
                    fullWidth
                    size="small"
                    label="Название"
                    value={port.title}
                    onChange={(event) =>
                      update(index, { title: event.target.value })
                    }
                  />
                  <TextField
                    select
                    fullWidth
                    size="small"
                    label="Тип данных"
                    value={port.dataType}
                    disabled={Boolean(returnInputs)}
                    helperText={
                      returnInputs
                        ? 'Наследуется от входа-источника'
                        : undefined
                    }
                    onChange={(event) =>
                      update(index, { dataType: event.target.value })
                    }
                  >
                    {availableTypes
                      .filter(
                        (type) =>
                          type !== 'any' ||
                          input ||
                          Boolean(returnInputs) ||
                          port.dataType === 'any',
                      )
                      .map((type) => (
                        <MenuItem key={type} value={type}>
                          {portTypeLabel(type)}
                        </MenuItem>
                      ))}
                    {!availableTypes.includes(port.dataType) && (
                      <MenuItem value={port.dataType}>
                        {portTypeLabel(port.dataType)}
                      </MenuItem>
                    )}
                  </TextField>
                </Stack>
                {valueInput &&
                  (port.dataType === 'boolean' ? (
                    <TextField
                      select
                      size="small"
                      label={`Значение ${index + 1}`}
                      value={value === 'true' || value === 'false' ? value : ''}
                      onChange={(event) => changeValue(index, event.target.value)}
                    >
                      <MenuItem value="true">true</MenuItem>
                      <MenuItem value="false">false</MenuItem>
                    </TextField>
                  ) : (
                    <TextField
                      size="small"
                      label={`Значение ${index + 1}`}
                      multiline={port.dataType === 'text' || port.dataType === 'json'}
                      value={value ?? ''}
                      onChange={(event) => changeValue(index, event.target.value)}
                    />
                  ))}
                {input && (
                  <Stack direction="row" spacing={1}>
                    <TextField
                      size="small"
                      type="number"
                      disabled={runtime}
                      label="Минимум связей"
                      value={runtime ? 1 : (port.minConnections ?? 0)}
                      onChange={(event) =>
                        update(index, {
                          minConnections: Number(event.target.value),
                        })
                      }
                    />
                    <TextField
                      size="small"
                      type="number"
                      disabled={runtime}
                      label="Максимум связей"
                      value={runtime ? 1 : (port.maxConnections ?? '')}
                      helperText="Пусто — без ограничения"
                      onChange={(event) =>
                        update(index, {
                          maxConnections:
                            event.target.value === ''
                              ? null
                              : Number(event.target.value),
                        })
                      }
                    />
                  </Stack>
                )}
                {returnInputs && (
                  <TextField
                    select
                    size="small"
                    label="Вход-источник результата"
                    value={
                      returnInputs.some(
                        (source) => source.name === port.sourcePort,
                      )
                        ? port.sourcePort
                        : ''
                    }
                    onChange={(event) =>
                      update(index, {
                        sourcePort: event.target.value,
                        dataType: returnInputs.find(
                          (source) => source.name === event.target.value,
                        )!.dataType,
                      })
                    }
                  >
                    {returnInputs.map((source) => (
                      <MenuItem key={source.name} value={source.name}>
                        {source.name}
                      </MenuItem>
                    ))}
                  </TextField>
                )}
                <Button
                  color="error"
                  onClick={() =>
                    setRows((current) => current.filter((_, i) => i !== index))
                  }
                >
                  {valueInput ? 'Удалить значение' : 'Удалить порт'} {port.name}
                </Button>
              </Stack>
            ))}
            {!valid && (
              <Alert severity="error">
                {valueInput
                  ? 'Добавьте хотя бы одно значение с уникальным именем и допустимым типом.'
                  : 'Проверьте имена, типы и количество связей. Для выхода return выберите существующий вход.'}
              </Alert>
            )}
            <Button
              onClick={() => {
                let number = rows.length + 1;
                while (rows.some(({ port }) => port.name === `port_${number}`))
                  number++;
                const source = returnInputs?.[0];
                setRows((current) => [
                  ...current,
                  {
                    port: {
                      name: `port_${number}`,
                      title: `Параметр ${number}`,
                      dataType: source?.dataType ?? 'text',
                      ...(input
                        ? {
                            minConnections: 1,
                            maxConnections: runtime ? 1 : null,
                          }
                        : {}),
                      ...(source ? { sourcePort: source.name } : {}),
                    },
                  },
                ]);
              }}
            >
              {valueInput ? 'Добавить значение' : 'Добавить порт'}
            </Button>
          </Stack>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setOpen(false)}>Отмена</Button>
          <Button
            variant="contained"
            disabled={!valid}
            onClick={() => {
              onSave(
                rows.map((row) => row.port),
                Object.fromEntries(
                  rows
                    .filter(
                      (row) => row.original && row.original !== row.port.name,
                    )
                    .map((row) => [row.original!, row.port.name]),
                ),
                valueInput
                  ? Object.fromEntries(
                      rows.map(({ port, value }) => [port.name, value ?? '']),
                    )
                  : undefined,
              );
              setOpen(false);
            }}
          >
            Применить
          </Button>
        </DialogActions>
      </Dialog>
    </>
  );
}
