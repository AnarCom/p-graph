{{- define "pgraph.waitForMigrations" -}}
- name: wait-migrations
  image: {{ .Values.migrator.kubectlImage }}
  command: ["sh", "-c", "until kubectl get job pgraph-migrations-{{ .Release.Revision }} -n pgraph >/dev/null 2>&1; do sleep 2; done; kubectl wait --for=condition=complete job/pgraph-migrations-{{ .Release.Revision }} -n pgraph --timeout=300s"]
{{- end }}
