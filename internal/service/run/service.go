package runSvc

import (
	"context"
	"fmt"
	"slices"

	"github.com/google/uuid"

	"github.com/AnarCom/p-graph/internal/model"
	"github.com/AnarCom/p-graph/internal/types"
	resources "github.com/AnarCom/p-graph/internal/validation/resources"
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
	Create(ctx context.Context, pipelineID uuid.UUID, revision int32, inputs map[string]string) (uuid.UUID, error)
}

type Transactor interface {
	Do(ctx context.Context, fn func(ctx context.Context) error) error
}

type RunService struct {
	store          RunStore
	artifacts      ArtifactStore
	runs           RunRegistry
	tx             Transactor
	resourceLimits *resources.Limits
}

func NewRunService(store RunStore, artifacts ArtifactStore, runs RunRegistry, tx Transactor, limits ...resources.Limits) *RunService {
	s := &RunService{store: store, artifacts: artifacts, runs: runs, tx: tx}
	if len(limits) > 0 {
		s.resourceLimits = &limits[0]
	}
	return s
}

func (s *RunService) CreateRun(ctx context.Context, pipelineID string, revision int32, inputs map[string]string) (model.Run, error) {
	id, err := uuid.Parse(pipelineID)
	if err != nil {
		return model.Run{}, ErrPipelineNotFound
	}

	var runID uuid.UUID
	err = s.tx.Do(ctx, func(ctx context.Context) error {
		res, err := ResolveRun(ctx, s.store, s.artifacts, id, revision, inputs)
		if err != nil {
			return err
		}

		for _, node := range res.Definition.Nodes {
			if node.Type != types.Python {
				continue
			}
			if issues := resources.Validate(node.Config, s.resourceLimits); len(issues) > 0 {
				return fmt.Errorf("%w: node %q: %s: %s", ErrInvalidPipeline, node.ID, issues[0].Field, issues[0].Message)
			}
		}

		runID, err = s.runs.Create(ctx, id, revision, res.Effective)
		if err != nil {
			return err
		}

		return s.store.SetRevisionInputs(ctx, id, revision, res.Effective)
	})
	if err != nil {
		return model.Run{}, err
	}

	return model.Run{
		RunID:      runID.String(),
		PipelineID: pipelineID,
		Revision:   revision,
		Status:     model.RunStatusCreated,
	}, nil
}

type ResolvedRun struct {
	Definition model.PipelineDefinition
	Resolved   map[string]model.Artifact
	Effective  map[string]string
	Contents   map[string]model.NodeContent
}

func ResolveRun(ctx context.Context, store RunStore, artifacts ArtifactStore, id uuid.UUID, revision int32, inputs map[string]string) (ResolvedRun, error) {
	draft, ok, err := store.GetRevision(ctx, id, revision)
	if err != nil {
		return ResolvedRun{}, err
	}
	if !ok {
		return ResolvedRun{}, ErrPipelineNotFound
	}
	res := ResolvedRun{Definition: draft.Definition}
	var contentNodes []string
	for _, node := range res.Definition.Nodes {
		if name, dataType, found := node.UnsupportedPort(); found {
			return ResolvedRun{}, fmt.Errorf("%w: node %q port %q has unsupported type %q", ErrInvalidPipeline, node.ID, name, dataType)
		}
		switch node.Type {
		case types.Python:
			contentNodes = append(contentNodes, node.ID)
		case types.ValueInput:
			if _, err := node.ValueOutput(); err != nil {
				return ResolvedRun{}, fmt.Errorf("%w: node %q: %v", ErrInvalidPipeline, node.ID, err)
			}
		}
	}

	names, err := inputNames(res.Definition)
	if err != nil {
		return ResolvedRun{}, err
	}

	saved, err := store.GetRevisionInputs(ctx, id, revision)
	if err != nil {
		return ResolvedRun{}, err
	}

	res.Resolved = make(map[string]model.Artifact, len(names))
	res.Effective = make(map[string]string, len(names))
	for _, name := range names {
		raw, ok := inputs[name]
		if !ok {
			raw, ok = saved[name]
		}
		if !ok {
			return ResolvedRun{}, fmt.Errorf("%w: %s", ErrMissingInput, name)
		}
		artifactID, err := uuid.Parse(raw)
		if err != nil {
			return ResolvedRun{}, fmt.Errorf("%w: %s", ErrInvalidInput, name)
		}
		artifact, ok, err := artifacts.GetArtifact(ctx, artifactID)
		if err != nil {
			return ResolvedRun{}, err
		}
		if !ok {
			return ResolvedRun{}, fmt.Errorf("%w: %s", ErrArtifactNotFound, raw)
		}
		res.Resolved[name] = artifact
		res.Effective[name] = raw
	}

	res.Contents = make(map[string]model.NodeContent, len(contentNodes))
	for _, nodeID := range contentNodes {
		content, ok, err := store.GetNodeContent(ctx, id, nodeID)
		if err != nil {
			return ResolvedRun{}, err
		}
		if !ok {
			return ResolvedRun{}, fmt.Errorf("%w: %s", ErrNodeContentNotFound, nodeID)
		}
		res.Contents[nodeID] = content
	}

	return res, nil
}

func inputNames(def model.PipelineDefinition) ([]string, error) {
	var names []string
	for _, node := range def.Nodes {
		if node.Type != types.FileInput {
			continue
		}
		name, ok := node.Config["inputName"].(string)
		if !ok {
			return nil, fmt.Errorf("node %q has no inputName config", node.ID)
		}
		if !slices.Contains(names, name) {
			names = append(names, name)
		}
	}
	return names, nil
}
