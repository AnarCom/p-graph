package runHandler

import (
	"context"

	gen "github.com/AnarCom/p-graph/internal/api/gen/apiserver"
	"github.com/AnarCom/p-graph/internal/model"
	"github.com/google/uuid"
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

type RunCancellationRequester interface {
	RequestCancellation(context.Context, uuid.UUID) (bool, error)
}
type NodeCancellationRequester interface {
	RequestCancellation(context.Context, uuid.UUID, string) (bool, error)
}
type RunOperationsCancellationRequester interface {
	RequestAllCancellation(context.Context, uuid.UUID) error
}
type RunHandler struct {
	runSvc           RunService
	runs             RunLister
	tx               Transactor
	runCancel        RunCancellationRequester
	nodeCancel       NodeCancellationRequester
	operationsCancel RunOperationsCancellationRequester
}

func NewRunHandler(service RunService, runs RunLister, tx Transactor, dependencies ...any) *RunHandler {
	h := &RunHandler{runSvc: service, runs: runs, tx: tx}
	for _, dependency := range dependencies {
		if v, ok := dependency.(RunCancellationRequester); ok {
			h.runCancel = v
		}
		if v, ok := dependency.(NodeCancellationRequester); ok {
			h.nodeCancel = v
		}
		if v, ok := dependency.(RunOperationsCancellationRequester); ok {
			h.operationsCancel = v
		}
	}
	return h
}

func (h *RunHandler) CancelRun(ctx context.Context, req gen.CancelRunRequestObject) (gen.CancelRunResponseObject, error) {
	id, err := uuid.Parse(req.RunId)
	if err != nil {
		return gen.CancelRun200JSONResponse{Accepted: false}, nil
	}
	if h.runCancel == nil {
		return gen.CancelRun200JSONResponse{Accepted: false}, nil
	}
	var accepted bool
	err = h.tx.Do(ctx, func(ctx context.Context) error {
		var e error
		accepted, e = h.runCancel.RequestCancellation(ctx, id)
		if e == nil && accepted && h.operationsCancel != nil {
			e = h.operationsCancel.RequestAllCancellation(ctx, id)
		}
		return e
	})
	return gen.CancelRun200JSONResponse{Accepted: accepted}, err
}

func (h *RunHandler) CancelNode(ctx context.Context, req gen.CancelNodeRequestObject) (gen.CancelNodeResponseObject, error) {
	id, err := uuid.Parse(req.RunId)
	if err != nil {
		return gen.CancelNode200JSONResponse{Accepted: false}, nil
	}
	if h.nodeCancel == nil {
		return gen.CancelNode200JSONResponse{Accepted: false}, nil
	}
	var accepted bool
	err = h.tx.Do(ctx, func(ctx context.Context) error {
		var e error
		accepted, e = h.nodeCancel.RequestCancellation(ctx, id, req.NodeId)
		return e
	})
	return gen.CancelNode200JSONResponse{Accepted: accepted}, err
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
