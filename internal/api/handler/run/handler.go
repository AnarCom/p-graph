package runHandler

import (
	"context"

	gen "github.com/AnarCom/p-graph/internal/api/gen/apiserver"
	"github.com/AnarCom/p-graph/internal/model"
)

type RunService interface {
	CreateRun(ctx context.Context, pipelineID string, revision int32, inputs map[string]string) (model.Run, error)
}

type RunHandler struct {
	runSvc RunService
}

func NewRunHandler(runs RunService) *RunHandler {
	return &RunHandler{runSvc: runs}
}

func (h *RunHandler) RunPipeline(ctx context.Context, req gen.RunPipelineRequestObject) (gen.RunPipelineResponseObject, error) {
	if req.Body == nil {
		return gen.RunPipeline400JSONResponse{Message: "missing request body"}, nil
	}

	inputs := map[string]string{}
	if req.Body.Inputs != nil {
		inputs = *req.Body.Inputs
	}

	run, err := h.runSvc.CreateRun(ctx, req.PipelineId, req.Body.Revision, inputs)
	if err != nil {
		return gen.RunPipeline400JSONResponse{Message: err.Error()}, nil
	}

	return gen.RunPipeline200JSONResponse(runToGen(run)), nil
}

func runToGen(run model.Run) gen.Run {
	return gen.Run{
		RunId:      run.RunID,
		PipelineId: run.PipelineID,
		Revision:   run.Revision,
		Status:     gen.RunStatus(run.Status),
	}
}
