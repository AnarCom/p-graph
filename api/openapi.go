package api

import _ "embed"

//go:embed openapi-apiserver.yaml
var ApiserverSpec []byte

//go:embed openapi-scheduler.yaml
var SchedulerSpec []byte
