package schedulerHandler

import (
	"context"
	gen "github.com/AnarCom/p-graph/internal/api/gen/scheduler"
	"github.com/google/uuid"
)

type RunnerRegistry interface {
	RegisterRunner(context.Context, uuid.UUID, string, string, int) (bool, error)
	ClearRunner(context.Context, uuid.UUID, string) error
}
type RegistryTransactor interface {
	Do(context.Context, func(context.Context) error) error
}

func (h *SchedulerHandler) RegisterRunner(ctx context.Context, req gen.RegisterRunnerRequestObject) (gen.RegisterRunnerResponseObject, error) {
	if req.Body == nil || h.registry == nil || req.Body.Port < 1 || req.Body.Port > 65535 {
		return gen.RegisterRunner200JSONResponse{Accepted: false}, nil
	}
	id, err := uuid.Parse(req.Body.RunId)
	if err != nil {
		return gen.RegisterRunner200JSONResponse{Accepted: false}, nil
	}
	accepted := false
	err = h.registryTx.Do(ctx, func(ctx context.Context) error {
		var e error
		accepted, e = h.registry.(RunnerRegistry).RegisterRunner(ctx, id, req.Body.NodeId, req.Body.Address, int(req.Body.Port))
		return e
	})
	return gen.RegisterRunner200JSONResponse{Accepted: err == nil && accepted}, err
}

func (h *SchedulerHandler) UnregisterRunner(ctx context.Context, req gen.UnregisterRunnerRequestObject) (gen.UnregisterRunnerResponseObject, error) {
	if req.Body == nil || h.registry == nil {
		return gen.UnregisterRunner200JSONResponse{Accepted: false}, nil
	}
	id, err := uuid.Parse(req.Body.RunId)
	if err != nil {
		return gen.UnregisterRunner200JSONResponse{Accepted: false}, nil
	}
	err = h.registryTx.Do(ctx, func(ctx context.Context) error {
		return h.registry.(RunnerRegistry).ClearRunner(ctx, id, req.Body.NodeId)
	})
	return gen.UnregisterRunner200JSONResponse{Accepted: err == nil}, err
}
