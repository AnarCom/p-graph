namespace apiserver {

union RunOutputStatus {
  "Ready",
  "NotReady",
  "Error",
}

model RunOutput {
  port: string;
  status: RunOutputStatus;
}

model RunOutputs {
  outputs: RunOutput[];
}

}
