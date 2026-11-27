package outputsHandler

import (
	"context"
	"errors"
	"io"

	gen "github.com/AnarCom/p-graph/internal/api/gen/apiserver"
	outputsSvc "github.com/AnarCom/p-graph/internal/service/outputs"
)

type OutputService interface {
	GetRunOutputs(ctx context.Context, runID string) (outputsSvc.RunOutputs, error)
	DownloadRunOutput(ctx context.Context, runID, port string) (io.ReadCloser, error)
}

type OutputHandler struct {
	outSvc OutputService
}

func NewOutputHandler(outputs OutputService) *OutputHandler {
	return &OutputHandler{outSvc: outputs}
}

func (h *OutputHandler) GetRunOutputs(ctx context.Context, req gen.GetRunOutputsRequestObject) (gen.GetRunOutputsResponseObject, error) {
	outputs, err := h.outSvc.GetRunOutputs(ctx, req.RunId)
	switch {
	case errors.Is(err, outputsSvc.ErrRunNotFound):
		return gen.GetRunOutputs404JSONResponse(gen.RunNotFound{Message: err.Error()}), nil
	case err != nil:
		return nil, err
	}

	resp := gen.GetRunOutputs200JSONResponse{
		Status:  outputs.Status,
		Outputs: make([]gen.RunOutput, 0, len(outputs.Outputs)),
	}
	for _, out := range outputs.Outputs {
		resp.Outputs = append(resp.Outputs, gen.RunOutput{Port: out.Port, Status: out.Status})
	}
	return resp, nil
}

func (h *OutputHandler) DownloadRunOutput(ctx context.Context, req gen.DownloadRunOutputRequestObject) (gen.DownloadRunOutputResponseObject, error) {
	body, err := h.outSvc.DownloadRunOutput(ctx, req.RunId, req.Port)
	switch {
	case errors.Is(err, outputsSvc.ErrRunNotFound):
		return downloadRunOutputNotFound(gen.RunNotFound{Message: err.Error()}), nil
	case errors.Is(err, outputsSvc.ErrOutputNotFound):
		return downloadRunOutputNotFound(gen.OutputNotFound{Message: err.Error()}), nil
	case err != nil:
		return nil, err
	}

	return gen.DownloadRunOutput200ApplicationoctetStreamResponse{Body: body}, nil
}

func downloadRunOutputNotFound(body any) gen.DownloadRunOutput404JSONResponse {
	var resp gen.DownloadRunOutput404JSONResponse
	switch v := body.(type) {
	case gen.RunNotFound:
		_ = resp.FromRunNotFound(v)
	case gen.OutputNotFound:
		_ = resp.FromOutputNotFound(v)
	}
	return resp
}
