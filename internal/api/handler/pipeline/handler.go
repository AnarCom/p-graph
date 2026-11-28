package pipelineHandler

import (
	"context"
	"errors"
	"mime/multipart"
	"strings"

	gen "github.com/AnarCom/p-graph/internal/api/gen/apiserver"
	"github.com/AnarCom/p-graph/internal/model"
	pipelineSvc "github.com/AnarCom/p-graph/internal/service/pipeline"
)

const maxMultipartMemory = 32 << 20

type PipelineService interface {
	GetNodeCatalog(ctx context.Context, version *string) (model.NodeCatalog, error)
	GetDraft(ctx context.Context, pipelineID string) (model.PipelineDraft, error)
	SaveDraft(ctx context.Context, pipelineID string, draft model.PipelineDraft) error
	ResetDraft(ctx context.Context, pipelineID string) (model.PipelineDraft, error)
	PublishDraft(ctx context.Context, pipelineID string) (int32, error)
	ValidateDraft(ctx context.Context, pipelineID string) (model.ValidationResult, error)
	ListRevisions(ctx context.Context, pipelineID string) ([]int32, error)
	GetLatestRevision(ctx context.Context, pipelineID string) (model.PipelineDraft, error)
	GetRevision(ctx context.Context, pipelineID string, revision int32) (model.PipelineDraft, error)
	DeleteRevision(ctx context.Context, pipelineID string, revision int32) error
	GetRevisionInputs(ctx context.Context, pipelineID string, revision int32) (map[string]string, error)
	UploadNodeCode(ctx context.Context, pipelineID string, nodeID string, fh *multipart.FileHeader) error
	GetNodeCode(ctx context.Context, pipelineID string, nodeID string) (model.NodeCode, string, error)
}

type PipelineHandler struct {
	pipelineSvc PipelineService
}

func NewPipelineHandler(pipelines PipelineService) *PipelineHandler {
	return &PipelineHandler{pipelineSvc: pipelines}
}

func (h *PipelineHandler) Health(_ context.Context, _ gen.HealthRequestObject) (gen.HealthResponseObject, error) {
	return gen.Health200JSONResponse{Status: "ok"}, nil
}

func (h *PipelineHandler) GetNodeCatalog(ctx context.Context, req gen.GetNodeCatalogRequestObject) (gen.GetNodeCatalogResponseObject, error) {
	catalog, err := h.pipelineSvc.GetNodeCatalog(ctx, req.Params.Version)
	switch {
	case errors.Is(err, pipelineSvc.ErrNodeCatalogNotFound):
		return gen.GetNodeCatalog404JSONResponse{Message: err.Error()}, nil
	case err != nil:
		return nil, err
	}

	out, err := nodeCatalogToGen(catalog)
	if err != nil {
		return nil, err
	}
	return gen.GetNodeCatalog200JSONResponse(out), nil
}

func (h *PipelineHandler) GetDraft(ctx context.Context, req gen.GetDraftRequestObject) (gen.GetDraftResponseObject, error) {
	draft, err := h.pipelineSvc.GetDraft(ctx, req.PipelineId)
	switch {
	case errors.Is(err, pipelineSvc.ErrPipelineNotFound):
		return gen.GetDraft404JSONResponse{Message: err.Error()}, nil
	case err != nil:
		return nil, err
	}

	out, err := pipelineDraftToGen(draft)
	if err != nil {
		return nil, err
	}
	return gen.GetDraft200JSONResponse(out), nil
}

func (h *PipelineHandler) SaveDraft(ctx context.Context, req gen.SaveDraftRequestObject) (gen.SaveDraftResponseObject, error) {
	if req.Body == nil {
		return nil, errors.New("missing request body")
	}

	draft, err := pipelineDraftFromGen(*req.Body)
	if err != nil {
		return nil, err
	}

	err = h.pipelineSvc.SaveDraft(ctx, req.PipelineId, draft)
	switch {
	case errors.Is(err, pipelineSvc.ErrPipelineNotFound):
		return gen.SaveDraft404JSONResponse{Message: err.Error()}, nil
	case errors.Is(err, pipelineSvc.ErrDraftConflict):
		return gen.SaveDraft409JSONResponse{Message: err.Error()}, nil
	case err != nil:
		return nil, err
	}

	return gen.SaveDraft204Response{}, nil
}

func (h *PipelineHandler) ResetDraft(ctx context.Context, req gen.ResetDraftRequestObject) (gen.ResetDraftResponseObject, error) {
	draft, err := h.pipelineSvc.ResetDraft(ctx, req.PipelineId)
	switch {
	case errors.Is(err, pipelineSvc.ErrPipelineNotFound):
		return gen.ResetDraft404JSONResponse{Message: err.Error()}, nil
	case err != nil:
		return nil, err
	}

	out, err := pipelineDraftToGen(draft)
	if err != nil {
		return nil, err
	}
	return gen.ResetDraft200JSONResponse(out), nil
}

func (h *PipelineHandler) PublishDraft(ctx context.Context, req gen.PublishDraftRequestObject) (gen.PublishDraftResponseObject, error) {
	revision, err := h.pipelineSvc.PublishDraft(ctx, req.PipelineId)
	switch {
	case errors.Is(err, pipelineSvc.ErrPipelineNotFound):
		return publishDraftNotFound(gen.PipelineNotFound{Message: err.Error()}), nil
	case errors.Is(err, pipelineSvc.ErrDraftNotFound):
		return publishDraftNotFound(gen.DraftNotFound{Message: err.Error()}), nil
	case err != nil:
		return nil, err
	}

	return gen.PublishDraft200JSONResponse(gen.PublishedPipeline{
		PipelineId: req.PipelineId,
		Revision:   revision,
	}), nil
}

func (h *PipelineHandler) GetRevisionInputs(ctx context.Context, req gen.GetRevisionInputsRequestObject) (gen.GetRevisionInputsResponseObject, error) {
	inputs, err := h.pipelineSvc.GetRevisionInputs(ctx, req.PipelineId, req.Revision)
	switch {
	case errors.Is(err, pipelineSvc.ErrPipelineNotFound):
		return getRevisionInputsNotFound(gen.PipelineNotFound{Message: err.Error()}), nil
	case errors.Is(err, pipelineSvc.ErrRevisionNotFound):
		return getRevisionInputsNotFound(gen.RevisionNotFound{Message: err.Error()}), nil
	case err != nil:
		return nil, err
	}

	return gen.GetRevisionInputs200JSONResponse(gen.RevisionInputs{Inputs: inputs}), nil
}

func (h *PipelineHandler) UploadNodeCode(ctx context.Context, req gen.UploadNodeCodeRequestObject) (gen.UploadNodeCodeResponseObject, error) {
	if req.Body == nil {
		return gen.UploadNodeCode400JSONResponse{Message: "missing request body"}, nil
	}

	form, err := req.Body.ReadForm(maxMultipartMemory)
	if err != nil {
		return gen.UploadNodeCode400JSONResponse{Message: "invalid multipart form"}, nil
	}
	defer form.RemoveAll()

	files := form.File["file"]
	if len(files) == 0 {
		return gen.UploadNodeCode400JSONResponse{Message: "file part is required"}, nil
	}

	err = h.pipelineSvc.UploadNodeCode(ctx, req.PipelineId, req.NodeId, files[0])
	switch {
	case errors.Is(err, pipelineSvc.ErrPipelineNotFound):
		return gen.UploadNodeCode404JSONResponse{Message: err.Error()}, nil
	case errors.Is(err, pipelineSvc.ErrInvalidNodeCode):
		return gen.UploadNodeCode400JSONResponse{Message: err.Error()}, nil
	case err != nil:
		return nil, err
	}

	return gen.UploadNodeCode204Response{}, nil
}

func (h *PipelineHandler) GetNodeCode(ctx context.Context, req gen.GetNodeCodeRequestObject) (gen.GetNodeCodeResponseObject, error) {
	_, content, err := h.pipelineSvc.GetNodeCode(ctx, req.PipelineId, req.NodeId)
	switch {
	case errors.Is(err, pipelineSvc.ErrPipelineNotFound):
		return nodeCodeNotFound(gen.PipelineNotFound{Message: err.Error()}), nil
	case errors.Is(err, pipelineSvc.ErrNodeCodeNotFound):
		return nodeCodeNotFound(gen.NodeCodeNotFound{Message: err.Error()}), nil
	case err != nil:
		return nil, err
	}

	return gen.GetNodeCode200TextxPythonResponse{
		Body:          strings.NewReader(content),
		ContentLength: int64(len(content)),
	}, nil
}

func (h *PipelineHandler) ValidateDraft(ctx context.Context, req gen.ValidateDraftRequestObject) (gen.ValidateDraftResponseObject, error) {
	result, err := h.pipelineSvc.ValidateDraft(ctx, req.PipelineId)
	switch {
	case errors.Is(err, pipelineSvc.ErrPipelineNotFound):
		return validateDraftNotFound(gen.PipelineNotFound{Message: err.Error()}), nil
	case errors.Is(err, pipelineSvc.ErrDraftNotFound):
		return validateDraftNotFound(gen.DraftNotFound{Message: err.Error()}), nil
	case err != nil:
		return nil, err
	}

	return gen.ValidateDraft200JSONResponse(validationResultToGen(result)), nil
}

func (h *PipelineHandler) ListRevisions(ctx context.Context, req gen.ListRevisionsRequestObject) (gen.ListRevisionsResponseObject, error) {
	revisions, err := h.pipelineSvc.ListRevisions(ctx, req.PipelineId)
	switch {
	case errors.Is(err, pipelineSvc.ErrPipelineNotFound):
		return gen.ListRevisions404JSONResponse{Message: err.Error()}, nil
	case err != nil:
		return nil, err
	}

	return gen.ListRevisions200JSONResponse(gen.Revisions{Revisions: revisions}), nil
}

func (h *PipelineHandler) GetLatestRevision(ctx context.Context, req gen.GetLatestRevisionRequestObject) (gen.GetLatestRevisionResponseObject, error) {
	draft, err := h.pipelineSvc.GetLatestRevision(ctx, req.PipelineId)
	switch {
	case errors.Is(err, pipelineSvc.ErrPipelineNotFound):
		return getLatestRevisionNotFound(gen.PipelineNotFound{Message: err.Error()}), nil
	case errors.Is(err, pipelineSvc.ErrRevisionNotFound):
		return getLatestRevisionNotFound(gen.RevisionNotFound{Message: err.Error()}), nil
	case err != nil:
		return nil, err
	}

	revision, err := revisionToGen(draft)
	if err != nil {
		return nil, err
	}
	return gen.GetLatestRevision200JSONResponse(revision), nil
}

func (h *PipelineHandler) GetRevision(ctx context.Context, req gen.GetRevisionRequestObject) (gen.GetRevisionResponseObject, error) {
	draft, err := h.pipelineSvc.GetRevision(ctx, req.PipelineId, req.Revision)
	switch {
	case errors.Is(err, pipelineSvc.ErrPipelineNotFound):
		return getRevisionNotFound(gen.PipelineNotFound{Message: err.Error()}), nil
	case errors.Is(err, pipelineSvc.ErrRevisionNotFound):
		return getRevisionNotFound(gen.RevisionNotFound{Message: err.Error()}), nil
	case err != nil:
		return nil, err
	}

	revision, err := revisionToGen(draft)
	if err != nil {
		return nil, err
	}
	return gen.GetRevision200JSONResponse(revision), nil
}

func (h *PipelineHandler) DeleteRevision(ctx context.Context, req gen.DeleteRevisionRequestObject) (gen.DeleteRevisionResponseObject, error) {
	err := h.pipelineSvc.DeleteRevision(ctx, req.PipelineId, req.Revision)
	switch {
	case errors.Is(err, pipelineSvc.ErrPipelineNotFound):
		return deleteRevisionNotFound(gen.PipelineNotFound{Message: err.Error()}), nil
	case errors.Is(err, pipelineSvc.ErrRevisionNotFound):
		return deleteRevisionNotFound(gen.RevisionNotFound{Message: err.Error()}), nil
	case err != nil:
		return nil, err
	}

	return gen.DeleteRevision204Response{}, nil
}

func revisionToGen(draft model.PipelineDraft) (gen.Revision, error) {
	definition, err := pipelineDefinitionToGen(draft.Definition)
	if err != nil {
		return gen.Revision{}, err
	}

	revision := int32(0)
	if draft.BaseRevision != nil {
		revision = int32(*draft.BaseRevision)
	}
	return gen.Revision{
		Revision:   revision,
		Definition: definition,
	}, nil
}

func getLatestRevisionNotFound(body any) gen.GetLatestRevision404JSONResponse {
	var resp gen.GetLatestRevision404JSONResponse
	switch v := body.(type) {
	case gen.PipelineNotFound:
		_ = resp.FromPipelineNotFound(v)
	case gen.RevisionNotFound:
		_ = resp.FromRevisionNotFound(v)
	}
	return resp
}

func getRevisionNotFound(body any) gen.GetRevision404JSONResponse {
	var resp gen.GetRevision404JSONResponse
	switch v := body.(type) {
	case gen.PipelineNotFound:
		_ = resp.FromPipelineNotFound(v)
	case gen.RevisionNotFound:
		_ = resp.FromRevisionNotFound(v)
	}
	return resp
}

func deleteRevisionNotFound(body any) gen.DeleteRevision404JSONResponse {
	var resp gen.DeleteRevision404JSONResponse
	switch v := body.(type) {
	case gen.PipelineNotFound:
		_ = resp.FromPipelineNotFound(v)
	case gen.RevisionNotFound:
		_ = resp.FromRevisionNotFound(v)
	}
	return resp
}

func getRevisionInputsNotFound(body any) gen.GetRevisionInputs404JSONResponse {
	var resp gen.GetRevisionInputs404JSONResponse
	switch v := body.(type) {
	case gen.PipelineNotFound:
		_ = resp.FromPipelineNotFound(v)
	case gen.RevisionNotFound:
		_ = resp.FromRevisionNotFound(v)
	}
	return resp
}

func validateDraftNotFound(body any) gen.ValidateDraft404JSONResponse {
	var resp gen.ValidateDraft404JSONResponse
	switch v := body.(type) {
	case gen.PipelineNotFound:
		_ = resp.FromPipelineNotFound(v)
	case gen.DraftNotFound:
		_ = resp.FromDraftNotFound(v)
	}
	return resp
}
