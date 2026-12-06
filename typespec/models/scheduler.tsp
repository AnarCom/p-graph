namespace scheduler {
  union CallbackStatus {
    "Pending",
    "Running",
    "Succeeded",
    "Failed",
    "Error",
  }

  model CallbackStatusRequest {
    status: CallbackStatus;
  }

  model CallbackResponse {
    accepted: boolean;
  }
}
