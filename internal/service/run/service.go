package runSvc

import (
	"context"
	"fmt"
	"log"

	"github.com/google/uuid"

	"github.com/AnarCom/p-graph/internal/model"
)

type RunStore interface {
	GetRevision(ctx context.Context, pipelineID uuid.UUID, revision int32) (model.PipelineDraft, bool, error)
	GetRevisionInputs(ctx context.Context, pipelineID uuid.UUID, revision int32) (map[string]string, error)
	SetRevisionInputs(ctx context.Context, pipelineID uuid.UUID, revision int32, inputs map[string]string) error
	GetNodeCode(ctx context.Context, pipelineID uuid.UUID, nodeID string) (model.NodeCode, bool, error)
}

type ArtifactStore interface {
	GetArtifact(ctx context.Context, id uuid.UUID) (model.Artifact, bool, error)
}

type RunRegistry interface {
	Create(ctx context.Context, pipelineID uuid.UUID, revision int32, workflowName string, status model.RunStatus) (uuid.UUID, error)
}

type Transactor interface {
	Do(ctx context.Context, fn func(ctx context.Context) error) error
}

type RunService struct {
	store     RunStore
	artifacts ArtifactStore
	runs      RunRegistry
	tx        Transactor
	argo      WorkflowSubmitter
	s3        S3Source
}

func NewRunService(store RunStore, artifacts ArtifactStore, runs RunRegistry, tx Transactor, argo WorkflowSubmitter, s3 S3Source) *RunService {
	return &RunService{store: store, artifacts: artifacts, runs: runs, tx: tx, argo: argo, s3: s3}
}

func (s *RunService) RunPipeline(ctx context.Context, pipelineID string, revision int32, inputs map[string]string) (model.Run, error) {
	id, err := uuid.Parse(pipelineID)
	if err != nil {
		return model.Run{}, ErrPipelineNotFound
	}

	var definition model.PipelineDefinition
	var resolved map[string]model.Artifact
	var effective map[string]string
	var codes map[string]model.NodeCode

	err = s.tx.Do(ctx, func(ctx context.Context) error {
		draft, ok, err := s.store.GetRevision(ctx, id, revision)
		if err != nil {
			return err
		}
		if !ok {
			return ErrPipelineNotFound
		}
		definition = draft.Definition

		names, err := inputNames(definition)
		if err != nil {
			return err
		}

		saved, err := s.store.GetRevisionInputs(ctx, id, revision)
		if err != nil {
			return err
		}

		resolved = make(map[string]model.Artifact, len(names))
		effective = make(map[string]string, len(names))
		for _, name := range names {
			raw, ok := inputs[name]
			if !ok {
				raw, ok = saved[name]
			}
			if !ok {
				return fmt.Errorf("%w: %s", ErrMissingInput, name)
			}
			artifactID, err := uuid.Parse(raw)
			if err != nil {
				return fmt.Errorf("%w: %s", ErrInvalidInput, name)
			}
			artifact, ok, err := s.artifacts.GetArtifact(ctx, artifactID)
			if err != nil {
				return err
			}
			if !ok {
				return fmt.Errorf("%w: %s", ErrArtifactNotFound, raw)
			}
			resolved[name] = artifact
			effective[name] = raw
		}

		codes = make(map[string]model.NodeCode)
		for _, node := range definition.Nodes {
			if node.Type != nodeTypePython {
				continue
			}
			code, ok, err := s.store.GetNodeCode(ctx, id, node.ID)
			if err != nil {
				return err
			}
			if !ok {
				return fmt.Errorf("%w: %s", ErrNodeCodeNotFound, node.ID)
			}
			codes[node.ID] = code
		}
		return nil
	})
	if err != nil {
		return model.Run{}, err
	}

	workflow, err := buildWorkflow(definition, pipelineID, revision, resolved, codes, s.s3)
	if err != nil {
		return model.Run{}, err
	}

	name, err := s.argo.SubmitWorkflow(ctx, workflow)
	if err != nil {
		return model.Run{}, err
	}

	var runID uuid.UUID
	err = s.tx.Do(ctx, func(ctx context.Context) error {
		var createErr error
		runID, createErr = s.runs.Create(ctx, id, revision, name, model.RunStatusScheduled)
		return createErr
	})
	if err != nil {
		return model.Run{}, err
	}

	err = s.tx.Do(ctx, func(ctx context.Context) error {
		return s.store.SetRevisionInputs(ctx, id, revision, effective)
	})
	if err != nil {
		log.Printf("run service: save revision inputs %s/%d: %v", pipelineID, revision, err)
	}

	return model.Run{
		RunID:      runID.String(),
		PipelineID: pipelineID,
		Revision:   revision,
		Status:     model.RunStatusScheduled,
	}, nil
}
