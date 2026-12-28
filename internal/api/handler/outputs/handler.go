package outputsHandler

import (
	"context"
	"errors"
	"io"
	"net/http"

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

	return runOutputsToGen(outputs), nil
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

	return streamedOutputResponse{body: body}, nil
}

// The generated response accepts io.Reader, so keep ownership of the closer
// here, including when a client disconnects before consuming the whole object.
type streamedOutputResponse struct {
	body io.ReadCloser
}

func (r streamedOutputResponse) VisitDownloadRunOutputResponse(w http.ResponseWriter) error {
	defer r.body.Close()
	w.Header().Set("Content-Type", "application/octet-stream")
	w.WriteHeader(http.StatusOK)
	_, err := io.Copy(w, r.body)
	if err != nil {
		// Headers are already committed. Returning an error to the generated
		// handler would append an HTTP error to the file and finalize a truncated
		// chunked response. Abort the transfer so clients observe a read failure.
		panic(http.ErrAbortHandler)
	}
	return nil
}
