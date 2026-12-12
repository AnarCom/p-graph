package api

import _ "embed"

//go:embed openapi-apiserver.yaml
var ApiserverSpec []byte

//go:embed openapi-scheduler.yaml
var SchedulerSpec []byte

//go:embed openapi-nodeserver.yaml
var NodeserverSpec []byte

//go:embed asyncapi-apiserver.yaml
var ApiserverAsyncSpec []byte
