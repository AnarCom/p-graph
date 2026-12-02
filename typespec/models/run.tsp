namespace apiserver {
union RunStatus {
  "Pending",
  "Scheduled",
  "Running",
  "Succeeded",
  "Failed",
  "Error",
  "Cancelled",
}

model Run {
  runId: string;
  revision: int32;
  status: RunStatus;
}

model PipelineRun extends Run {
  createdAt: utcDateTime;
}

model RunPipelineRequest {
  revision: int32;
  inputs?: Record<string>;
}

}
