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
  | 'Pending'
  | 'Scheduled'
  | 'Running'
  | 'Succeeded'
  | 'Failed'
  | 'Error'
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
  ['Succeeded', 'Failed', 'Error', 'Cancelled'].includes(status);

export const statusLabel: Record<RunStatus, string> = {
  Pending: 'В очереди',
  Scheduled: 'Запланирован',
  Running: 'Выполняется',
  Succeeded: 'Успешно',
  Failed: 'Ошибка',
  Error: 'Сбой',
  Cancelled: 'Отменён',
};
