import { ControlButton, Controls, useReactFlow, useStore } from '@xyflow/react';
import { Tooltip } from '@mui/material';
import AddIcon from '@mui/icons-material/Add';
import RemoveIcon from '@mui/icons-material/Remove';
import FullscreenIcon from '@mui/icons-material/Fullscreen';
import LockIcon from '@mui/icons-material/Lock';
import LockOpenIcon from '@mui/icons-material/LockOpen';

interface Props {
  interactive: boolean;
  onToggle: () => void;
}

export function GraphControls({ interactive, onToggle }: Props) {
  const { zoomIn, zoomOut, fitView } = useReactFlow();
  const atMaxZoom = useStore((state) => state.transform[2] >= state.maxZoom);
  const atMinZoom = useStore((state) => state.transform[2] <= state.minZoom);
  const lockLabel = interactive ? 'Заблокировать кубики' : 'Разблокировать кубики';

  return (
    <Controls
      position="bottom-left"
      aria-label="Управление графом"
      showZoom={false}
      showFitView={false}
      showInteractive={false}
    >
      <Tooltip title="Приблизить" placement="right">
        <span>
          <ControlButton aria-label="Приблизить" disabled={atMaxZoom} onClick={() => zoomIn()}>
            <AddIcon />
          </ControlButton>
        </span>
      </Tooltip>
      <Tooltip title="Отдалить" placement="right">
        <span>
          <ControlButton aria-label="Отдалить" disabled={atMinZoom} onClick={() => zoomOut()}>
            <RemoveIcon />
          </ControlButton>
        </span>
      </Tooltip>
      <Tooltip title="Показать весь граф" placement="right">
        <ControlButton onClick={() => fitView()}>
          <FullscreenIcon />
        </ControlButton>
      </Tooltip>
      <Tooltip title={lockLabel} placement="right">
        <ControlButton onClick={onToggle}>
          {interactive ? <LockOpenIcon /> : <LockIcon />}
        </ControlButton>
      </Tooltip>
    </Controls>
  );
}
