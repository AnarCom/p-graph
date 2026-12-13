package integration

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"mime/multipart"
	"net/http"
	"net/textproto"
	"os"
	"strings"
	"testing"
	"time"

	genapi "github.com/AnarCom/p-graph/internal/api/gen/apiserver"
	"github.com/AnarCom/p-graph/internal/types"
	"github.com/gorilla/websocket"
)

const (
	pythonNodeID = "python-transform"
	pythonPort   = "result"
	endPort      = "in"
)

func TestPipelineArtifactPythonEndToEnd(t *testing.T) {
	baseURL := strings.TrimRight(os.Getenv("PGRAPH_API_BASE_URL"), "/")
	if baseURL == "" {
		t.Fatal("set PGRAPH_API_BASE_URL to run against a cluster")
	}

	client, err := genapi.NewClientWithResponses(baseURL)
	if err != nil {
		t.Fatalf("create API client: %v", err)
	}

	ctx, cancel := context.WithTimeout(context.Background(), integrationTimeout())
	defer cancel()

	pipelineName := fmt.Sprintf("integration-%d", time.Now().UnixNano())
	createdPipeline, err := client.CreatePipelineWithResponse(ctx, genapi.CreatePipelineJSONRequestBody{Name: pipelineName})
	if err != nil {
		t.Fatalf("create pipeline: %v", err)
	}
	if createdPipeline.StatusCode() != http.StatusCreated || createdPipeline.JSON201 == nil {
		t.Fatalf("create pipeline: status %d, body %s", createdPipeline.StatusCode(), createdPipeline.GetBody())
	}
	pipelineID := createdPipeline.JSON201.PipelineId
	t.Cleanup(func() {
		cleanupCtx, cleanupCancel := context.WithTimeout(context.Background(), 15*time.Second)
		defer cleanupCancel()
		response, cleanupErr := client.DeletePipelineWithResponse(cleanupCtx, pipelineID)
		if cleanupErr != nil || response.StatusCode() != http.StatusNoContent {
			t.Errorf("cleanup pipeline %s: response=%v error=%v", pipelineID, response, cleanupErr)
		}
	})

	draft := genapi.PipelineDraft{
		Definition: genapi.PipelineDefinition{
			SchemaVersion:      "0.1",
			NodeCatalogVersion: "0.1",
			Inputs: map[string]genapi.PipelineInput{
				"sourceFile": {Type: "artifact.file", Title: "Input file", Required: true},
			},
			Nodes: []genapi.PipelineNode{
				{Id: "input-file", Type: types.FileInput, TypeVersion: 1, Config: map[string]interface{}{"inputName": "sourceFile"}},
				{
					Id: pythonNodeID, Type: types.Python, TypeVersion: 1,
					Config:  map[string]interface{}{},
					Inputs:  ptr([]genapi.InputPortDefinition{{Name: "file", Title: "File", DataType: "artifact.file", MinConnections: ptr(int32(1)), MaxConnections: ptr(int32(1))}}),
					Outputs: ptr([]genapi.OutputPortDefinition{{Name: pythonPort, Title: "Result file", DataType: "artifact.file"}}),
				},
				{Id: "end", Type: types.End, TypeVersion: 1, Config: map[string]interface{}{}, Inputs: ptr([]genapi.InputPortDefinition{{Name: endPort, Title: "Input", DataType: "any", MinConnections: ptr(int32(1)), MaxConnections: ptr(int32(1))}})},
			},
			Edges: []genapi.PipelineEdge{
				{Id: "edge-input-python", Source: genapi.EdgeEndpoint{NodeId: "input-file", Port: "file"}, Target: genapi.EdgeEndpoint{NodeId: pythonNodeID, Port: "file"}},
				{Id: "edge-python-end", Source: genapi.EdgeEndpoint{NodeId: pythonNodeID, Port: pythonPort}, Target: genapi.EdgeEndpoint{NodeId: "end", Port: endPort}},
			},
		},
	}

	saveDraft, err := client.SaveDraftWithResponse(ctx, pipelineID, draft)
	if err != nil {
		t.Fatalf("save pipeline draft: %v", err)
	}
	if saveDraft.StatusCode() != http.StatusNoContent {
		t.Fatalf("save pipeline draft: status %d, body %s", saveDraft.StatusCode(), saveDraft.GetBody())
	}

	code := "import os\n" +
		"from pathlib import Path\n" +
		"from node_files import inputs, outputs\n" +
		"assert not os.path.lexists('/var/run/secrets/kubernetes.io/serviceaccount/token'), 'Python must run without a Kubernetes token'\n" +
		"assert os.getuid() != 0, 'Python must run as a non-root user'\n" +
		"print('script running')\n" +
		"text = inputs['file'].read_text(encoding='utf-8')\n" +
		"result = outputs['result']\n" +
		"assert result == Path('/outputs/result')\n" +
		"result.write_text(text.upper(), encoding='utf-8')\n"
	scriptResponse, err := uploadNodeScript(ctx, client, pipelineID, code)
	if err != nil {
		t.Fatalf("upload Python code: %v", err)
	}
	if scriptResponse.StatusCode() != http.StatusNoContent {
		t.Fatalf("upload Python code: status %d, body %s", scriptResponse.StatusCode(), scriptResponse.GetBody())
	}

	validation, err := client.ValidateDraftWithResponse(ctx, pipelineID)
	if err != nil {
		t.Fatalf("validate pipeline draft: %v", err)
	}
	if validation.StatusCode() != http.StatusOK || validation.JSON200 == nil || !validation.JSON200.Valid {
		t.Fatalf("pipeline draft is invalid: status %d, result %+v", validation.StatusCode(), validation.JSON200)
	}

	published, err := client.PublishDraftWithResponse(ctx, pipelineID)
	if err != nil {
		t.Fatalf("publish pipeline draft: %v", err)
	}
	if published.StatusCode() != http.StatusOK || published.JSON200 == nil {
		t.Fatalf("publish pipeline draft: status %d, body %s", published.StatusCode(), published.GetBody())
	}

	folder, err := client.CreateFolderWithResponse(ctx, genapi.CreateFolderJSONRequestBody{Name: pipelineName})
	if err != nil {
		t.Fatalf("create artifact folder: %v", err)
	}
	if folder.StatusCode() != http.StatusOK || folder.JSON200 == nil {
		t.Fatalf("create artifact folder: status %d, body %s", folder.StatusCode(), folder.GetBody())
	}
	folderID := folder.JSON200.FolderId
	var artifactID string
	t.Cleanup(func() {
		cleanupCtx, cleanupCancel := context.WithTimeout(context.Background(), 15*time.Second)
		defer cleanupCancel()
		if artifactID != "" {
			response, cleanupErr := client.DeleteArtifactWithResponse(cleanupCtx, artifactID)
			if cleanupErr != nil || response.StatusCode() != http.StatusNoContent {
				t.Errorf("cleanup artifact %s: response=%v error=%v", artifactID, response, cleanupErr)
			}
		}
		response, cleanupErr := client.DeleteFolderWithResponse(cleanupCtx, folderID)
		if cleanupErr != nil || response.StatusCode() != http.StatusNoContent {
			t.Errorf("cleanup folder %s: response=%v error=%v", folderID, response, cleanupErr)
		}
	})

	artifactResponse, err := uploadArtifact(ctx, client, folderID)
	if err != nil {
		t.Fatalf("upload input artifact: %v", err)
	}
	if artifactResponse.StatusCode() != http.StatusOK || artifactResponse.JSON200 == nil {
		t.Fatalf("upload input artifact: status %d, body %s", artifactResponse.StatusCode(), artifactResponse.GetBody())
	}
	artifactID = artifactResponse.JSON200.ArtifactId
	inputDownload, err := client.DownloadArtifactWithResponse(ctx, artifactID)
	if err != nil {
		t.Fatalf("download uploaded input artifact: %v", err)
	}
	if inputDownload.StatusCode() != http.StatusOK || string(inputDownload.Body) != "hello world" {
		t.Fatalf("uploaded input artifact: status %d, content %q; want hello world", inputDownload.StatusCode(), string(inputDownload.Body))
	}

	inputs := map[string]string{"sourceFile": artifactID}
	runResponse, err := client.RunPipelineWithResponse(ctx, pipelineID, genapi.RunPipelineJSONRequestBody{Revision: published.JSON200.Revision, Inputs: &inputs})
	if err != nil {
		t.Fatalf("start pipeline run: %v", err)
	}
	if runResponse.StatusCode() != http.StatusOK || runResponse.JSON200 == nil {
		t.Fatalf("start pipeline run: status %d, body %s", runResponse.StatusCode(), runResponse.GetBody())
	}
	runID := runResponse.JSON200.RunId
	if runResponse.JSON200.Status != genapi.RunStatus("Created") {
		t.Fatalf("new run status = %q, want Created", runResponse.JSON200.Status)
	}

	waitForNodeCompletion(t, ctx, baseURL, runID, pythonNodeID)

	var outputs *genapi.RunOutputs
	lastStatus := genapi.RunOutputStatus("NotReady")
	for {
		response, requestErr := client.GetRunOutputsWithResponse(ctx, runID)
		if requestErr != nil {
			t.Fatalf("get run status: %v", requestErr)
		}
		if response.StatusCode() != http.StatusOK || response.JSON200 == nil {
			t.Fatalf("get run status: status %d, body %s", response.StatusCode(), response.GetBody())
		}
		outputs = response.JSON200
		for _, output := range outputs.Outputs {
			if output.Port != endPort {
				continue
			}
			lastStatus = output.Status
			switch output.Status {
			case "Ready":
				goto completed
			case "Error":
				t.Fatalf("pipeline output %q failed", endPort)
			}
		}
		select {
		case <-ctx.Done():
			t.Fatalf("timed out waiting for run %s; last output status %q", runID, lastStatus)
		case <-time.After(2 * time.Second):
		}
	}

completed:
	portStatus := ""
	for _, output := range outputs.Outputs {
		if output.Port == endPort {
			portStatus = string(output.Status)
			break
		}
	}
	if portStatus != "Ready" {
		t.Fatalf("end port %q status = %q, want Ready (outputs: %+v)", endPort, portStatus, outputs.Outputs)
	}

	logs, err := client.GetNodeLogsWithResponse(ctx, runID, pythonNodeID)
	if err != nil {
		t.Fatalf("get Python node logs: %v", err)
	}
	if logs.StatusCode() != http.StatusOK || !strings.Contains(string(logs.Body), "script running") {
		t.Fatalf("Python node log does not contain script output: status %d, body %q", logs.StatusCode(), string(logs.Body))
	}

	result, err := client.DownloadRunOutputWithResponse(ctx, runID, endPort)
	if err != nil {
		t.Fatalf("download pipeline output: %v", err)
	}
	if result.StatusCode() != http.StatusOK || string(result.Body) != "HELLO WORLD" {
		t.Fatalf("pipeline output: status %d, content %q; want HELLO WORLD", result.StatusCode(), string(result.Body))
	}
}

func waitForNodeCompletion(t *testing.T, ctx context.Context, baseURL, runID, nodeID string) {
	t.Helper()
	websocketURL := strings.Replace(baseURL, "https://", "wss://", 1)
	websocketURL = strings.Replace(websocketURL, "http://", "ws://", 1)
	websocketURL += "/runs/" + runID + "/status"

	conn, response, err := websocket.DefaultDialer.DialContext(ctx, websocketURL, http.Header{"Origin": []string{"http://localhost:5173"}})
	if err != nil {
		if response != nil {
			t.Fatalf("connect run status websocket: %v (HTTP status %s)", err, response.Status)
		}
		t.Fatalf("connect run status websocket: %v", err)
	}
	defer func() {
		if err := conn.Close(); err != nil {
			t.Errorf("close run status websocket: %v", err)
		}
	}()
	if deadline, ok := ctx.Deadline(); ok {
		if err := conn.SetReadDeadline(deadline); err != nil {
			t.Fatalf("set run status websocket deadline: %v", err)
		}
	}

	for {
		_, message, err := conn.ReadMessage()
		if err != nil {
			t.Fatalf("read run status frame: %v", err)
		}
		var snapshot struct {
			Status string `json:"status"`
			Nodes  []struct {
				NodeID string `json:"nodeId"`
				Status string `json:"status"`
			} `json:"nodes"`
		}
		if err := json.Unmarshal(message, &snapshot); err != nil {
			t.Fatalf("decode run status snapshot: %v", err)
		}
		nodeSucceeded := false
		for _, node := range snapshot.Nodes {
			if node.NodeID != nodeID {
				continue
			}
			switch node.Status {
			case "Succeeded":
				nodeSucceeded = true
			case "Failed", "Error", "Cancelled":
				t.Fatalf("Python node %q in run %s ended with status %q", nodeID, runID, node.Status)
			}
		}
		if snapshot.Status == "Failed" || snapshot.Status == "Error" || snapshot.Status == "Cancelled" {
			t.Fatalf("pipeline run %s ended with status %q before node %q completed", runID, snapshot.Status, nodeID)
		}
		if snapshot.Status == "Succeeded" && nodeSucceeded {
			return
		}
	}
}

func uploadArtifact(ctx context.Context, client *genapi.ClientWithResponses, folderID string) (*genapi.UploadArtifactClientResponse, error) {
	var body bytes.Buffer
	writer := multipart.NewWriter(&body)
	header := make(textproto.MIMEHeader)
	header.Set("Content-Disposition", `form-data; name="file"; filename="hello.txt"`)
	header.Set("Content-Type", "text/plain")
	part, err := writer.CreatePart(header)
	if err != nil {
		return nil, err
	}
	if _, err := part.Write([]byte("hello world")); err != nil {
		return nil, err
	}
	if err := writer.Close(); err != nil {
		return nil, err
	}
	return client.UploadArtifactWithBodyWithResponse(ctx, &genapi.UploadArtifactParams{FolderId: &folderID}, writer.FormDataContentType(), &body)
}

func uploadNodeScript(ctx context.Context, client *genapi.ClientWithResponses, pipelineID, content string) (*genapi.UploadNodeContentClientResponse, error) {
	var body bytes.Buffer
	writer := multipart.NewWriter(&body)
	header := make(textproto.MIMEHeader)
	header.Set("Content-Disposition", `form-data; name="file"; filename="script.py"`)
	header.Set("Content-Type", "text/x-python")
	part, err := writer.CreatePart(header)
	if err != nil {
		return nil, err
	}
	if _, err := part.Write([]byte(content)); err != nil {
		return nil, err
	}
	if err := writer.Close(); err != nil {
		return nil, err
	}
	return client.UploadNodeContentWithBodyWithResponse(ctx, pipelineID, pythonNodeID, writer.FormDataContentType(), &body)
}

func integrationTimeout() time.Duration {
	if raw := os.Getenv("PGRAPH_INTEGRATION_TIMEOUT"); raw != "" {
		if timeout, err := time.ParseDuration(raw); err == nil && timeout > 0 {
			return timeout
		}
	}
	return 5 * time.Minute
}

func ptr[T any](value T) *T { return &value }
