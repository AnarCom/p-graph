package logsSvc

import (
	"context"
	"errors"
	"fmt"
	"io"
	"regexp"

	"github.com/google/uuid"

	"github.com/AnarCom/p-graph/internal/client/argo"
	s3Storage "github.com/AnarCom/p-graph/internal/storage/s3"
)

var (
	ErrRunNotFound      = errors.New("run not found")
	ErrNodeLogsNotFound = errors.New("node logs not found")
)

const podNodeType = "Pod"

var taskNameRe = regexp.MustCompile(`[^a-zA-Z0-9-]`)

type RunRegistry interface {
	GetWorkflowName(ctx context.Context, runID uuid.UUID) (string, bool, error)
}

type Transactor interface {
	Do(ctx context.Context, fn func(ctx context.Context) error) error
}

type LogService struct {
	runs    RunRegistry
	tx      Transactor
	argo    *argo.ArgoClient
	objects *s3Storage.ObjectStorage
}

func NewLogService(runs RunRegistry, tx Transactor, argoClient *argo.ArgoClient, objects *s3Storage.ObjectStorage) *LogService {
	return &LogService{runs: runs, tx: tx, argo: argoClient, objects: objects}
}

func (s *LogService) GetNodeLogs(ctx context.Context, runID, nodeID string) (string, error) {
	id, err := uuid.Parse(runID)
	if err != nil {
		return "", fmt.Errorf("%w: %s", ErrRunNotFound, runID)
	}

	var workflowName string
	err = s.tx.Do(ctx, func(ctx context.Context) error {
		name, ok, lookupErr := s.runs.GetWorkflowName(ctx, id)
		if lookupErr != nil {
			return lookupErr
		}
		if !ok {
			return fmt.Errorf("%w: %s", ErrRunNotFound, runID)
		}
		if name == "" {
			return fmt.Errorf("%w: %s", ErrNodeLogsNotFound, "run is not started yet")
		}
		workflowName = name
		return nil
	})
	if err != nil {
		return "", err
	}

	nodes, err := s.argo.GetWorkflow(ctx, workflowName)
	if errors.Is(err, argo.ErrWorkflowNotFound) {
		return "", fmt.Errorf("%w: %s", ErrRunNotFound, runID)
	}
	if err != nil {
		return "", err
	}

	task := taskNameRe.ReplaceAllString(nodeID, "-")
	node, ok := findPodNode(nodes, task)
	if !ok {
		return "", fmt.Errorf("%w: %s", ErrNodeLogsNotFound, nodeID)
	}

	key, ok := logsKey(node)
	if !ok {
		return "", fmt.Errorf("%w: %s", ErrNodeLogsNotFound, nodeID)
	}

	r, err := s.objects.Get(ctx, key)
	if err != nil {
		return "", err
	}
	defer r.Close()

	content, err := io.ReadAll(r)
	if err != nil {
		return "", fmt.Errorf("read logs: %w", err)
	}

	return string(content), nil
}

func findPodNode(nodes map[string]argo.WorkflowNode, task string) (argo.WorkflowNode, bool) {
	var found argo.WorkflowNode
	for _, node := range nodes {
		if node.Type != podNodeType || node.DisplayName != task {
			continue
		}
		if node.Attempt >= found.Attempt {
			found = node
		}
	}
	return found, found.DisplayName != ""
}

func logsKey(node argo.WorkflowNode) (string, bool) {
	if node.Outputs == nil {
		return "", false
	}
	for _, artifact := range node.Outputs.Artifacts {
		if artifact.Name == "main-logs" && artifact.S3 != nil && artifact.S3.Key != "" {
			return artifact.S3.Key, true
		}
	}
	return "", false
}
