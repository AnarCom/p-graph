package folderSvc

import (
	"context"
	"errors"
	"fmt"

	"github.com/google/uuid"

	"github.com/AnarCom/p-graph/internal/model"
	folderStorage "github.com/AnarCom/p-graph/internal/storage/folder"
)

type FolderStore interface {
	Create(ctx context.Context, id uuid.UUID, f model.Folder) (model.Folder, error)
	Get(ctx context.Context, id uuid.UUID) (model.Folder, bool, error)
	List(ctx context.Context, parentID *string) ([]model.Folder, error)
	Update(ctx context.Context, id uuid.UUID, name *string, parentID *string) (model.Folder, bool, error)
	Delete(ctx context.Context, id uuid.UUID) (bool, error)
}

type Transactor interface {
	Do(ctx context.Context, fn func(ctx context.Context) error) error
}

type FolderService struct {
	store FolderStore
	tx    Transactor
}

func NewFolderService(store FolderStore, tx Transactor) *FolderService {
	return &FolderService{store: store, tx: tx}
}

func (s *FolderService) Create(ctx context.Context, name string, parentID *string) (model.Folder, error) {
	if name == "" {
		return model.Folder{}, ErrInvalidFolder
	}

	folder := model.Folder{Name: name}

	err := s.tx.Do(ctx, func(ctx context.Context) error {
		if parentID != nil {
			parent, err := uuid.Parse(*parentID)
			if err != nil {
				return ErrInvalidFolder
			}
			_, ok, err := s.store.Get(ctx, parent)
			if err != nil {
				return err
			}
			if !ok {
				return ErrInvalidFolder
			}
			folder.ParentID = parentID
		}

		saved, err := s.store.Create(ctx, uuid.New(), folder)
		if err != nil {
			return err
		}
		folder = saved
		return nil
	})
	if err != nil {
		return model.Folder{}, err
	}

	return folder, nil
}

func (s *FolderService) List(ctx context.Context, parentID *string) ([]model.Folder, error) {
	if parentID != nil {
		if _, err := uuid.Parse(*parentID); err != nil {
			return nil, ErrInvalidFolder
		}
	}

	var folders []model.Folder

	err := s.tx.Do(ctx, func(ctx context.Context) error {
		var err error
		folders, err = s.store.List(ctx, parentID)
		return err
	})
	if err != nil {
		return nil, err
	}
	return folders, nil
}

func (s *FolderService) Update(ctx context.Context, folderID string, name *string, parentID *string) (model.Folder, error) {
	id, err := uuid.Parse(folderID)
	if err != nil {
		return model.Folder{}, ErrFolderNotFound
	}

	if name != nil && *name == "" {
		return model.Folder{}, ErrInvalidFolder
	}

	var folder model.Folder

	err = s.tx.Do(ctx, func(ctx context.Context) error {
		_, ok, err := s.store.Get(ctx, id)
		if err != nil {
			return err
		}
		if !ok {
			return ErrFolderNotFound
		}

		if err := s.checkParent(ctx, id, parentID); err != nil {
			return err
		}

		updated, ok, err := s.store.Update(ctx, id, name, parentID)
		if err != nil {
			return err
		}
		if !ok {
			return ErrFolderNotFound
		}
		folder = updated
		return nil
	})
	if err != nil {
		return model.Folder{}, err
	}

	return folder, nil
}

func (s *FolderService) checkParent(ctx context.Context, folderID uuid.UUID, parentID *string) error {
	if parentID == nil {
		return nil
	}

	current, err := uuid.Parse(*parentID)
	if err != nil {
		return ErrInvalidFolder
	}
	if current == folderID {
		return ErrInvalidFolder
	}

	for {
		folder, ok, err := s.store.Get(ctx, current)
		if err != nil {
			return err
		}
		if !ok {
			return ErrInvalidFolder
		}
		if folder.ParentID == nil {
			return nil
		}

		parent, err := uuid.Parse(*folder.ParentID)
		if err != nil {
			return fmt.Errorf("parse folder parent: %w", err)
		}
		if parent == folderID {
			return ErrInvalidFolder
		}
		current = parent
	}
}

func (s *FolderService) Delete(ctx context.Context, folderID string) error {
	id, err := uuid.Parse(folderID)
	if err != nil {
		return ErrFolderNotFound
	}

	return s.tx.Do(ctx, func(ctx context.Context) error {
		found, err := s.store.Delete(ctx, id)
		if err != nil {
			if errors.Is(err, folderStorage.ErrFolderInUse) {
				return ErrFolderInUse
			}
			return err
		}
		if !found {
			return ErrFolderNotFound
		}
		return nil
	})
}
