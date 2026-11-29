package artifactHandler

import (
	"context"
	"errors"
	"io"
	"mime/multipart"

	gen "github.com/AnarCom/p-graph/internal/api/gen/apiserver"
	"github.com/AnarCom/p-graph/internal/model"
	artifactSvc "github.com/AnarCom/p-graph/internal/service/artifact"
)

type ArtifactService interface {
	Upload(ctx context.Context, fh *multipart.FileHeader, folderID *string) (model.Artifact, error)
	List(ctx context.Context, folderID *string) ([]model.Artifact, error)
	Move(ctx context.Context, artifactID string, folderID *string) (model.Artifact, error)
	Get(ctx context.Context, artifactID string) (model.Artifact, error)
	Download(ctx context.Context, artifactID string) (io.ReadCloser, model.Artifact, error)
	Delete(ctx context.Context, artifactID string) error
}

type ArtifactHandler struct {
	artifactSvc ArtifactService
}

func NewArtifactHandler(artifacts ArtifactService) *ArtifactHandler {
	return &ArtifactHandler{artifactSvc: artifacts}
}

const maxMultipartMemory = 32 << 20

func (h *ArtifactHandler) UploadArtifact(ctx context.Context, req gen.UploadArtifactRequestObject) (gen.UploadArtifactResponseObject, error) {
	if req.Body == nil {
		return gen.UploadArtifact400JSONResponse{Message: "missing request body"}, nil
	}

	form, err := req.Body.ReadForm(maxMultipartMemory)
	if err != nil {
		return gen.UploadArtifact400JSONResponse{Message: "invalid multipart form"}, nil
	}
	defer form.RemoveAll()

	files := form.File["file"]
	if len(files) == 0 {
		return gen.UploadArtifact400JSONResponse{Message: "file part is required"}, nil
	}

	artifact, err := h.artifactSvc.Upload(ctx, files[0], req.Params.FolderId)
	switch {
	case errors.Is(err, artifactSvc.ErrInvalidArtifact):
		return gen.UploadArtifact400JSONResponse{Message: err.Error()}, nil
	case err != nil:
		return nil, err
	}

	return gen.UploadArtifact200JSONResponse(artifactToGen(artifact)), nil
}

func (h *ArtifactHandler) ListArtifacts(ctx context.Context, req gen.ListArtifactsRequestObject) (gen.ListArtifactsResponseObject, error) {
	artifacts, err := h.artifactSvc.List(ctx, req.Params.FolderId)
	switch {
	case errors.Is(err, artifactSvc.ErrInvalidArtifact):
		return gen.ListArtifacts400JSONResponse{Message: err.Error()}, nil
	case err != nil:
		return nil, err
	}

	out := make([]gen.Artifact, 0, len(artifacts))
	for _, artifact := range artifacts {
		out = append(out, artifactToGen(artifact))
	}
	return gen.ListArtifacts200JSONResponse(out), nil
}

func (h *ArtifactHandler) MoveArtifact(ctx context.Context, req gen.MoveArtifactRequestObject) (gen.MoveArtifactResponseObject, error) {
	if req.Body == nil {
		return gen.MoveArtifact400JSONResponse{Message: "missing request body"}, nil
	}

	artifact, err := h.artifactSvc.Move(ctx, req.ArtifactId, req.Body.FolderId)
	switch {
	case errors.Is(err, artifactSvc.ErrArtifactNotFound):
		return gen.MoveArtifact404JSONResponse{Message: err.Error()}, nil
	case errors.Is(err, artifactSvc.ErrInvalidArtifact):
		return gen.MoveArtifact400JSONResponse{Message: err.Error()}, nil
	case err != nil:
		return nil, err
	}

	return gen.MoveArtifact200JSONResponse(artifactToGen(artifact)), nil
}

func (h *ArtifactHandler) GetArtifact(ctx context.Context, req gen.GetArtifactRequestObject) (gen.GetArtifactResponseObject, error) {
	artifact, err := h.artifactSvc.Get(ctx, req.ArtifactId)
	switch {
	case errors.Is(err, artifactSvc.ErrArtifactNotFound):
		return gen.GetArtifact404JSONResponse{Message: err.Error()}, nil
	case err != nil:
		return nil, err
	}

	return gen.GetArtifact200JSONResponse(artifactToGen(artifact)), nil
}

func (h *ArtifactHandler) DownloadArtifact(ctx context.Context, req gen.DownloadArtifactRequestObject) (gen.DownloadArtifactResponseObject, error) {
	body, artifact, err := h.artifactSvc.Download(ctx, req.ArtifactId)
	switch {
	case errors.Is(err, artifactSvc.ErrArtifactNotFound):
		return gen.DownloadArtifact404JSONResponse{Message: err.Error()}, nil
	case err != nil:
		return nil, err
	}

	return gen.DownloadArtifact200ApplicationoctetStreamResponse{
		Body:          body,
		ContentLength: artifact.Size,
	}, nil
}

func (h *ArtifactHandler) DeleteArtifact(ctx context.Context, req gen.DeleteArtifactRequestObject) (gen.DeleteArtifactResponseObject, error) {
	err := h.artifactSvc.Delete(ctx, req.ArtifactId)
	switch {
	case errors.Is(err, artifactSvc.ErrArtifactNotFound):
		return gen.DeleteArtifact404JSONResponse{Message: err.Error()}, nil
	case err != nil:
		return nil, err
	}

	return gen.DeleteArtifact204Response{}, nil
}
