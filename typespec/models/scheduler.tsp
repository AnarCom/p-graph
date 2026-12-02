namespace scheduler {
  union CallbackStatus {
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
