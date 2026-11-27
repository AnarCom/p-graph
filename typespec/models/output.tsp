namespace apiserver {

model RunOutput {
  port: string;
  status: string;
}

model RunOutputs {
  status: string;
  outputs: RunOutput[];
}

}
