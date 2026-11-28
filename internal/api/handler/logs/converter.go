package logsHandler

import (
	gen "github.com/AnarCom/p-graph/internal/api/gen/apiserver"
)

func nodeLogsNotFound(body any) gen.GetNodeLogs404JSONResponse {
	var resp gen.GetNodeLogs404JSONResponse
	switch v := body.(type) {
	case gen.RunNotFound:
		_ = resp.FromRunNotFound(v)
	case gen.NodeLogsNotFound:
		_ = resp.FromNodeLogsNotFound(v)
	}
	return resp
}
