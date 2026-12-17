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
	CreatePipeline(ctx context.Context, folderID *string, name string) (model.Pipeline, error)
	ListPipelines(ctx context.Context, folderID *string) ([]model.Pipeline, error)
	DeletePipeline(ctx context.Context, pipelineID string) error
	GetNodeCatalog(ctx context.Context, version *string) (model.NodeCatalog, error)
	GetDraft(ctx context.Context, pipelineID string) (model.PipelineDraft, error)
	SaveDraft(ctx context.Context, pipelineID string, draft model.PipelineDraft) error
	ResetDraft(ctx context.Context, pipelineID string) (model.PipelineDraft, error)
	PublishDraft(ctx context.Context, pipelineID string) (int32, error)
	ValidateDraft(ctx context.Context, pipelineID string) (model.ValidationResult, error)
	ListRevisions(ctx context.Context, pipelineID string) ([]int32, error)
	GetLatestRevision(ctx context.Context, pipelineID string) (model.PipelineDraft, map[string]string, error)
	GetRevision(ctx context.Context, pipelineID string, revision int32) (model.PipelineDraft, map[string]string, error)
	DeleteRevision(ctx context.Context, pipelineID string, revision int32) error
	UploadNodeContent(ctx context.Context, pipelineID string, nodeID string, fh *multipart.FileHeader) error
	GetNodeContent(ctx context.Context, pipelineID string, nodeID string) (model.NodeContent, string, error)
}

func (h *PipelineHandler) ListPipelines(ctx context.Context, req gen.ListPipelinesRequestObject) (gen.ListPipelinesResponseObject, error) {
	pipelines, err := h.pipelineSvc.ListPipelines(ctx, req.Params.FolderId)
	switch {
	case errors.Is(err, pipelineSvc.ErrInvalidPipeline):
		return gen.ListPipelines400JSONResponse{Message: err.Error()}, nil
	case err != nil:
		return nil, err
	}
	out := make([]gen.Pipeline, 0, len(pipelines))
	for _, pipeline := range pipelines {
		out = append(out, gen.Pipeline{
			PipelineId: pipeline.PipelineID,
			FolderId:   pipeline.FolderID,
			Name:       pipeline.Name,
			CreatedAt:  pipeline.CreatedAt,
		})
	}
	return gen.ListPipelines200JSONResponse(out), nil
}

func (h *PipelineHandler) DeletePipeline(ctx context.Context, req gen.DeletePipelineRequestObject) (gen.DeletePipelineResponseObject, error) {
	err := h.pipelineSvc.DeletePipeline(ctx, req.PipelineId)
	switch {
	case errors.Is(err, pipelineSvc.ErrPipelineNotFound):
		return gen.DeletePipeline404JSONResponse{Message: err.Error()}, nil
	case err != nil:
		return nil, err
	}
	return gen.DeletePipeline204Response{}, nil
}

func (h *PipelineHandler) CreatePipeline(ctx context.Context, req gen.CreatePipelineRequestObject) (gen.CreatePipelineResponseObject, error) {
	if req.Body == nil {
		return gen.CreatePipeline400JSONResponse{Message: "missing request body"}, nil
	}
	pipeline, err := h.pipelineSvc.CreatePipeline(ctx, req.Body.FolderId, req.Body.Name)
	switch {
	case errors.Is(err, pipelineSvc.ErrFolderNotFound):
		return gen.CreatePipeline404JSONResponse{Message: err.Error()}, nil
	case errors.Is(err, pipelineSvc.ErrInvalidPipeline):
		return gen.CreatePipeline400JSONResponse{Message: err.Error()}, nil
	case err != nil:
		return nil, err
	}
	return gen.CreatePipeline201JSONResponse(gen.Pipeline{
		PipelineId: pipeline.PipelineID,
		FolderId:   pipeline.FolderID,
		Name:       pipeline.Name,
		CreatedAt:  pipeline.CreatedAt,
	}), nil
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
	var invalidDraft *pipelineSvc.InvalidDraftError
	switch {
	case errors.As(err, &invalidDraft):
		return gen.SaveDraft400JSONResponse(invalidDraftToGen(invalidDraft)), nil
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
	var invalidDraft *pipelineSvc.InvalidDraftError
	switch {
	case errors.As(err, &invalidDraft):
		return gen.PublishDraft400JSONResponse(invalidDraftToGen(invalidDraft)), nil
	case errors.Is(err, pipelineSvc.ErrPipelineNotFound):
		return publishDraftNotFound(gen.PipelineNotFound{Message: err.Error()}), nil
	case errors.Is(err, pipelineSvc.ErrDraftNotFound):
		return publishDraftNotFound(gen.DraftNotFound{Message: err.Error()}), nil
	case err != nil:
		return nil, err
	}

	return gen.PublishDraft200JSONResponse(gen.PublishedPipeline{
		Revision: revision,
	}), nil
}

func (h *PipelineHandler) UploadNodeContent(ctx context.Context, req gen.UploadNodeContentRequestObject) (gen.UploadNodeContentResponseObject, error) {
	if req.Body == nil {
		return gen.UploadNodeContent400JSONResponse{Message: "missing request body"}, nil
	}

	form, err := req.Body.ReadForm(maxMultipartMemory)
	if err != nil {
		return gen.UploadNodeContent400JSONResponse{Message: "invalid multipart form"}, nil
	}
	defer form.RemoveAll()

	files := form.File["file"]
	if len(files) == 0 {
		return gen.UploadNodeContent400JSONResponse{Message: "file part is required"}, nil
	}

	err = h.pipelineSvc.UploadNodeContent(ctx, req.PipelineId, req.NodeId, files[0])
	switch {
	case errors.Is(err, pipelineSvc.ErrPipelineNotFound):
		return gen.UploadNodeContent404JSONResponse{Message: err.Error()}, nil
	case errors.Is(err, pipelineSvc.ErrInvalidNodeContent):
		return gen.UploadNodeContent400JSONResponse{Message: err.Error()}, nil
	case err != nil:
		return nil, err
	}

	return gen.UploadNodeContent204Response{}, nil
}

func (h *PipelineHandler) GetNodeContent(ctx context.Context, req gen.GetNodeContentRequestObject) (gen.GetNodeContentResponseObject, error) {
	_, content, err := h.pipelineSvc.GetNodeContent(ctx, req.PipelineId, req.NodeId)
	switch {
	case errors.Is(err, pipelineSvc.ErrPipelineNotFound):
		return getNodeContentNotFound(gen.PipelineNotFound{Message: err.Error()}), nil
	case errors.Is(err, pipelineSvc.ErrNodeContentNotFound):
		return getNodeContentNotFound(gen.NodeContentNotFound{Message: err.Error()}), nil
	case err != nil:
		return nil, err
	}

	return gen.GetNodeContent200ApplicationoctetStreamResponse{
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
	draft, inputs, err := h.pipelineSvc.GetLatestRevision(ctx, req.PipelineId)
	switch {
	case errors.Is(err, pipelineSvc.ErrPipelineNotFound):
		return getLatestRevisionNotFound(gen.PipelineNotFound{Message: err.Error()}), nil
	case errors.Is(err, pipelineSvc.ErrRevisionNotFound):
		return getLatestRevisionNotFound(gen.RevisionNotFound{Message: err.Error()}), nil
	case err != nil:
		return nil, err
	}

	revision, err := revisionToGen(draft, inputs)
	if err != nil {
		return nil, err
	}
	return gen.GetLatestRevision200JSONResponse(revision), nil
}

func (h *PipelineHandler) GetRevision(ctx context.Context, req gen.GetRevisionRequestObject) (gen.GetRevisionResponseObject, error) {
	draft, inputs, err := h.pipelineSvc.GetRevision(ctx, req.PipelineId, req.Revision)
	switch {
	case errors.Is(err, pipelineSvc.ErrPipelineNotFound):
		return getRevisionNotFound(gen.PipelineNotFound{Message: err.Error()}), nil
	case errors.Is(err, pipelineSvc.ErrRevisionNotFound):
		return getRevisionNotFound(gen.RevisionNotFound{Message: err.Error()}), nil
	case err != nil:
		return nil, err
	}

	revision, err := revisionToGen(draft, inputs)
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
