package schedulerHandler

import (
	"context"
	"errors"
	"log/slog"
	"net"

	gen "github.com/AnarCom/p-graph/internal/api/gen/scheduler"
	"github.com/AnarCom/p-graph/internal/storage"
	"github.com/google/uuid"
)

type RunnerRegistry interface {
	RegisterRunner(context.Context, uuid.UUID, string, string, int) (cancelRequested bool, err error)
	ClearRunner(context.Context, uuid.UUID, string) error
}
type RegistryTransactor interface {
	Do(context.Context, func(context.Context) error) error
}

func (h *SchedulerHandler) RegisterRunner(ctx context.Context, req gen.RegisterRunnerRequestObject) (gen.RegisterRunnerResponseObject, error) {
	if req.Body == nil || req.Body.NodeId == "" || net.ParseIP(req.Body.Address) == nil || req.Body.Port < 1 || req.Body.Port > 65535 {
		return gen.RegisterRunner400Response{}, nil
	}
	id, err := uuid.Parse(req.Body.RunId)
	if err != nil {
		return gen.RegisterRunner400Response{}, nil
	}

	if h.registry == nil {
		return gen.RegisterRunner500Response{}, nil
	}

	var cancelRequested bool
	err = h.registryTx.Do(ctx, func(ctx context.Context) error {
		var e error
		cancelRequested, e = h.registry.RegisterRunner(ctx, id, req.Body.NodeId, req.Body.Address, int(req.Body.Port))
		return e
	})
	if errors.Is(err, storage.ErrStatusUpdateIgnored) {
		return gen.RegisterRunner409Response{}, nil
	}
	if err != nil {
		slog.ErrorContext(ctx, "register runner", "run_id", id, "node_id", req.Body.NodeId, "error", err)
		return gen.RegisterRunner500Response{}, nil
	}
	if cancelRequested {
		return gen.RegisterRunner202Response{}, nil
	}

	return gen.RegisterRunner204Response{}, nil
}

func (h *SchedulerHandler) UnregisterRunner(ctx context.Context, req gen.UnregisterRunnerRequestObject) (gen.UnregisterRunnerResponseObject, error) {
	if req.Body == nil || req.Body.NodeId == "" {
		return gen.UnregisterRunner400Response{}, nil
	}
	id, err := uuid.Parse(req.Body.RunId)
	if err != nil {
		return gen.UnregisterRunner400Response{}, nil
	}
	if h.registry == nil {
		return gen.UnregisterRunner500Response{}, nil
	}
	err = h.registryTx.Do(ctx, func(ctx context.Context) error {
		return h.registry.ClearRunner(ctx, id, req.Body.NodeId)
	})
	if err != nil {
		slog.ErrorContext(ctx, "unregister runner", "run_id", id, "node_id", req.Body.NodeId, "error", err)
		return gen.UnregisterRunner500Response{}, nil
	}

	return gen.UnregisterRunner204Response{}, nil
}
