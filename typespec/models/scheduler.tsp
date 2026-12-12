namespace scheduler {
  union CallbackStatus {
    "Pending",
    "Running",
    "Succeeded",
    "Failed",
    "Error",
    "Cancelled",
    "Omitted",
    "Cancelling",
  }

  model CallbackStatusRequest {
    status: CallbackStatus;
  }

  model CallbackResponse {
    accepted: boolean;
  }

  model NodeLineRequest {
    line: int32;
  }

  model RunnerRegistration {
    runId: string;
    nodeId: string;
    address: string;
    port: int32;
  }
}
