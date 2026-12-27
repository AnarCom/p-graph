import type { ReactNode } from 'react';
import CloseRoundedIcon from '@mui/icons-material/CloseRounded';
import { Box, Divider, IconButton, Stack, Typography } from '@mui/material';

interface EditorSidePanelProps {
  title: string;
  badge?: ReactNode;
  onClose: () => void;
  children: ReactNode;
}

export function EditorSidePanel({ title, badge, onClose, children }: EditorSidePanelProps) {
  return (
    <Stack
      component="aside"
      aria-label={title}
      sx={{
        width: 320,
        minWidth: 320,
        borderLeft: '1px solid',
        borderColor: 'divider',
        bgcolor: 'background.paper',
      }}
    >
      <Stack direction="row" sx={{ alignItems: 'center', minHeight: 56, pl: 2, pr: 1, gap: 1 }}>
        <Typography component="h2" variant="subtitle1" sx={{ fontWeight: 700 }}>
          {title}
        </Typography>
        {badge}
        <IconButton
          aria-label="Закрыть правую панель"
          size="small"
          onClick={onClose}
          sx={{ ml: 'auto' }}
        >
          <CloseRoundedIcon fontSize="small" />
        </IconButton>
      </Stack>
      <Divider />
      <Box sx={{ overflowY: 'auto', p: 2 }}>{children}</Box>
    </Stack>
  );
}
