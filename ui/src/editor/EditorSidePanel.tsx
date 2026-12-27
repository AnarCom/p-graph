import type { ReactNode } from 'react';
import { PanelCloseButton } from './PanelCloseButton';
import { Box, Divider, Drawer, Stack, Typography, useMediaQuery } from '@mui/material';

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
        <Box sx={{ ml: 'auto' }}>
          <PanelCloseButton label="Закрыть правую панель" onClose={onClose} />
        </Box>
      </Stack>
      <Divider />
      <Box sx={{ overflowY: 'auto', p: 2 }}>{children}</Box>
    </Stack>
  );
  return narrow ? (
    <Drawer anchor="right" open onClose={onClose}>{content}</Drawer>
  ) : content;
}
