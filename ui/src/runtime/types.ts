export interface Folder {
  folderId: string;
  parentId: string | null;
  name: string;
  createdAt: string;
}

export interface Artifact {
  artifactId: string;
  folderId: string | null;
  filename: string;
  contentType: string;
  size: number;
  createdAt: string;
}

export interface PipelineSummary {
  pipelineId: string;
  folderId: string | null;
  name: string;
  createdAt: string;
}

export type RunStatus =
  | 'Created'
  | 'Pending'
  | 'Scheduled'
  | 'Running'
  | 'Cancelling'
  | 'Succeeded'
  | 'Failed'
  | 'Error'
  | 'Omitted'
  | 'Cancelled';
export interface Run {
  runId: string;
  revision: number;
  status: RunStatus;
  createdAt?: string;
}
export interface NodeStatus {
  nodeId: string;
  status: RunStatus;
  attempt: number;
  exitCode?: number;
}
export interface RunSnapshot {
  type: 'run_status';
  status: RunStatus;
  updatedAt: string;
  nodes: NodeStatus[];
}
export interface RunOutput {
  port: string;
  status: 'Ready' | 'NotReady' | 'Error';
}

export const terminalStatus = (status: RunStatus) =>
  ['Succeeded', 'Failed', 'Error', 'Omitted', 'Cancelled'].includes(status);

export type StatusColor = 'default' | 'error' | 'info' | 'success' | 'warning';

export const statusColor: Record<RunStatus, StatusColor> = {
  Created: 'default',
  Pending: 'warning',
  Scheduled: 'default',
  Running: 'info',
  Cancelling: 'warning',
  Succeeded: 'success',
  Failed: 'error',
  Error: 'error',
  Omitted: 'default',
  Cancelled: 'default',
};

export const statusLabel: Record<RunStatus, string> = {
  Created: 'Создано',
  Pending: 'В очереди',
  Scheduled: 'Запланировано',
  Running: 'Выполняется',
  Cancelling: 'Останавливается',
  Succeeded: 'Успешно',
  Failed: 'Ошибка',
  Error: 'Сбой',
  Omitted: 'Пропущен',
  Cancelled: 'Отменён',
};
