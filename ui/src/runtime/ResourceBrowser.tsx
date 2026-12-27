import { useEffect, useState } from 'react';
import {
  Alert,
  Box,
  Breadcrumbs,
  Button,
  CircularProgress,
  Dialog,
  DialogContent,
  DialogActions,
  DialogTitle,
  Link,
  List,
  ListItem,
  ListItemButton,
  ListItemText,
  Stack,
  TextField,
  Typography,
} from '@mui/material';
import ChevronRightRoundedIcon from '@mui/icons-material/ChevronRightRounded';
import { PanelCloseButton } from '../editor/PanelCloseButton';
import type { HttpPipelineRepository } from '../repository/HttpPipelineRepository';
import type { Artifact, Folder, PipelineSummary } from './types';

export function ResourceBrowser({
  repository,
  open,
  onClose,
  onArtifact,
  onPipeline,
  mode = 'files',
  title,
}: {
  repository: HttpPipelineRepository;
  open: boolean;
  onClose: () => void;
  onArtifact?: (artifact: Artifact) => void;
  onPipeline?: (pipeline: PipelineSummary) => void;
  mode?: 'files' | 'pipelines';
  title?: string;
}) {
  const [path, setPath] = useState<Folder[]>([]);
  const folderId = path.at(-1)?.folderId;
  const [folders, setFolders] = useState<Folder[]>([]);
  const [artifacts, setArtifacts] = useState<Artifact[]>([]);
  const [pipelines, setPipelines] = useState<PipelineSummary[]>([]);
  const [name, setName] = useState('');
  const [create, setCreate] = useState<'folder' | 'pipeline' | null>(null);
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [refresh, setRefresh] = useState(0);
  useEffect(() => {
    if (!open) return;
    let active = true;
    setLoading(true);
    setError('');
    setFolders([]);
    setArtifacts([]);
    setPipelines([]);
    Promise.all([
      repository.listFolders(folderId),
      mode === 'files'
        ? repository.listArtifacts(folderId)
        : repository.listPipelines(folderId),
    ])
      .then(([nextFolders, items]) => {
        if (!active) return;
        setFolders(nextFolders);
        if (mode === 'files') setArtifacts(items as Artifact[]);
        else setPipelines(items as PipelineSummary[]);
      })
      .catch((err: Error) => {
        if (active) setError(err.message);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [repository, open, folderId, mode, refresh]);
  const perform = async (action: () => Promise<unknown>) => {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      await action();
      setRefresh((n) => n + 1);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Операция не выполнена');
    } finally {
      setBusy(false);
    }
  };
  const openCreate = (kind: 'folder' | 'pipeline') => {
    setName('');
    setError('');
    setCreate(kind);
  };
  return (
    <>
      <Dialog
        open={open}
        onClose={busy ? undefined : onClose}
        fullWidth
        maxWidth="md"
      >
        {mode === 'files' && (
          <Box sx={{ position: 'absolute', top: 16, right: 16 }}>
            <PanelCloseButton label="Закрыть" onClose={onClose} disabled={busy} />
          </Box>
        )}
        <DialogTitle sx={{ overflowWrap: 'anywhere', pr: mode === 'files' ? 7 : 3 }}>
          {title ?? (mode === 'files' ? 'Файлы и папки' : 'Выбрать граф')}
        </DialogTitle>
        <DialogContent>
          <Stack spacing={2}>
            <Breadcrumbs
              aria-label="Путь папки"
              sx={{ '& li': { maxWidth: '100%' }, '& button': { overflowWrap: 'anywhere' } }}
            >
              <Link
                component="button"
                disabled={busy}
                onClick={() => setPath([])}
              >
                Корень
              </Link>
              {path.map((folder, i) => (
                <Link
                  component="button"
                  key={folder.folderId}
                  disabled={busy}
                  onClick={() => setPath(path.slice(0, i + 1))}
                >
                  {folder.name}
                </Link>
              ))}
            </Breadcrumbs>
            <Stack direction="row" spacing={1}>
              <Button disabled={busy} onClick={() => openCreate('folder')}>
                Создать папку
              </Button>
              {mode === 'pipelines' && (
                <Button disabled={busy} onClick={() => openCreate('pipeline')}>
                  Создать граф
                </Button>
              )}
              {mode === 'files' && (
                <Button component="label" variant="contained" disabled={busy}>
                  Загрузить файл
                  <input
                    type="file"
                    hidden
                    onChange={(e) => {
                      const file = e.target.files?.[0];
                      e.target.value = '';
                      if (file)
                        void perform(async () => {
                          await repository.uploadArtifact(file, folderId);
                        });
                    }}
                  />
                </Button>
              )}
            </Stack>
            {error && !create && (
              <Alert
                severity="error"
                action={
                  <Button onClick={() => setRefresh((n) => n + 1)}>
                    Повторить
                  </Button>
                }
              >
                {error}
              </Alert>
            )}
            {(loading || busy) && (
              <CircularProgress size={24} aria-label="Загрузка каталога" />
            )}
            {!loading && (
              <List
                sx={{
                  '& .MuiListItemText-root': { minWidth: 0, overflowWrap: 'anywhere' },
                  '& .MuiButton-root': { flexShrink: 0 },
                  '& .MuiListItem-root:not(.MuiListItem-disablePadding)': {
                    flexWrap: 'wrap',
                    gap: 1,
                    '& .MuiListItemText-root': { flexBasis: { xs: '100%', sm: 0 } },
                  },
                }}
              >
                {folders.map((folder) => (
                  <ListItem key={folder.folderId} disablePadding>
                    <ListItemButton
                      component="button"
                      type="button"
                      disabled={busy}
                      onClick={() => setPath([...path, folder])}
                      sx={{ width: '100%', textAlign: 'left', borderRadius: 1 }}
                    >
                      <ListItemText primary={`📁 ${folder.name}`} />
                      <ChevronRightRoundedIcon color="action" />
                    </ListItemButton>
                  </ListItem>
                ))}
                {mode === 'files'
                  ? artifacts.map((artifact) => (
                      <ListItem key={artifact.artifactId}>
                        <ListItemText
                          primary={artifact.filename}
                          secondary={`${artifact.size.toLocaleString()} байт · ${artifact.contentType}`}
                        />
                        <Button
                          disabled={busy}
                          onClick={() =>
                            void perform(() =>
                              repository.download(
                                `/artifacts/${encodeURIComponent(artifact.artifactId)}/content`,
                                artifact.filename,
                              ),
                            )
                          }
                        >
                          Скачать
                        </Button>
                        {onArtifact && (
                          <Button
                            disabled={busy}
                            onClick={() => onArtifact(artifact)}
                          >
                            Выбрать
                          </Button>
                        )}
                      </ListItem>
                    ))
                  : pipelines.map((pipeline) => (
                      <ListItem key={pipeline.pipelineId}>
                        <ListItemText
                          primary={pipeline.name}
                          secondary={pipeline.pipelineId}
                        />
                        <Button
                          disabled={busy}
                          onClick={() => onPipeline?.(pipeline)}
                        >
                          Открыть граф
                        </Button>
                      </ListItem>
                    ))}
              </List>
            )}
            {!loading &&
              !error &&
              !folders.length &&
              !(mode === 'files' ? artifacts : pipelines).length && (
                <Typography color="text.secondary">Папка пуста</Typography>
              )}
          </Stack>
        </DialogContent>
        {mode === 'pipelines' && (
          <DialogActions sx={{ px: 2 }}>
            <Button disabled={busy} onClick={onClose}>Закрыть</Button>
          </DialogActions>
        )}
      </Dialog>
      {open && create && (
        <Dialog
          open
          onClose={busy ? undefined : () => setCreate(null)}
          fullWidth
          maxWidth="xs"
        >
          <Box
            component="form"
            onSubmit={(event) => {
              event.preventDefault();
              if (!create || !name.trim()) return;
              void perform(async () => {
                if (create === 'folder') {
                  await repository.createFolder(name.trim(), folderId);
                } else {
                  const pipeline = await repository.createPipeline(name.trim(), folderId);
                  onPipeline?.(pipeline);
                }
                setCreate(null);
              });
            }}
          >
            <DialogTitle sx={{ overflowWrap: 'anywhere' }}>{create === 'folder' ? 'Новая папка' : 'Новый граф'}</DialogTitle>
            <DialogContent>
              <Stack spacing={2} sx={{ pt: 1 }}>
                <TextField
                  autoFocus
                  fullWidth
                  label={create === 'folder' ? 'Название папки' : 'Название графа'}
                  value={name}
                  disabled={busy}
                  onChange={(event) => setName(event.target.value)}
                />
                {error && <Alert severity="error">{error}</Alert>}
              </Stack>
            </DialogContent>
            <DialogActions>
              <Button disabled={busy} onClick={() => setCreate(null)}>Отмена</Button>
              <Button type="submit" variant="contained" disabled={busy || !name.trim()}>
                Создать
              </Button>
            </DialogActions>
          </Box>
        </Dialog>
      )}
    </>
  );
}
