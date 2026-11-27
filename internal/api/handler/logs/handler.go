package logsHandler

import (
	"context"
	"errors"

	gen "github.com/AnarCom/p-graph/internal/api/gen/apiserver"
	logsSvc "github.com/AnarCom/p-graph/internal/service/logs"
)

type LogService interface {
	GetNodeLogs(ctx context.Context, runID, nodeID string) (string, error)
}

type LogHandler struct {
	logSvc LogService
}

func NewLogHandler(logs LogService) *LogHandler {
	return &LogHandler{logSvc: logs}
}

func (h *LogHandler) GetNodeLogs(ctx context.Context, req gen.GetNodeLogsRequestObject) (gen.GetNodeLogsResponseObject, error) {
	content, err := h.logSvc.GetNodeLogs(ctx, req.RunId, req.NodeId)
	switch {
	case errors.Is(err, logsSvc.ErrRunNotFound):
		return nodeLogsNotFound(gen.RunNotFound{Message: err.Error()}), nil
	case errors.Is(err, logsSvc.ErrNodeLogsNotFound):
		return nodeLogsNotFound(gen.NodeLogsNotFound{Message: err.Error()}), nil
	case err != nil:
		return nil, err
	}

	return gen.GetNodeLogs200TextResponse(content), nil
}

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
