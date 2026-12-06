package schedulerHandler

import (
	"context"
	"log/slog"

	gen "github.com/AnarCom/p-graph/internal/api/gen/scheduler"
	"github.com/AnarCom/p-graph/internal/model"
	"github.com/AnarCom/p-graph/internal/service/statusupdate"
)

type SchedulerHandler struct {
	writer *statusupdate.StatusUpdateService
}

func NewSchedulerHandler(writer *statusupdate.StatusUpdateService) *SchedulerHandler {
	return &SchedulerHandler{writer: writer}
}

func (h *SchedulerHandler) UpdateRunStatus(ctx context.Context, request gen.UpdateRunStatusRequestObject) (gen.UpdateRunStatusResponseObject, error) {
	accepted := request.Body != nil && validStatus(string(request.Body.Status))
	if accepted {
		if err := h.writer.UpdateRunStatus(ctx, request.RunId, model.RunStatus(request.Body.Status)); err != nil {
			slog.Error("scheduler callback: update run", "run_id", request.RunId, "error", err)
			accepted = false
		}
	}
	return gen.UpdateRunStatus200JSONResponse{Accepted: accepted}, nil
}

func (h *SchedulerHandler) UpdateNodeStatus(ctx context.Context, request gen.UpdateNodeStatusRequestObject) (gen.UpdateNodeStatusResponseObject, error) {
	accepted := request.Body != nil && validStatus(string(request.Body.Status))
	if accepted {
		if err := h.writer.UpdateNodeStatus(ctx, request.RunId, request.NodeId, model.RunStatus(request.Body.Status)); err != nil {
			slog.Error("scheduler callback: update node", "run_id", request.RunId, "node_id", request.NodeId, "error", err)
			accepted = false
		}
	}
	return gen.UpdateNodeStatus200JSONResponse{Accepted: accepted}, nil
}

func validStatus(status string) bool {
	switch model.RunStatus(status) {
	case model.RunStatusPending, model.RunStatusRunning, model.RunStatusSucceeded, model.RunStatusFailed, model.RunStatusError:
		return true
	default:
		return false
	}
}

func (h *SchedulerHandler) Health(_ context.Context, _ gen.HealthRequestObject) (gen.HealthResponseObject, error) {
	return gen.Health200JSONResponse{Status: "ok"}, nil
}

var _ gen.StrictServerInterface = (*SchedulerHandler)(nil)
