import { IconButton, Tooltip } from '@mui/material';
import CloseRoundedIcon from '@mui/icons-material/CloseRounded';

interface PanelCloseButtonProps {
  label: string;
  onClose: () => void;
  disabled?: boolean;
}

export function PanelCloseButton({ label, onClose, disabled }: PanelCloseButtonProps) {
  return (
    <Tooltip title={disabled ? '' : label}>
      <IconButton size="small" aria-label={label} onClick={onClose} disabled={disabled}>
        <CloseRoundedIcon fontSize="small" />
      </IconButton>
    </Tooltip>
  );
}
