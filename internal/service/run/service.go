package runSvc

import (
	"context"
	"fmt"

	"github.com/google/uuid"

	"github.com/AnarCom/p-graph/internal/model"
)

type RunStore interface {
	GetRevision(ctx context.Context, pipelineID uuid.UUID, revision int32) (model.PipelineDraft, bool, error)
	GetRevisionInputs(ctx context.Context, pipelineID uuid.UUID, revision int32) (map[string]string, error)
	SetRevisionInputs(ctx context.Context, pipelineID uuid.UUID, revision int32, inputs map[string]string) error
	GetNodeContent(ctx context.Context, pipelineID uuid.UUID, nodeID string) (model.NodeContent, bool, error)
}

type ArtifactStore interface {
	GetArtifact(ctx context.Context, id uuid.UUID) (model.Artifact, bool, error)
}

type RunRegistry interface {
	Create(ctx context.Context, pipelineID uuid.UUID, revision int32, inputs map[string]string, status model.RunStatus) (uuid.UUID, error)
}

type Transactor interface {
	Do(ctx context.Context, fn func(ctx context.Context) error) error
}

type RunService struct {
	store     RunStore
	artifacts ArtifactStore
	runs      RunRegistry
	tx        Transactor
}

func NewRunService(store RunStore, artifacts ArtifactStore, runs RunRegistry, tx Transactor) *RunService {
	return &RunService{store: store, artifacts: artifacts, runs: runs, tx: tx}
}

func (s *RunService) CreateRun(ctx context.Context, pipelineID string, revision int32, inputs map[string]string) (model.Run, error) {
	id, err := uuid.Parse(pipelineID)
	if err != nil {
		return model.Run{}, ErrPipelineNotFound
	}

	var runID uuid.UUID
	err = s.tx.Do(ctx, func(ctx context.Context) error {
		res, err := resolveRun(ctx, s.store, s.artifacts, id, revision, inputs)
		if err != nil {
			return err
		}

		runID, err = s.runs.Create(ctx, id, revision, res.effective, model.RunStatusPending)
		if err != nil {
			return err
		}

		return s.store.SetRevisionInputs(ctx, id, revision, res.effective)
	})
	if err != nil {
		return model.Run{}, err
	}

	return model.Run{
		RunID:      runID.String(),
		PipelineID: pipelineID,
		Revision:   revision,
		Status:     model.RunStatusPending,
	}, nil
}

type resolvedRun struct {
	definition model.PipelineDefinition
	resolved   map[string]model.Artifact
	effective  map[string]string
	contents   map[string]model.NodeContent
}

func resolveRun(ctx context.Context, store RunStore, artifacts ArtifactStore, id uuid.UUID, revision int32, inputs map[string]string) (resolvedRun, error) {
	draft, ok, err := store.GetRevision(ctx, id, revision)
	if err != nil {
		return resolvedRun{}, err
	}
	if !ok {
		return resolvedRun{}, ErrPipelineNotFound
	}
	res := resolvedRun{definition: draft.Definition}

	names, err := inputNames(res.definition)
	if err != nil {
		return resolvedRun{}, err
	}

	saved, err := store.GetRevisionInputs(ctx, id, revision)
	if err != nil {
		return resolvedRun{}, err
	}

	res.resolved = make(map[string]model.Artifact, len(names))
	res.effective = make(map[string]string, len(names))
	for _, name := range names {
		raw, ok := inputs[name]
		if !ok {
			raw, ok = saved[name]
		}
		if !ok {
			return resolvedRun{}, fmt.Errorf("%w: %s", ErrMissingInput, name)
		}
		artifactID, err := uuid.Parse(raw)
		if err != nil {
			return resolvedRun{}, fmt.Errorf("%w: %s", ErrInvalidInput, name)
		}
		artifact, ok, err := artifacts.GetArtifact(ctx, artifactID)
		if err != nil {
			return resolvedRun{}, err
		}
		if !ok {
			return resolvedRun{}, fmt.Errorf("%w: %s", ErrArtifactNotFound, raw)
		}
		res.resolved[name] = artifact
		res.effective[name] = raw
	}

	res.contents = make(map[string]model.NodeContent)
	for _, node := range res.definition.Nodes {
		if node.Type != nodeTypePython && node.Type != nodeTypeTextInput {
			continue
		}
		content, ok, err := store.GetNodeContent(ctx, id, node.ID)
		if err != nil {
			return resolvedRun{}, err
		}
		if !ok {
			return resolvedRun{}, fmt.Errorf("%w: %s", ErrNodeContentNotFound, node.ID)
		}
		res.contents[node.ID] = content
	}

	return res, nil
}
