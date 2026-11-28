package outputsSvc

import (
	"archive/tar"
	"bytes"
	"compress/gzip"
	"context"
	"errors"
	"fmt"
	"io"
	"regexp"

	"github.com/google/uuid"

	"github.com/AnarCom/p-graph/internal/client/argo"
	"github.com/AnarCom/p-graph/internal/model"
	s3Storage "github.com/AnarCom/p-graph/internal/storage/s3"
)

var (
	ErrRunNotFound    = errors.New("run not found")
	ErrOutputNotFound = errors.New("run output not found")
)

const (
	nodeTypeFileInput = "builtin.file-input"
	nodeTypeTextInput = "builtin.text-input"
	nodeTypePython    = "builtin.python"
	nodeTypeEnd       = "builtin.end"
)

var taskNameRe = regexp.MustCompile(`[^a-zA-Z0-9-]`)

type RunRegistry interface {
	Get(ctx context.Context, runID uuid.UUID) (model.RunRow, bool, error)
}

type PipelineStore interface {
	GetRevision(ctx context.Context, pipelineID uuid.UUID, revision int32) (model.PipelineDraft, bool, error)
	GetNodeContent(ctx context.Context, pipelineID uuid.UUID, nodeID string) (model.NodeContent, bool, error)
}

type ArtifactStore interface {
	GetArtifact(ctx context.Context, id uuid.UUID) (model.Artifact, bool, error)
}

type Transactor interface {
	Do(ctx context.Context, fn func(ctx context.Context) error) error
}

type Output struct {
	Port   string
	Status string
}

type RunOutputs struct {
	Status  string
	Outputs []Output
}

type OutputService struct {
	runs      RunRegistry
	pipelines PipelineStore
	artifacts ArtifactStore
	tx        Transactor
	argo      *argo.ArgoClient
	inputs    *s3Storage.ObjectStorage
	outputs   *s3Storage.ObjectStorage
}

func NewOutputService(runs RunRegistry, pipelines PipelineStore, artifacts ArtifactStore, tx Transactor, argoClient *argo.ArgoClient, inputs *s3Storage.ObjectStorage, outputs *s3Storage.ObjectStorage) *OutputService {
	return &OutputService{
		runs:      runs,
		pipelines: pipelines,
		artifacts: artifacts,
		tx:        tx,
		argo:      argoClient,
		inputs:    inputs,
		outputs:   outputs,
	}
}

func (s *OutputService) GetRunOutputs(ctx context.Context, runID string) (RunOutputs, error) {
	row, def, _, err := s.collect(ctx, runID)
	if err != nil {
		return RunOutputs{}, err
	}

	result := RunOutputs{Status: string(row.Status)}

	var wf *argo.WorkflowStatus
	if row.WorkflowName != "" {
		status, err := s.argo.GetWorkflow(ctx, row.WorkflowName)
		if errors.Is(err, argo.ErrWorkflowNotFound) {
			return RunOutputs{}, fmt.Errorf("%w: %s", ErrRunNotFound, runID)
		}
		if err != nil {
			return RunOutputs{}, err
		}
		wf = &status
		if wf.Phase != "" {
			result.Status = wf.Phase
		}
	}

	end := findEndNode(def)
	if end == nil {
		return result, nil
	}

	result.Outputs = make([]Output, 0, len(end.Inputs))
	for _, port := range end.Inputs {
		out := Output{Port: port.Name, Status: string(row.Status)}
		if _, src, ok := findEdgeInto(def, end.ID, port.Name); ok {
			out.Status = sourceStatus(string(row.Status), wf, src)
		}
		result.Outputs = append(result.Outputs, out)
	}

	return result, nil
}

func (s *OutputService) DownloadRunOutput(ctx context.Context, runID, port string) (io.ReadCloser, error) {
	row, def, resolved, err := s.collect(ctx, runID)
	if err != nil {
		return nil, err
	}
	if row.WorkflowName == "" {
		return nil, fmt.Errorf("%w: %s", ErrOutputNotFound, "run is not started yet")
	}

	wf, err := s.argo.GetWorkflow(ctx, row.WorkflowName)
	if errors.Is(err, argo.ErrWorkflowNotFound) {
		return nil, fmt.Errorf("%w: %s", ErrRunNotFound, runID)
	}
	if err != nil {
		return nil, err
	}

	end := findEndNode(def)
	if end == nil {
		return nil, fmt.Errorf("%w: %s", ErrOutputNotFound, port)
	}
	edge, src, ok := findEdgeInto(def, end.ID, port)
	if !ok {
		return nil, fmt.Errorf("%w: %s", ErrOutputNotFound, port)
	}

	switch src.Type {
	case nodeTypePython:
		node, ok := argo.FindPodNode(wf.Nodes, taskName(src.ID))
		if !ok || node.Phase != "Succeeded" {
			return nil, fmt.Errorf("%w: %s", ErrOutputNotFound, "output is not ready yet")
		}
		key, ok := artifactKey(node, edge.Source.Port)
		if !ok {
			return nil, fmt.Errorf("%w: %s", ErrOutputNotFound, "output artifact not found")
		}
		return s.getOutput(ctx, key)
	case nodeTypeFileInput:
		name, ok := src.Config["inputName"].(string)
		if !ok {
			return nil, fmt.Errorf("%w: %s", ErrOutputNotFound, "source node has no inputName config")
		}
		artifact, ok := resolved[name]
		if !ok {
			return nil, fmt.Errorf("%w: %s", ErrOutputNotFound, "source artifact not found")
		}
		return s.inputs.Get(ctx, artifact.S3Key)
	case nodeTypeTextInput:
		content, ok, err := s.pipelines.GetNodeContent(ctx, row.PipelineID, src.ID)
		if err != nil {
			return nil, err
		}
		if !ok {
			return nil, fmt.Errorf("%w: %s", ErrOutputNotFound, "source node has no content")
		}
		return s.inputs.Get(ctx, content.S3Key)
	default:
		return nil, fmt.Errorf("%w: unsupported source %q", ErrOutputNotFound, src.Type)
	}
}

func (s *OutputService) getOutput(ctx context.Context, key string) (io.ReadCloser, error) {
	r, err := s.outputs.Get(ctx, key)
	if err != nil {
		return nil, err
	}
	defer r.Close()

	raw, err := io.ReadAll(r)
	if err != nil {
		return nil, fmt.Errorf("read output artifact: %w", err)
	}
	if len(raw) < 2 || raw[0] != 0x1f || raw[1] != 0x8b {
		return io.NopCloser(bytes.NewReader(raw)), nil
	}

	content, err := extractArtifact(raw)
	if err != nil {
		return nil, fmt.Errorf("%w: %v", ErrOutputNotFound, err)
	}
	return io.NopCloser(bytes.NewReader(content)), nil
}

func extractArtifact(raw []byte) ([]byte, error) {
	gz, err := gzip.NewReader(bytes.NewReader(raw))
	if err != nil {
		return nil, err
	}
	defer gz.Close()

	tr := tar.NewReader(gz)
	for {
		hdr, err := tr.Next()
		if err == io.EOF {
			return nil, fmt.Errorf("artifact archive has no files")
		}
		if err != nil {
			return nil, err
		}
		if hdr.Typeflag == tar.TypeDir {
			continue
		}
		return io.ReadAll(tr)
	}
}

func (s *OutputService) collect(ctx context.Context, runID string) (model.RunRow, model.PipelineDefinition, map[string]model.Artifact, error) {
	id, err := uuid.Parse(runID)
	if err != nil {
		return model.RunRow{}, model.PipelineDefinition{}, nil, fmt.Errorf("%w: %s", ErrRunNotFound, runID)
	}

	var row model.RunRow
	var def model.PipelineDefinition
	resolved := make(map[string]model.Artifact)
	err = s.tx.Do(ctx, func(ctx context.Context) error {
		r, ok, err := s.runs.Get(ctx, id)
		if err != nil {
			return err
		}
		if !ok {
			return fmt.Errorf("%w: %s", ErrRunNotFound, runID)
		}
		row = r

		draft, ok, err := s.pipelines.GetRevision(ctx, row.PipelineID, row.Revision)
		if err != nil {
			return err
		}
		if !ok {
			return fmt.Errorf("%w: %s", ErrRunNotFound, runID)
		}
		def = draft.Definition

		end := findEndNode(def)
		if end == nil {
			return nil
		}
		for _, edge := range def.Edges {
			if edge.Target.NodeID != end.ID {
				continue
			}
			src := findNode(def, edge.Source.NodeID)
			if src == nil || src.Type != nodeTypeFileInput {
				continue
			}
			name, ok := src.Config["inputName"].(string)
			if !ok {
				continue
			}
			if _, done := resolved[name]; done {
				continue
			}
			raw, ok := row.Inputs[name]
			if !ok {
				continue
			}
			artifactID, err := uuid.Parse(raw)
			if err != nil {
				return fmt.Errorf("run input %q is not an artifact id", name)
			}
			artifact, ok, err := s.artifacts.GetArtifact(ctx, artifactID)
			if err != nil {
				return err
			}
			if !ok {
				return fmt.Errorf("run input %q references missing artifact %s", name, raw)
			}
			resolved[name] = artifact
		}
		return nil
	})
	if err != nil {
		return model.RunRow{}, model.PipelineDefinition{}, nil, err
	}
	return row, def, resolved, nil
}

func sourceStatus(runStatus string, wf *argo.WorkflowStatus, src *model.PipelineNode) string {
	if wf == nil {
		return runStatus
	}
	switch src.Type {
	case nodeTypePython:
		node, ok := argo.FindPodNode(wf.Nodes, taskName(src.ID))
		if !ok {
			return "Pending"
		}
		return node.Phase
	case nodeTypeFileInput, nodeTypeTextInput:
		return "Succeeded"
	default:
		return runStatus
	}
}

func artifactKey(node argo.WorkflowNode, name string) (string, bool) {
	if node.Outputs == nil {
		return "", false
	}
	for _, artifact := range node.Outputs.Artifacts {
		if artifact.Name == name && artifact.S3 != nil && artifact.S3.Key != "" {
			return artifact.S3.Key, true
		}
	}
	return "", false
}

func taskName(nodeID string) string {
	return taskNameRe.ReplaceAllString(nodeID, "-")
}

func findEndNode(def model.PipelineDefinition) *model.PipelineNode {
	for i := range def.Nodes {
		if def.Nodes[i].Type == nodeTypeEnd {
			return &def.Nodes[i]
		}
	}
	return nil
}

func findNode(def model.PipelineDefinition, nodeID string) *model.PipelineNode {
	for i := range def.Nodes {
		if def.Nodes[i].ID == nodeID {
			return &def.Nodes[i]
		}
	}
	return nil
}

func findEdgeInto(def model.PipelineDefinition, endID, port string) (model.PipelineEdge, *model.PipelineNode, bool) {
	for _, edge := range def.Edges {
		if edge.Target.NodeID != endID || edge.Target.Port != port {
			continue
		}
		return edge, findNode(def, edge.Source.NodeID), true
	}
	return model.PipelineEdge{}, nil, false
}
