package argo

import (
	"bytes"
	"context"
	"crypto/tls"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
)

var ErrWorkflowNotFound = errors.New("workflow not found")

type ArgoClient struct {
	serverURL string
	namespace string
	http      *http.Client
}

func NewArgoClient(serverURL, namespace string) *ArgoClient {
	return &ArgoClient{
		serverURL: serverURL,
		namespace: namespace,
		http: &http.Client{
			Transport: &http.Transport{
				TLSClientConfig: &tls.Config{InsecureSkipVerify: true},
			},
		},
	}
}

type submitRequest struct {
	Namespace string          `json:"namespace"`
	Workflow  json.RawMessage `json:"workflow"`
}

type submitResponse struct {
	Metadata struct {
		Name string `json:"name"`
	} `json:"metadata"`
}

type WorkflowNode struct {
	DisplayName string       `json:"displayName"`
	Type        string       `json:"type"`
	Phase       string       `json:"phase"`
	Attempt     int32        `json:"attempt"`
	Outputs     *nodeOutputs `json:"outputs,omitempty"`
}

type nodeOutputs struct {
	Artifacts  []nodeArtifact  `json:"artifacts"`
	Parameters []nodeParameter `json:"parameters"`
}
type nodeParameter struct {
	Name  string  `json:"name"`
	Value *string `json:"value"`
}

type nodeArtifact struct {
	Name string `json:"name"`
	S3   *s3Ref `json:"s3,omitempty"`
}

type s3Ref struct {
	Key string `json:"key"`
}

func (node WorkflowNode) OutputParameter(name string) (string, bool) {
	if node.Outputs != nil {
		for _, param := range node.Outputs.Parameters {
			if param.Name == name && param.Value != nil {
				return *param.Value, true
			}
		}
	}
	return "", false
}

type WorkflowStatus struct {
	Phase string
	Nodes map[string]WorkflowNode
}

type getWorkflowResponse struct {
	Status struct {
		Phase string                  `json:"phase"`
		Nodes map[string]WorkflowNode `json:"nodes"`
	} `json:"status"`
}

func (c *ArgoClient) GetWorkflow(ctx context.Context, name string) (WorkflowStatus, error) {
	url := fmt.Sprintf("%s/api/v1/workflows/%s/%s", c.serverURL, c.namespace, name)
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, url, nil)
	if err != nil {
		return WorkflowStatus{}, fmt.Errorf("build request: %w", err)
	}

	resp, err := c.http.Do(req)
	if err != nil {
		return WorkflowStatus{}, fmt.Errorf("do request: %w", err)
	}
	defer resp.Body.Close()

	switch resp.StatusCode {
	case http.StatusOK:
	case http.StatusNotFound:
		return WorkflowStatus{}, ErrWorkflowNotFound
	default:
		return WorkflowStatus{}, fmt.Errorf("unexpected status: %d", resp.StatusCode)
	}

	var out getWorkflowResponse
	if err := json.NewDecoder(resp.Body).Decode(&out); err != nil {
		return WorkflowStatus{}, fmt.Errorf("decode response: %w", err)
	}

	return WorkflowStatus{Phase: out.Status.Phase, Nodes: out.Status.Nodes}, nil
}

func (c *ArgoClient) StopWorkflow(ctx context.Context, name, message string) error {
	body, err := json.Marshal(map[string]string{"message": message})
	if err != nil {
		return err
	}
	url := fmt.Sprintf("%s/api/v1/workflows/%s/%s/stop", c.serverURL, c.namespace, name)
	req, err := http.NewRequestWithContext(ctx, http.MethodPut, url, bytes.NewReader(body))
	if err != nil {
		return fmt.Errorf("build stop request: %w", err)
	}
	req.Header.Set("Content-Type", "application/json")
	resp, err := c.http.Do(req)
	if err != nil {
		return fmt.Errorf("stop workflow: %w", err)
	}
	defer resp.Body.Close()
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		return fmt.Errorf("unexpected stop status: %d", resp.StatusCode)
	}
	return nil
}

const PodNodeType = "Pod"

func FindPodNode(nodes map[string]WorkflowNode, task string) (WorkflowNode, bool) {
	var found WorkflowNode
	for _, node := range nodes {
		if node.Type != PodNodeType || node.DisplayName != task {
			continue
		}
		if node.Attempt >= found.Attempt {
			found = node
		}
	}
	return found, found.DisplayName != ""
}

func (c *ArgoClient) SubmitWorkflow(ctx context.Context, workflow json.RawMessage) (string, error) {
	body, err := json.Marshal(submitRequest{
		Namespace: c.namespace,
		Workflow:  workflow,
	})
	if err != nil {
		return "", fmt.Errorf("marshal workflow: %w", err)
	}

	url := fmt.Sprintf("%s/api/v1/workflows/%s", c.serverURL, c.namespace)
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, url, bytes.NewReader(body))
	if err != nil {
		return "", fmt.Errorf("build request: %w", err)
	}
	req.Header.Set("Content-Type", "application/json")

	resp, err := c.http.Do(req)
	if err != nil {
		return "", fmt.Errorf("do request: %w", err)
	}
	defer resp.Body.Close()

	if resp.StatusCode != http.StatusOK {
		return "", fmt.Errorf("unexpected status: %d", resp.StatusCode)
	}

	var out submitResponse
	if err := json.NewDecoder(resp.Body).Decode(&out); err != nil {
		return "", fmt.Errorf("decode response: %w", err)
	}
	if out.Metadata.Name == "" {
		return "", fmt.Errorf("empty workflow name in response")
	}

	return out.Metadata.Name, nil
}
