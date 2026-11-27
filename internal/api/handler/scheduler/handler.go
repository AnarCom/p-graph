package schedulerHandler

import (
	"context"

	gen "github.com/AnarCom/p-graph/internal/api/gen/scheduler"
)

type SchedulerHandler struct{}

func NewSchedulerHandler() *SchedulerHandler {
	return &SchedulerHandler{}
}

func (h *SchedulerHandler) Health(_ context.Context, _ gen.HealthRequestObject) (gen.HealthResponseObject, error) {
	return gen.Health200JSONResponse{Status: "ok"}, nil
}

var _ gen.StrictServerInterface = (*SchedulerHandler)(nil)
