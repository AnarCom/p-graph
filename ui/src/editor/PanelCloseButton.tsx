import { IconButton, Tooltip } from '@mui/material';
import CloseRoundedIcon from '@mui/icons-material/CloseRounded';

export function PanelCloseButton({ label, onClose }: { label: string; onClose: () => void }) {
  return (
    <Tooltip title={label}>
      <IconButton size="small" aria-label={label} onClick={onClose}>
        <CloseRoundedIcon fontSize="small" />
      </IconButton>
    </Tooltip>
  );
}
