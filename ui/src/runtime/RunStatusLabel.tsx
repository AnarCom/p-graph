import { Chip, type ChipProps, type SvgIconProps } from '@mui/material';
import FiberNewOutlinedIcon from '@mui/icons-material/FiberNewOutlined';
import ScheduleOutlinedIcon from '@mui/icons-material/ScheduleOutlined';
import EventOutlinedIcon from '@mui/icons-material/EventOutlined';
import PlayCircleOutlineRoundedIcon from '@mui/icons-material/PlayCircleOutlineRounded';
import PauseCircleOutlineRoundedIcon from '@mui/icons-material/PauseCircleOutlineRounded';
import CheckCircleOutlineRoundedIcon from '@mui/icons-material/CheckCircleOutlineRounded';
import CancelOutlinedIcon from '@mui/icons-material/CancelOutlined';
import ErrorOutlineRoundedIcon from '@mui/icons-material/ErrorOutlineRounded';
import SkipNextRoundedIcon from '@mui/icons-material/SkipNextRounded';
import BlockRoundedIcon from '@mui/icons-material/BlockRounded';
import { statusColor, statusLabel, type RunStatus } from './types';

const icons = {
  Created: FiberNewOutlinedIcon,
  Pending: ScheduleOutlinedIcon,
  Scheduled: EventOutlinedIcon,
  Running: PlayCircleOutlineRoundedIcon,
  Cancelling: PauseCircleOutlineRoundedIcon,
  Succeeded: CheckCircleOutlineRoundedIcon,
  Failed: CancelOutlinedIcon,
  Error: ErrorOutlineRoundedIcon,
  Omitted: SkipNextRoundedIcon,
  Cancelled: BlockRoundedIcon,
};

export function StatusIcon({ status, ...props }: SvgIconProps & { status: RunStatus }) {
  const Icon = icons[status];
  return <Icon fontSize="small" {...props} />;
}

export function StatusChip({
  status,
  ...props
}: Omit<ChipProps, 'color' | 'icon' | 'label'> & { status?: RunStatus }) {
  return (
    <Chip
      size="small"
      color={status ? statusColor[status] : 'default'}
      icon={status ? <StatusIcon status={status} /> : undefined}
      label={status ? statusLabel[status] : 'Статус неизвестен'}
      {...props}
    />
  );
}

const runDate = new Intl.DateTimeFormat('ru-RU', { day: '2-digit', month: '2-digit' });
const runTime = new Intl.DateTimeFormat('ru-RU', { hour: '2-digit', minute: '2-digit' });

export function formatRunDate(value: string) {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? '' : `${runDate.format(date)} ${runTime.format(date)}`;
}
