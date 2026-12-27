import ChevronRightRoundedIcon from '@mui/icons-material/ChevronRightRounded';
import ErrorOutlineRoundedIcon from '@mui/icons-material/ErrorOutlineRounded';
import { Alert, Box, ButtonBase, Chip, Stack, Typography } from '@mui/material';
import type { PipelineDefinition, ValidationIssue } from '../domain/pipeline';
import { EditorSidePanel } from './EditorSidePanel';

interface GraphIssuesPanelProps {
  definition: PipelineDefinition;
  issues: ValidationIssue[];
  onFocusNode: (nodeId: string) => void;
  onClose: () => void;
}

export function GraphIssuesPanel({
  definition,
  issues,
  onFocusNode,
  onClose,
}: GraphIssuesPanelProps) {
  const nodes = new Map(definition.nodes.map((node) => [node.id, node]));
  const edges = new Map(definition.edges.map((edge) => [edge.id, edge]));

  return (
    <EditorSidePanel
      title="Проблемы графа"
      badge={<Chip size="small" color="error" variant="outlined" label={issues.length} />}
      onClose={onClose}
    >
      <Stack spacing={1.5}>
        {issues.length === 0 && (
          <Alert severity="info" variant="outlined">
            Список пуст. Нажмите «Проверить», чтобы обновить его.
          </Alert>
        )}
        {issues.map(({ code, location, message }, index) => {
          const edge = location.edgeId && edges.get(location.edgeId);
          const nodeId = location.nodeId ?? (edge && edge.target.nodeId);
          const node = nodeId && nodes.get(nodeId);
          const label = location.edgeId
            ? `Связь · ${location.edgeId}`
            : (node && node.title) || location.nodeId || 'Весь граф';
          const content = (
            <Stack spacing={0.75} sx={{ width: '100%', overflowWrap: 'anywhere' }}>
              <Stack direction="row" sx={{ gap: 0.75, alignItems: 'center' }}>
                <ErrorOutlineRoundedIcon color="error" sx={{ fontSize: 18 }} />
                <Typography variant="subtitle2" sx={{ flex: 1 }}>{label}</Typography>
                {node && <ChevronRightRoundedIcon fontSize="small" color="action" />}
              </Stack>
              <Typography variant="body2">{message}</Typography>
              <Typography variant="caption" color="text.secondary">
                {code}{location.nodeId && location.nodeId !== label && ` · ${location.nodeId}`}
              </Typography>
            </Stack>
          );
          const key = `${code}-${index}`;
          const card = {
            p: 1.5,
            border: '1px solid',
            borderColor: 'rgba(251, 113, 133, 0.36)',
            borderRadius: 1.5,
            bgcolor: 'rgba(251, 113, 133, 0.06)',
          };
          return node ? (
            <ButtonBase
              key={key}
              onClick={() => onFocusNode(node.id)}
              sx={{
                ...card,
                textAlign: 'left',
                '&:hover, &.Mui-focusVisible': {
                  bgcolor: 'rgba(251, 113, 133, 0.12)',
                  borderColor: 'error.main',
                },
              }}
            >
              {content}
            </ButtonBase>
          ) : (
            <Box key={key} sx={card}>{content}</Box>
          );
        })}
      </Stack>
    </EditorSidePanel>
  );
}
