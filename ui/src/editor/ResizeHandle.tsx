import { useEffect, useState } from 'react';
import { Box } from '@mui/material';

interface Props {
  label: string;
  orientation: 'horizontal' | 'vertical';
  min: number;
  max: number;
  value: number;
  onChange: (value: number) => void;
}

export function ResizeHandle({ label, orientation, min, max, value, onChange }: Props) {
  const columns = orientation === 'vertical';
  const [drag, setDrag] = useState<{
    pointerId: number;
    origin: number;
    value: number;
    scale: number;
  } | null>(null);

  useEffect(() => {
    if (!drag) return;
    const move = (event: PointerEvent) => {
      if (event.pointerId !== drag.pointerId) return;
      const delta = columns ? event.clientX - drag.origin : drag.origin - event.clientY;
      onChange(Math.min(max, Math.max(min, Math.round(drag.value + delta * drag.scale))));
    };
    const finish = (event: PointerEvent) => {
      if (event.pointerId === drag.pointerId) setDrag(null);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', finish);
    window.addEventListener('pointercancel', finish);
    return () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', finish);
      window.removeEventListener('pointercancel', finish);
    };
  }, [drag, columns, min, max, onChange]);

  return (
    <Box
      role="separator"
      aria-label={label}
      aria-orientation={orientation}
      aria-valuemin={min}
      aria-valuemax={max}
      aria-valuenow={value}
      aria-valuetext={columns ? `${value}%` : `${value} пикселей`}
      tabIndex={0}
      onPointerDown={(event) => {
        if (event.button !== 0 || drag) return;
        event.preventDefault();
        const handle = event.currentTarget;
        handle.setPointerCapture?.(event.pointerId);
        const width = (handle.parentElement?.clientWidth || window.innerWidth) - handle.offsetWidth;
        setDrag({
          pointerId: event.pointerId,
          origin: columns ? event.clientX : event.clientY,
          value,
          scale: columns ? 100 / Math.max(1, width) : 1,
        });
      }}
      onLostPointerCapture={() => setDrag(null)}
      onKeyDown={(event) => {
        const step = columns ? 2 : 24;
        let next: number;
        if (event.key === 'Home') next = min;
        else if (event.key === 'End') next = max;
        else if (event.key === (columns ? 'ArrowRight' : 'ArrowUp')) next = value + step;
        else if (event.key === (columns ? 'ArrowLeft' : 'ArrowDown')) next = value - step;
        else return;
        event.preventDefault();
        onChange(Math.min(max, Math.max(min, next)));
      }}
      sx={{
        ...(columns
          ? { width: 16, background: 'linear-gradient(currentColor, currentColor) center / 1px 100% no-repeat' }
          : { height: 12 }),
        flexShrink: 0,
        color: 'divider',
        cursor: columns ? 'col-resize' : 'row-resize',
        touchAction: 'none',
        userSelect: 'none',
        display: 'grid',
        placeItems: 'center',
        '&::after': {
          content: '""',
          width: columns ? 4 : 48,
          height: columns ? 40 : 4,
          borderRadius: '4px',
          bgcolor: 'rgba(148, 163, 184, 0.6)',
        },
        '&:hover::after, &:focus-visible::after, &:active::after': {
          bgcolor: 'primary.light',
        },
      }}
    />
  );
}
