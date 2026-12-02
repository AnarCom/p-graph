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
  pipelineId: string;
  revision: int32;
  status: RunStatus;
}

model RunPipelineRequest {
  revision: int32;
  inputs?: Record<string>;
}

}
