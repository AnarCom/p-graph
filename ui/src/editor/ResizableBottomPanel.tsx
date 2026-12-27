import { useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { Box, IconButton, Tooltip } from '@mui/material';
import CloseRoundedIcon from '@mui/icons-material/CloseRounded';
import OpenInFullRoundedIcon from '@mui/icons-material/OpenInFullRounded';
import CloseFullscreenRoundedIcon from '@mui/icons-material/CloseFullscreenRounded';
import { ResizeHandle } from './ResizeHandle';
import { usePanelPreference } from './usePanelPreference';

const canvasMinHeight = 120;

export function PanelCloseButton({ label, onClose }: { label: string; onClose: () => void }) {
  return (
    <Tooltip title={label}>
      <IconButton size="small" aria-label={label} onClick={onClose}>
        <CloseRoundedIcon fontSize="small" />
      </IconButton>
    </Tooltip>
  );
}

export function PanelExpandButton({ panel, maximized, onToggle }: {
  panel: 'кубика' | 'логов';
  maximized: boolean;
  onToggle: () => void;
}) {
  const label = maximized ? `Восстановить размер панели ${panel}` : `Развернуть панель ${panel}`;
  return (
    <Tooltip title={label}>
      <IconButton size="small" aria-label={label} onClick={onToggle}>
        {maximized ? (
          <CloseFullscreenRoundedIcon fontSize="small" />
        ) : (
          <OpenInFullRoundedIcon fontSize="small" />
        )}
      </IconButton>
    </Tooltip>
  );
}

interface Props {
  label: string;
  resizeLabel: string;
  storageKey: string;
  defaultHeight: number;
  minHeight?: number;
  maximized?: boolean;
  children: ReactNode;
}

export function ResizableBottomPanel({
  label,
  resizeLabel,
  storageKey,
  defaultHeight,
  minHeight = 180,
  maximized = false,
  children,
}: Props) {
  const panel = useRef<HTMLElement>(null);
  const [preferredHeight, resize] = usePanelPreference(storageKey);
  const [available, setAvailable] = useState(window.innerHeight);

  useLayoutEffect(() => {
    const parent = panel.current?.parentElement;
    if (!parent) return;
    const measure = () => setAvailable(parent.clientHeight || window.innerHeight);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(parent);
    window.addEventListener('resize', measure);
    return () => {
      observer.disconnect();
      window.removeEventListener('resize', measure);
    };
  }, []);

  const max = Math.max(0, available - canvasMinHeight);
  const min = Math.min(minHeight, max);
  const height = Math.min(max, Math.max(min, Number(preferredHeight) || defaultHeight));

  return (
    <Box
      component="section"
      ref={panel}
      aria-label={label}
      sx={{
        ...(maximized
          ? { position: 'absolute', inset: 0, zIndex: 20 }
          : { height: `${height}px`, flexShrink: 0 }),
        minHeight: 0,
        display: 'flex',
        flexDirection: 'column',
        bgcolor: '#0b1020',
        borderTop: '1px solid',
        borderColor: 'divider',
        overflow: 'hidden',
      }}
    >
      {!maximized && (
        <ResizeHandle
          label={resizeLabel}
          orientation="horizontal"
          min={min}
          max={max}
          value={height}
          onChange={resize}
        />
      )}
      {children}
    </Box>
  );
}
