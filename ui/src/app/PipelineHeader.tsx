import { useMemo, useState } from 'react';
import {
  AppBar, Box, Button, Chip, Dialog, DialogActions, DialogContent, DialogTitle,
  IconButton, Toolbar, Tooltip, Typography,
} from '@mui/material';
import WidgetsRoundedIcon from '@mui/icons-material/WidgetsRounded';
import AccountTreeRoundedIcon from '@mui/icons-material/AccountTreeRounded';
import CheckCircleOutlineRoundedIcon from '@mui/icons-material/CheckCircleOutlineRounded';
import CodeRoundedIcon from '@mui/icons-material/CodeRounded';
import RestartAltRoundedIcon from '@mui/icons-material/RestartAltRounded';
import SaveRoundedIcon from '@mui/icons-material/SaveRounded';
import ArrowBackRoundedIcon from '@mui/icons-material/ArrowBackRounded';
import type { PipelineDefinition } from '../domain/pipeline';
import { JsonPreviewDialog } from '../editor/JsonPreviewDialog';
import { toBackendJson } from '../editor/serialization';
import type { usePipelineDraft } from './usePipelineDraft';

interface PipelineHeaderProps {
  definition: PipelineDefinition;
  draft: Pick<ReturnType<typeof usePipelineDraft>, 'dirty' | 'saveStatus' | 'reset' | 'save' | 'validate'>;
  busy: boolean;
  isMock: boolean;
  draftSourceId: string | null;
  onBrowse: () => void;
  onOpenPalette?: () => void;
  onCopied: () => void;
}

export function PipelineHeader({
  definition, draft, busy, isMock, draftSourceId, onBrowse, onOpenPalette, onCopied,
}: PipelineHeaderProps) {
  const { dirty, saveStatus, reset, save, validate } = draft;
  const [dialog, setDialog] = useState<'return' | 'reset' | 'json' | null>(null);
  const closeDialog = () => setDialog(null);
  const returnHref = draftSourceId ? `?pipelineId=${encodeURIComponent(draftSourceId)}` : '?';
  const hasDemoLogs = isMock && !draftSourceId;
  const json = useMemo(
    () => dialog === 'json' ? toBackendJson(definition) : '',
    [dialog, definition],
  );

  return (
    <>
      <AppBar
        position="static"
        color="transparent"
        elevation={0}
        sx={{
          borderBottom: '1px solid',
          borderColor: 'divider',
          bgcolor: 'rgba(8, 11, 20, 0.92)',
          backdropFilter: 'blur(16px)',
        }}
      >
        <Toolbar
          sx={{
            minHeight: '64px !important',
            gap: onOpenPalette ? 0.75 : 1.5,
            '@media (max-width: 639px)': {
              px: 1,
              '& .MuiButton-startIcon': { display: 'none' },
              '& .MuiButton-root': { minWidth: 0, px: 0.75, fontSize: 13 },
            },
            flexWrap: 'wrap',
            py: 1,
          }}
        >
          <Box
            sx={{
              display: 'grid',
              placeItems: 'center',
              width: 36,
              height: 36,
              borderRadius: 1.5,
              bgcolor: 'primary.main',
              boxShadow: '0 8px 24px rgba(139, 92, 246, 0.35)',
            }}
          >
            <AccountTreeRoundedIcon />
          </Box>
          <Box>
            <Typography variant="h6" sx={{ lineHeight: 1.1 }}>
              p-graph
            </Typography>
            <Typography variant="caption" color="text.secondary">
              {isMock ? 'Черновик' : 'Редактор графа'}
            </Typography>
          </Box>

          {onOpenPalette ? (
            <Tooltip title="Каталог кубиков">
              <IconButton
                size="small"
                aria-label="Каталог кубиков"
                onClick={onOpenPalette}
                disabled={busy}
                sx={{ mr: 'auto' }}
              >
                <WidgetsRoundedIcon />
              </IconButton>
            </Tooltip>
          ) : (
            <Box sx={{ flex: 1 }} />
          )}

          {isMock ? (
            <Button
              component="a"
              href={returnHref}
              startIcon={<ArrowBackRoundedIcon />}
              onClick={(event) => {
                if (dirty && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey) {
                  event.preventDefault();
                  setDialog('return');
                }
              }}
            >
              Вернуться к графу
            </Button>
          ) : (
            <Button
              disabled={busy}
              onClick={onBrowse}
            >
              Графы
            </Button>
          )}

          <Chip
            size="small"
            variant="outlined"
            color={dirty ? 'warning' : 'success'}
            icon={!dirty ? <CheckCircleOutlineRoundedIcon /> : undefined}
            label={
              saveStatus === 'saving'
                ? 'Сохранение…'
                : dirty
                  ? 'Есть изменения'
                  : saveStatus === 'saved'
                    ? 'Сохранено'
                    : 'Нет изменений'
            }
          />

          <Tooltip
            title={
              hasDemoLogs
                ? 'Вернуть исходный демонстрационный граф'
                : 'Восстановить последнюю опубликованную ревизию'
            }
          >
            <Button
              color="inherit"
              startIcon={<RestartAltRoundedIcon />}
              disabled={busy}
              onClick={() => setDialog('reset')}
            >
              Сбросить
            </Button>
          </Tooltip>
          <Button
            color="inherit"
            startIcon={<CodeRoundedIcon />}
            onClick={() => setDialog('json')}
          >
            JSON
          </Button>
          <Button
            variant="outlined"
            startIcon={<CheckCircleOutlineRoundedIcon />}
            disabled={busy}
            onClick={() => void validate()}
          >
            Проверить
          </Button>
          <Button
            variant="contained"
            startIcon={<SaveRoundedIcon />}
            disabled={!dirty || busy}
            onClick={() => void save()}
          >
            Сохранить
          </Button>
        </Toolbar>
      </AppBar>

      <Dialog open={dialog === 'return'} onClose={closeDialog}>
        <DialogTitle>Вернуться к графу?</DialogTitle>
        <DialogContent>В черновике есть несохранённые изменения.</DialogContent>
        <DialogActions>
          <Button onClick={closeDialog}>Остаться</Button>
          <Button component="a" href={returnHref} color="warning">
            Выйти без сохранения
          </Button>
        </DialogActions>
      </Dialog>

      <JsonPreviewDialog
        open={dialog === 'json'}
        json={json}
        onClose={closeDialog}
        onCopied={onCopied}
      />

      <Dialog open={dialog === 'reset'} onClose={closeDialog}>
        <DialogTitle>
          {isMock
            ? 'Сбросить локальный черновик?'
            : 'Сбросить черновик на сервере?'}
        </DialogTitle>
        <DialogContent>
          {hasDemoLogs
            ? 'Откроется исходный демонстрационный граф. Сохранённый черновик будет удалён.'
            : draftSourceId
              ? 'Локальные изменения будут удалены. Откроется последняя опубликованная ревизия или текущий граф, если публикаций ещё не было.'
              : 'Откроется последняя опубликованная ревизия. Текущие изменения черновика будут удалены.'}
        </DialogContent>
        <DialogActions>
          <Button onClick={closeDialog}>Отмена</Button>
          <Button
            color="error"
            disabled={busy}
            onClick={async () => {
              if (await reset()) closeDialog();
            }}
          >
            Сбросить
          </Button>
        </DialogActions>
      </Dialog>
    </>
  );
}
