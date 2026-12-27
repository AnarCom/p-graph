import { downloadBlob } from '../downloadBlob';
import {
  Button,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  TextField,
} from '@mui/material';
import ContentCopyRoundedIcon from '@mui/icons-material/ContentCopyRounded';
import DownloadRoundedIcon from '@mui/icons-material/DownloadRounded';

interface JsonPreviewDialogProps {
  open: boolean;
  json: string;
  onClose: () => void;
  onCopied: () => void;
}

export function JsonPreviewDialog({
  open,
  json,
  onClose,
  onCopied,
}: JsonPreviewDialogProps) {
  const copy = async () => {
    await navigator.clipboard.writeText(json);
    onCopied();
  };

  const download = () => {
    const blob = new Blob([json], { type: 'application/json' });
    downloadBlob(blob, 'pipeline-definition.json');
  };

  return (
    <Dialog open={open} onClose={onClose} fullWidth maxWidth="md">
      <DialogTitle>JSON графа редактора</DialogTitle>
      <DialogContent>
        <TextField
          value={json}
          multiline
          fullWidth
          minRows={18}
          maxRows={26}
          slotProps={{
            input: {
              readOnly: true,
              sx: {
                fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace',
                fontSize: 13,
              },
            },
          }}
          sx={{ mt: 1 }}
        />
      </DialogContent>
      <DialogActions disableSpacing sx={{ px: 2, gap: 1, flexWrap: 'wrap' }}>
        <Button startIcon={<ContentCopyRoundedIcon />} onClick={() => void copy()}>
          Копировать
        </Button>
        <Button startIcon={<DownloadRoundedIcon />} onClick={download}>
          Скачать
        </Button>
        <Button onClick={onClose} sx={{ ml: 'auto' }}>Закрыть</Button>
      </DialogActions>
    </Dialog>
  );
}
