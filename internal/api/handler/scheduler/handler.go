package schedulerHandler

import (
	"context"
	"errors"
	"log/slog"

	"github.com/google/uuid"

	gen "github.com/AnarCom/p-graph/internal/api/gen/scheduler"
	"github.com/AnarCom/p-graph/internal/model"
	"github.com/AnarCom/p-graph/internal/service/statusupdate"
	"github.com/AnarCom/p-graph/internal/storage"
)

type LinePublisher interface {
	PublishNodeLine(ctx context.Context, runID, nodeID string, line int32) error
}

type SchedulerHandler struct {
	writer     *statusupdate.StatusUpdateService
	registry   RunnerRegistry
	registryTx RegistryTransactor
	lines      LinePublisher
}

func NewSchedulerHandler(writer *statusupdate.StatusUpdateService, registry RunnerRegistry, tx RegistryTransactor, lines LinePublisher) *SchedulerHandler {
	return &SchedulerHandler{writer: writer, registry: registry, registryTx: tx, lines: lines}
}

func (h *SchedulerHandler) UpdateRunStatus(ctx context.Context, request gen.UpdateRunStatusRequestObject) (gen.UpdateRunStatusResponseObject, error) {
	accepted := request.Body != nil && validStatus(string(request.Body.Status))
	if accepted {
		status := model.RunStatus(request.Body.Status)
		if err := h.writer.UpdateRunStatus(ctx, request.RunId, status); err != nil {
			logger := slog.With("run_id", request.RunId, "status", status)
			if errors.Is(err, storage.ErrStatusUpdateIgnored) {
				logger.InfoContext(ctx, "scheduler callback: ignored run status", "reason", err)
			} else {
				logger.ErrorContext(ctx, "scheduler callback: update run", "error", err)
			}
			accepted = false
		}
	}
	return gen.UpdateRunStatus200JSONResponse{Accepted: accepted}, nil
}

func (h *SchedulerHandler) UpdateNodeStatus(ctx context.Context, request gen.UpdateNodeStatusRequestObject) (gen.UpdateNodeStatusResponseObject, error) {
	accepted := request.Body != nil && validStatus(string(request.Body.Status))
	if accepted {
		status := model.RunStatus(request.Body.Status)
		if err := h.writer.UpdateNodeStatus(ctx, request.RunId, request.NodeId, status); err != nil {
			logger := slog.With("run_id", request.RunId, "node_id", request.NodeId, "status", status)
			if errors.Is(err, storage.ErrStatusUpdateIgnored) {
				logger.InfoContext(ctx, "scheduler callback: ignored node status", "reason", err)
			} else {
				logger.ErrorContext(ctx, "scheduler callback: update node", "error", err)
			}
			accepted = false
		}
	}
	return gen.UpdateNodeStatus200JSONResponse{Accepted: accepted}, nil
}

func (h *SchedulerHandler) UpdateNodeLine(ctx context.Context, request gen.UpdateNodeLineRequestObject) (gen.UpdateNodeLineResponseObject, error) {
	accepted := request.Body != nil && request.Body.Line > 0
	if accepted {
		if _, err := uuid.Parse(request.RunId); err != nil {
			accepted = false
		}
	}
	if accepted {
		if err := h.lines.PublishNodeLine(ctx, request.RunId, request.NodeId, request.Body.Line); err != nil {
			slog.WarnContext(ctx, "scheduler callback: publish node line",
				"run_id", request.RunId, "node_id", request.NodeId, "error", err)
			accepted = false
		}
	}
	return gen.UpdateNodeLine200JSONResponse{Accepted: accepted}, nil
}

func validStatus(status string) bool {
	switch model.RunStatus(status) {
	case model.RunStatusPending, model.RunStatusRunning, model.RunStatusSucceeded, model.RunStatusFailed, model.RunStatusError, model.RunStatusOmitted, model.RunStatusCancelled:
		return true
	default:
		return false
	}
}

func (h *SchedulerHandler) Health(_ context.Context, _ gen.HealthRequestObject) (gen.HealthResponseObject, error) {
	return gen.Health200JSONResponse{Status: "ok"}, nil
}

var _ gen.StrictServerInterface = (*SchedulerHandler)(nil)
