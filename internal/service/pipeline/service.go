package pipelineSvc

import (
	"context"
	"errors"
	"fmt"
	"io"
	"mime/multipart"
	"path/filepath"
	"strings"

	"github.com/google/uuid"

	"github.com/AnarCom/p-graph/internal/model"
	pipelineStorage "github.com/AnarCom/p-graph/internal/storage/pipeline"
	"github.com/AnarCom/p-graph/internal/types"
	resources "github.com/AnarCom/p-graph/internal/validation/resources"
)

const (
	maxCodeSize     = 10 << 20
	pythonMediaType = "text/x-python"
	textMediaType   = "text/plain"
)

type PipelineStore interface {
	CreatePipeline(ctx context.Context, id uuid.UUID, folderID *uuid.UUID, name string) (model.Pipeline, bool, error)
	ListPipelines(ctx context.Context, folderID *string) ([]model.Pipeline, error)
	DeletePipeline(ctx context.Context, pipelineID uuid.UUID) (bool, error)
	GetNodeCatalog(ctx context.Context, version *string) (model.NodeCatalog, error)
	GetDraft(ctx context.Context, pipelineID uuid.UUID) (model.PipelineDraft, bool, error)
	GetLatestRevision(ctx context.Context, pipelineID uuid.UUID) (model.PipelineDraft, bool, error)
	GetRevision(ctx context.Context, pipelineID uuid.UUID, revision int32) (model.PipelineDraft, bool, error)
	ListRevisions(ctx context.Context, pipelineID uuid.UUID) ([]int32, error)
	DeleteRevision(ctx context.Context, pipelineID uuid.UUID, revision int32) (bool, error)
	CreateRevision(ctx context.Context, pipelineID uuid.UUID, draft model.PipelineDraft) (int32, error)
	UpsertDraft(ctx context.Context, pipelineID uuid.UUID, draft model.PipelineDraft) error
	DeleteDraft(ctx context.Context, pipelineID uuid.UUID) error
	PipelineExists(ctx context.Context, pipelineID uuid.UUID) (bool, error)
	GetRevisionInputs(ctx context.Context, pipelineID uuid.UUID, revision int32) (map[string]string, error)
	GetNodeContent(ctx context.Context, pipelineID uuid.UUID, nodeID string) (model.NodeContent, bool, error)
	UpsertNodeContent(ctx context.Context, content model.NodeContent) error
}

type Transactor interface {
	Do(ctx context.Context, fn func(ctx context.Context) error) error
}

type ObjectStorage interface {
	Put(ctx context.Context, key, contentType string, r io.Reader, size int64) error
	Get(ctx context.Context, key string) (io.ReadCloser, error)
	Remove(ctx context.Context, key string) error
}

type PipelineService struct {
	store          PipelineStore
	tx             Transactor
	code           ObjectStorage
	input          ObjectStorage
	validator      *draftValidator
	resourceLimits *resources.Limits
}

func NewPipelineService(store PipelineStore, tx Transactor, code, input ObjectStorage, limits ...resources.Limits) *PipelineService {
	s := &PipelineService{store: store, tx: tx, code: code, input: input, validator: newDraftValidator()}
	if len(limits) > 0 {
		s.resourceLimits = &limits[0]
	}
	return s
}

func (s *PipelineService) CreatePipeline(ctx context.Context, folderID *string, name string) (model.Pipeline, error) {
	name = strings.TrimSpace(name)
	if name == "" {
		return model.Pipeline{}, ErrInvalidPipeline
	}
	var folderUUID *uuid.UUID
	if folderID != nil {
		parsed, err := uuid.Parse(*folderID)
		if err != nil {
			return model.Pipeline{}, ErrFolderNotFound
		}
		folderUUID = &parsed
	}

	var pipeline model.Pipeline
	err := s.tx.Do(ctx, func(ctx context.Context) error {
		created, found, err := s.store.CreatePipeline(ctx, uuid.New(), folderUUID, name)
		if err != nil {
			return fromStoreError(err)
		}
		if !found {
			return ErrFolderNotFound
		}
		pipeline = created
		return nil
	})
	if err != nil {
		return model.Pipeline{}, err
	}
	return pipeline, nil
}

func (s *PipelineService) DeletePipeline(ctx context.Context, pipelineID string) error {
	id, err := parsePipelineID(pipelineID)
	if err != nil {
		return err
	}
	return s.tx.Do(ctx, func(ctx context.Context) error {
		deleted, err := s.store.DeletePipeline(ctx, id)
		if err != nil {
			return fromStoreError(err)
		}
		if !deleted {
			return ErrPipelineNotFound
		}
		return nil
	})
}

func (s *PipelineService) ListPipelines(ctx context.Context, folderID *string) ([]model.Pipeline, error) {
	if folderID != nil {
		if _, err := uuid.Parse(*folderID); err != nil {
			return nil, ErrInvalidPipeline
		}
	}
	var pipelines []model.Pipeline
	err := s.tx.Do(ctx, func(ctx context.Context) error {
		var err error
		pipelines, err = s.store.ListPipelines(ctx, folderID)
		if err != nil {
			return fromStoreError(err)
		}
		return nil
	})
	if err != nil {
		return nil, err
	}
	return pipelines, nil
}

func (s *PipelineService) GetNodeCatalog(ctx context.Context, version *string) (model.NodeCatalog, error) {
	var catalog model.NodeCatalog

	err := s.tx.Do(ctx, func(ctx context.Context) error {
		var err error
		catalog, err = s.store.GetNodeCatalog(ctx, version)
		if err != nil {
			return fromStoreError(err)
		}
		return nil
	})
	if err != nil {
		return model.NodeCatalog{}, err
	}

	return catalog, nil
}

func (s *PipelineService) GetDraft(ctx context.Context, pipelineID string) (model.PipelineDraft, error) {
	id, err := parsePipelineID(pipelineID)
	if err != nil {
		return model.PipelineDraft{}, err
	}

	var draft model.PipelineDraft

	err = s.tx.Do(ctx, func(ctx context.Context) error {
		current, ok, err := s.store.GetDraft(ctx, id)
		if err != nil {
			return fromStoreError(err)
		}
		if ok {
			draft = current
			return nil
		}

		latest, ok, err := s.store.GetLatestRevision(ctx, id)
		if err != nil {
			return fromStoreError(err)
		}
		if ok {
			draft = latest
			return nil
		}

		return ErrPipelineNotFound
	})
	if err != nil {
		return model.PipelineDraft{}, err
	}

	return draft, nil
}

func (s *PipelineService) SaveDraft(ctx context.Context, pipelineID string, draft model.PipelineDraft) error {
	id, err := parsePipelineID(pipelineID)
	if err != nil {
		return err
	}

	return s.tx.Do(ctx, func(ctx context.Context) error {
		current, ok, err := s.store.GetDraft(ctx, id)
		if err != nil {
			return fromStoreError(err)
		}
		if ok && draft.BaseRevision != nil && !sameBaseRevision(current.BaseRevision, draft.BaseRevision) {
			return ErrDraftConflict
		}

		if err := s.validateDefinition(ctx, draft.Definition); err != nil {
			return err
		}

		if err := s.store.UpsertDraft(ctx, id, draft); err != nil {
			return fromStoreError(err)
		}
		return nil
	})
}

func (s *PipelineService) validateDefinition(ctx context.Context, def model.PipelineDefinition) error {
	catalogVersion := def.NodeCatalogVersion
	catalog, err := s.store.GetNodeCatalog(ctx, &catalogVersion)
	if err != nil {
		if errors.Is(fromStoreError(err), ErrNodeCatalogNotFound) {
			return &InvalidDraftError{Issues: []model.ValidationIssue{{
				Code:    "NODE_CATALOG_NOT_FOUND",
				Message: fmt.Sprintf("Неизвестная версия каталога узлов: %s", catalogVersion),
				Location: model.ValidationLocation{
					Kind: model.ValidationLocationGraph,
				},
			}}}
		}
		return fromStoreError(err)
	}

	if issues := append(s.validator.validateDefinition(def, catalog), s.resourceIssues(def)...); len(issues) > 0 {
		return &InvalidDraftError{Issues: issues}
	}
	return nil
}

func (s *PipelineService) ResetDraft(ctx context.Context, pipelineID string) (model.PipelineDraft, error) {
	id, err := parsePipelineID(pipelineID)
	if err != nil {
		return model.PipelineDraft{}, err
	}

	var latest model.PipelineDraft

	err = s.tx.Do(ctx, func(ctx context.Context) error {
		var ok bool
		var err error
		latest, ok, err = s.store.GetLatestRevision(ctx, id)
		if err != nil {
			return fromStoreError(err)
		}
		if !ok {
			return ErrPipelineNotFound
		}

		if err := s.store.DeleteDraft(ctx, id); err != nil {
			return fromStoreError(err)
		}
		return nil
	})
	if err != nil {
		return model.PipelineDraft{}, err
	}

	return latest, nil
}

func (s *PipelineService) PublishDraft(ctx context.Context, pipelineID string) (int32, error) {
	id, err := parsePipelineID(pipelineID)
	if err != nil {
		return 0, err
	}

	var revision int32

	err = s.tx.Do(ctx, func(ctx context.Context) error {
		draft, ok, err := s.store.GetDraft(ctx, id)
		if err != nil {
			return fromStoreError(err)
		}
		if !ok {
			return ErrDraftNotFound
		}

		if issues := s.resourceIssues(draft.Definition); len(issues) > 0 {
			return &InvalidDraftError{Issues: issues}
		}

		if err := s.storeValueInputTexts(ctx, id.String(), draft.Definition); err != nil {
			return err
		}
		revision, err = s.store.CreateRevision(ctx, id, draft)
		if err != nil {
			return fromStoreError(err)
		}

		if err := s.store.DeleteDraft(ctx, id); err != nil {
			return fromStoreError(err)
		}
		return nil
	})
	if err != nil {
		return 0, err
	}

	return revision, nil
}

func (s *PipelineService) storeValueInputTexts(ctx context.Context, pipelineID string, def model.PipelineDefinition) error {
	linked := make(map[string]bool)
	for _, edge := range def.Edges {
		linked[edge.Source.NodeID] = true
	}
	for _, node := range def.Nodes {
		if node.Type != types.ValueInput || !linked[node.ID] {
			continue
		}
		value, err := node.ValueOutput()
		if err != nil {
			return fmt.Errorf("prepare value input %q: %w", node.ID, err)
		}
		if value.DataType == "text" {
			key := value.TextKey(pipelineID)
			if err := s.input.Put(ctx, key, textMediaType, strings.NewReader(value.Value), int64(len(value.Value))); err != nil {
				return fmt.Errorf("store text for value input %q: %w", node.ID, err)
			}
		}
	}
	return nil
}

func (s *PipelineService) ValidateDraft(ctx context.Context, pipelineID string) (model.ValidationResult, error) {
	id, err := parsePipelineID(pipelineID)
	if err != nil {
		return model.ValidationResult{}, err
	}

	var result model.ValidationResult

	err = s.tx.Do(ctx, func(ctx context.Context) error {
		draft, ok, err := s.store.GetDraft(ctx, id)
		if err != nil {
			return fromStoreError(err)
		}
		if !ok {
			return ErrDraftNotFound
		}

		result = model.ValidationResult{Valid: true, Issues: []model.ValidationIssue{}}

		catalogVersion := draft.Definition.NodeCatalogVersion
		catalog, err := s.store.GetNodeCatalog(ctx, &catalogVersion)
		if err != nil {
			if errors.Is(fromStoreError(err), ErrNodeCatalogNotFound) {
				result.Valid = false
				result.Issues = append(result.Issues, model.ValidationIssue{
					Code:    "NODE_CATALOG_NOT_FOUND",
					Message: fmt.Sprintf("Неизвестная версия каталога узлов: %s", catalogVersion),
					Location: model.ValidationLocation{
						Kind: model.ValidationLocationGraph,
					},
				})
				return nil
			}
			return fromStoreError(err)
		}

		if issues := append(s.validator.validateDefinition(draft.Definition, catalog), s.resourceIssues(draft.Definition)...); len(issues) > 0 {
			result.Valid = false
			result.Issues = issues
		}
		return nil
	})
	if err != nil {
		return model.ValidationResult{}, err
	}

	return result, nil
}

func (s *PipelineService) ListRevisions(ctx context.Context, pipelineID string) ([]int32, error) {
	id, err := parsePipelineID(pipelineID)
	if err != nil {
		return nil, err
	}

	var revisions []int32

	err = s.tx.Do(ctx, func(ctx context.Context) error {
		exists, err := s.store.PipelineExists(ctx, id)
		if err != nil {
			return fromStoreError(err)
		}
		if !exists {
			return ErrPipelineNotFound
		}

		revisions, err = s.store.ListRevisions(ctx, id)
		if err != nil {
			return err
		}
		return nil
	})
	if err != nil {
		return nil, err
	}

	return revisions, nil
}

func (s *PipelineService) GetRevision(ctx context.Context, pipelineID string, revision int32) (model.PipelineDraft, map[string]string, error) {
	id, err := parsePipelineID(pipelineID)
	if err != nil {
		return model.PipelineDraft{}, nil, err
	}

	var draft model.PipelineDraft
	var inputs map[string]string

	err = s.tx.Do(ctx, func(ctx context.Context) error {
		exists, err := s.store.PipelineExists(ctx, id)
		if err != nil {
			return fromStoreError(err)
		}
		if !exists {
			return ErrPipelineNotFound
		}

		current, ok, err := s.store.GetRevision(ctx, id, revision)
		if err != nil {
			return fromStoreError(err)
		}
		if !ok {
			return ErrRevisionNotFound
		}
		draft = current
		inputs, err = s.store.GetRevisionInputs(ctx, id, revision)
		return err
	})
	if err != nil {
		return model.PipelineDraft{}, nil, err
	}

	return draft, inputs, nil
}

func (s *PipelineService) GetLatestRevision(ctx context.Context, pipelineID string) (model.PipelineDraft, map[string]string, error) {
	id, err := parsePipelineID(pipelineID)
	if err != nil {
		return model.PipelineDraft{}, nil, err
	}

	var draft model.PipelineDraft
	var inputs map[string]string

	err = s.tx.Do(ctx, func(ctx context.Context) error {
		exists, err := s.store.PipelineExists(ctx, id)
		if err != nil {
			return fromStoreError(err)
		}
		if !exists {
			return ErrPipelineNotFound
		}

		latest, ok, err := s.store.GetLatestRevision(ctx, id)
		if err != nil {
			return fromStoreError(err)
		}
		if !ok {
			return ErrRevisionNotFound
		}
		draft = latest
		inputs, err = s.store.GetRevisionInputs(ctx, id, int32(*latest.BaseRevision))
		return err
	})
	if err != nil {
		return model.PipelineDraft{}, nil, err
	}

	return draft, inputs, nil
}

func (s *PipelineService) DeleteRevision(ctx context.Context, pipelineID string, revision int32) error {
	id, err := parsePipelineID(pipelineID)
	if err != nil {
		return err
	}

	return s.tx.Do(ctx, func(ctx context.Context) error {
		exists, err := s.store.PipelineExists(ctx, id)
		if err != nil {
			return fromStoreError(err)
		}
		if !exists {
			return ErrPipelineNotFound
		}

		deleted, err := s.store.DeleteRevision(ctx, id, revision)
		if err != nil {
			return err
		}
		if !deleted {
			return ErrRevisionNotFound
		}
		return nil
	})
}

func (s *PipelineService) UploadNodeContent(ctx context.Context, pipelineID string, nodeID string, fh *multipart.FileHeader) error {
	id, err := parsePipelineID(pipelineID)
	if err != nil {
		return err
	}

	if nodeID == "" {
		return ErrInvalidNodeContent
	}
	if fh.Size > maxCodeSize {
		return ErrInvalidNodeContent
	}

	ext := strings.TrimPrefix(filepath.Ext(fh.Filename), ".")
	var storage ObjectStorage
	var contentType string
	switch ext {
	case "py":
		storage = s.code
		contentType = pythonMediaType
	case "txt":
		storage = s.input
		contentType = textMediaType
	default:
		return ErrInvalidNodeContent
	}

	key := fmt.Sprintf("node-contents/%s/%s/%s.%s", pipelineID, nodeID, uuid.New(), ext)

	f, err := fh.Open()
	if err != nil {
		return fmt.Errorf("open uploaded file: %w", err)
	}
	defer f.Close()

	if err := storage.Put(ctx, key, contentType, f, fh.Size); err != nil {
		return err
	}

	content := model.NodeContent{
		PipelineID:  id.String(),
		NodeID:      nodeID,
		ContentType: contentType,
		S3Key:       key,
	}

	err = s.tx.Do(ctx, func(ctx context.Context) error {
		return s.store.UpsertNodeContent(ctx, content)
	})
	if err != nil {
		_ = storage.Remove(ctx, key)
		return fromStoreError(err)
	}

	return nil
}

func (s *PipelineService) GetNodeContent(ctx context.Context, pipelineID string, nodeID string) (model.NodeContent, string, error) {
	id, err := parsePipelineID(pipelineID)
	if err != nil {
		return model.NodeContent{}, "", err
	}

	var content model.NodeContent

	err = s.tx.Do(ctx, func(ctx context.Context) error {
		stored, ok, err := s.store.GetNodeContent(ctx, id, nodeID)
		if err != nil {
			return fromStoreError(err)
		}
		if !ok {
			return ErrNodeContentNotFound
		}
		content = stored
		return nil
	})
	if err != nil {
		return model.NodeContent{}, "", err
	}

	storage := s.input
	if content.ContentType == pythonMediaType {
		storage = s.code
	}

	r, err := storage.Get(ctx, content.S3Key)
	if err != nil {
		return model.NodeContent{}, "", err
	}
	defer r.Close()

	raw, err := io.ReadAll(r)
	if err != nil {
		return model.NodeContent{}, "", fmt.Errorf("read node content: %w", err)
	}

	return content, string(raw), nil
}

func fromStoreError(err error) error {
	switch {
	case errors.Is(err, pipelineStorage.ErrPipelineNotFound):
		return ErrPipelineNotFound
	case errors.Is(err, pipelineStorage.ErrNodeCatalogNotFound):
		return ErrNodeCatalogNotFound
	default:
		return err
	}
}

func sameBaseRevision(current, incoming *int64) bool {
	return current != nil && *current == *incoming
}

func parsePipelineID(pipelineID string) (uuid.UUID, error) {
	id, err := uuid.Parse(pipelineID)
	if err != nil {
		return uuid.UUID{}, ErrPipelineNotFound
	}
	return id, nil
}

func (s *PipelineService) resourceIssues(def model.PipelineDefinition) []model.ValidationIssue {
	var issues []model.ValidationIssue
	for _, node := range def.Nodes {
		if node.Type != types.Python {
			continue
		}
		for _, issue := range resources.Validate(node.Config, s.resourceLimits) {
			path := "/" + issue.Field
			issues = append(issues, model.ValidationIssue{Code: "INVALID_CONFIG", Message: fmt.Sprintf("node %q: %s: %s", node.ID, issue.Field, issue.Message), Location: model.ValidationLocation{Kind: model.ValidationLocationConfig, NodeID: &node.ID, ConfigPath: &path}})
		}
	}
	return issues
}
