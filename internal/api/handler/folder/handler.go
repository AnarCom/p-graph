package folderHandler

import (
	"context"
	"errors"

	gen "github.com/AnarCom/p-graph/internal/api/gen/apiserver"
	"github.com/AnarCom/p-graph/internal/model"
	folderSvc "github.com/AnarCom/p-graph/internal/service/folder"
)

type FolderService interface {
	Create(ctx context.Context, name string, parentID *string) (model.Folder, error)
	List(ctx context.Context, parentID *string) ([]model.Folder, error)
	Update(ctx context.Context, folderID string, name *string, parentID *string) (model.Folder, error)
	Delete(ctx context.Context, folderID string) error
}

type FolderHandler struct {
	folderSvc FolderService
}

func NewFolderHandler(folders FolderService) *FolderHandler {
	return &FolderHandler{folderSvc: folders}
}

func (h *FolderHandler) CreateFolder(ctx context.Context, req gen.CreateFolderRequestObject) (gen.CreateFolderResponseObject, error) {
	if req.Body == nil {
		return gen.CreateFolder400JSONResponse{Message: "missing request body"}, nil
	}

	folder, err := h.folderSvc.Create(ctx, req.Body.Name, req.Body.ParentId)
	switch {
	case errors.Is(err, folderSvc.ErrInvalidFolder):
		return gen.CreateFolder400JSONResponse{Message: err.Error()}, nil
	case err != nil:
		return nil, err
	}

	return gen.CreateFolder200JSONResponse(folderToGen(folder)), nil
}

func (h *FolderHandler) ListFolders(ctx context.Context, req gen.ListFoldersRequestObject) (gen.ListFoldersResponseObject, error) {
	folders, err := h.folderSvc.List(ctx, req.Params.ParentId)
	switch {
	case errors.Is(err, folderSvc.ErrInvalidFolder):
		return gen.ListFolders400JSONResponse{Message: err.Error()}, nil
	case err != nil:
		return nil, err
	}

	out := make([]gen.Folder, 0, len(folders))
	for _, folder := range folders {
		out = append(out, folderToGen(folder))
	}
	return gen.ListFolders200JSONResponse(out), nil
}

func (h *FolderHandler) UpdateFolder(ctx context.Context, req gen.UpdateFolderRequestObject) (gen.UpdateFolderResponseObject, error) {
	if req.Body == nil {
		return gen.UpdateFolder400JSONResponse{Message: "missing request body"}, nil
	}

	folder, err := h.folderSvc.Update(ctx, req.FolderId, req.Body.Name, req.Body.ParentId)
	switch {
	case errors.Is(err, folderSvc.ErrFolderNotFound):
		return gen.UpdateFolder404JSONResponse{Message: err.Error()}, nil
	case errors.Is(err, folderSvc.ErrInvalidFolder):
		return gen.UpdateFolder400JSONResponse{Message: err.Error()}, nil
	case err != nil:
		return nil, err
	}

	return gen.UpdateFolder200JSONResponse(folderToGen(folder)), nil
}

func (h *FolderHandler) DeleteFolder(ctx context.Context, req gen.DeleteFolderRequestObject) (gen.DeleteFolderResponseObject, error) {
	err := h.folderSvc.Delete(ctx, req.FolderId)
	switch {
	case errors.Is(err, folderSvc.ErrFolderNotFound):
		return gen.DeleteFolder404JSONResponse{Message: err.Error()}, nil
	case errors.Is(err, folderSvc.ErrFolderInUse):
		return gen.DeleteFolder409JSONResponse{Message: err.Error()}, nil
	case err != nil:
		return nil, err
	}

	return gen.DeleteFolder204Response{}, nil
}
