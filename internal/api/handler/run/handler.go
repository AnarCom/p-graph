package runHandler

import (
	"context"
	"github.com/google/uuid"

	gen "github.com/AnarCom/p-graph/internal/api/gen/apiserver"
	"github.com/AnarCom/p-graph/internal/model"
)

type RunService interface {
	CreateRun(ctx context.Context, pipelineID string, revision int32, inputs map[string]string) (model.Run, error)
}

type RunLister interface {
	ListByPipeline(ctx context.Context, pipelineID uuid.UUID) ([]model.RunListItem, error)
}

type Transactor interface {
	Do(ctx context.Context, fn func(ctx context.Context) error) error
}

type RunHandler struct {
	runSvc RunService
	runs   RunLister
	tx     Transactor
}

func NewRunHandler(service RunService, runs RunLister, tx Transactor) *RunHandler {
	return &RunHandler{runSvc: service, runs: runs, tx: tx}
}

func (h *RunHandler) ListPipelineRuns(ctx context.Context, req gen.ListPipelineRunsRequestObject) (gen.ListPipelineRunsResponseObject, error) {
	pipelineID, err := uuid.Parse(req.PipelineId)
	if err != nil {
		return gen.ListPipelineRuns200JSONResponse{}, nil
	}
	var runs []model.RunListItem
	err = h.tx.Do(ctx, func(ctx context.Context) error {
		var listErr error
		runs, listErr = h.runs.ListByPipeline(ctx, pipelineID)
		return listErr
	})
	if err != nil {
		return nil, err
	}
	response := make(gen.ListPipelineRuns200JSONResponse, 0, len(runs))
	for _, run := range runs {
		response = append(response, gen.PipelineRun{RunId: run.RunID, Revision: run.Revision, Status: gen.RunStatus(run.Status), CreatedAt: run.CreatedAt})
	}
	return response, nil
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
