package nodeserver

import (
	"context"

	gen "github.com/AnarCom/p-graph/internal/api/gen/nodeserver"
)

type Canceler interface {
	Cancel() bool
}

type Handler struct {
	runner Canceler
}

func NewHandler(runner Canceler) *Handler {
	return &Handler{runner: runner}
}

func (h *Handler) Cancel(_ context.Context, _ gen.CancelRequestObject) (gen.CancelResponseObject, error) {
	if !h.runner.Cancel() {
		return gen.Cancel409TextResponse("task already finished\n"), nil
	}

	return gen.Cancel202Response{}, nil
}
