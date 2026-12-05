{{- define "pgraph.waitForKafka" -}}
- name: wait-kafka
  image: {{ .Values.migrator.kubectlImage }}
  command: ["sh", "-c", "until kubectl get pod kafka -n pgraph >/dev/null 2>&1; do sleep 2; done; kubectl wait --for=condition=Ready pod/kafka -n pgraph --timeout=300s"]
{{- end }}
