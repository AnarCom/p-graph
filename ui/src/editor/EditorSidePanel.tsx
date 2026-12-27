import type { ReactNode } from 'react';
import CloseRoundedIcon from '@mui/icons-material/CloseRounded';
import { Box, Divider, Drawer, IconButton, Stack, Typography, useMediaQuery } from '@mui/material';

interface EditorSidePanelProps {
  title: string;
  badge?: ReactNode;
  onClose: () => void;
  children: ReactNode;
}

export function EditorSidePanel({ title, badge, onClose, children }: EditorSidePanelProps) {
  const narrow = useMediaQuery('(max-width: 639px)');
  const content = (
    <Stack
      component="aside"
      aria-label={title}
      sx={{
        width: narrow ? 'min(320px, 100vw)' : 'clamp(280px, calc(25vw + 24px), 320px)',
        flexShrink: 0,
        height: '100%',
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
  return narrow ? (
    <Drawer anchor="right" open onClose={onClose}>{content}</Drawer>
  ) : content;
}
