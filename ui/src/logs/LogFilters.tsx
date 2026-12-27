import { Autocomplete, Box, InputAdornment, TextField, Typography } from '@mui/material';
import SearchRoundedIcon from '@mui/icons-material/SearchRounded';
import type { LogNode } from './runLogs';

export function LogFilters({
  nodes, nodeIds, onNodeIds, query, onQuery, disabled, matchCount,
}: {
  nodes: LogNode[];
  nodeIds: string[];
  onNodeIds: (ids: string[]) => void;
  query: string;
  onQuery: (value: string) => void;
  disabled: boolean;
  matchCount?: number;
}) {
  return (
    <>
      <Box
        className="log-filters"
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
          disabled={disabled}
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
          disabled={disabled}
          value={query}
          onChange={(event) => onQuery(event.target.value)}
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
          · блоки по кубикам{matchCount !== undefined ? ` · совпадения в ${matchCount}` : ''}
        </Typography>
      </Box>
    </>
  );
}
