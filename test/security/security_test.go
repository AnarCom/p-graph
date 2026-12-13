package security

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
	pythonNodeID = "python-security-probe"
	probePath    = "security_test.py"
)

func TestUserPythonCodeCannotEscalate(t *testing.T) {
	baseURL := strings.TrimRight(os.Getenv("PGRAPH_API_BASE_URL"), "/")
	if baseURL == "" {
		t.Fatal("set PGRAPH_API_BASE_URL to run against a cluster")
	}

	client, err := genapi.NewClientWithResponses(baseURL)
	if err != nil {
		t.Fatalf("create API client: %v", err)
	}

	ctx, cancel := context.WithTimeout(context.Background(), securityTimeout())
	defer cancel()

	pipelineName := fmt.Sprintf("security-%d", time.Now().UnixNano())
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
			Nodes: []genapi.PipelineNode{
				{
					Id: pythonNodeID, Type: types.Python, TypeVersion: 1,
					Config: map[string]interface{}{"requirements": []interface{}{"pytest==8.3.5"}},
				},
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

	code, err := os.ReadFile(probePath)
	if err != nil {
		t.Fatalf("read security tests %s: %v", probePath, err)
	}
	scriptResponse, err := uploadNodeScript(ctx, client, pipelineID, pythonNodeID, string(code))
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

	inputs := map[string]string{}
	runResponse, err := client.RunPipelineWithResponse(ctx, pipelineID, genapi.RunPipelineJSONRequestBody{Revision: published.JSON200.Revision, Inputs: &inputs})
	if err != nil {
		t.Fatalf("start pipeline run: %v", err)
	}
	if runResponse.StatusCode() != http.StatusOK || runResponse.JSON200 == nil {
		t.Fatalf("start pipeline run: status %d, body %s", runResponse.StatusCode(), runResponse.GetBody())
	}
	runID := runResponse.JSON200.RunId

	waitForNodeCompletion(t, ctx, client, baseURL, runID, pythonNodeID)
	dumpNodeLogs(t, client, runID, pythonNodeID)
}

func dumpNodeLogs(t *testing.T, client *genapi.ClientWithResponses, runID, nodeID string) {
	t.Helper()
	logCtx, cancel := context.WithTimeout(context.Background(), 15*time.Second)
	defer cancel()
	logs, err := client.GetNodeLogsWithResponse(logCtx, runID, nodeID)
	if err != nil || logs.StatusCode() != http.StatusOK {
		t.Errorf("get Python node logs: response=%v error=%v", logs, err)
		return
	}
	t.Logf("security probe output:\n%s", string(logs.Body))
}

func waitForNodeCompletion(t *testing.T, ctx context.Context, client *genapi.ClientWithResponses, baseURL, runID, nodeID string) {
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
				dumpNodeLogs(t, client, runID, nodeID)
				t.Fatalf("Python node %q in run %s ended with status %q", nodeID, runID, node.Status)
			}
		}
		if snapshot.Status == "Failed" || snapshot.Status == "Error" || snapshot.Status == "Cancelled" {
			dumpNodeLogs(t, client, runID, nodeID)
			t.Fatalf("pipeline run %s ended with status %q before node %q completed", runID, snapshot.Status, nodeID)
		}
		if snapshot.Status == "Succeeded" && nodeSucceeded {
			return
		}
	}
}

func uploadNodeScript(ctx context.Context, client *genapi.ClientWithResponses, pipelineID, nodeID, content string) (*genapi.UploadNodeContentClientResponse, error) {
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
	return client.UploadNodeContentWithBodyWithResponse(ctx, pipelineID, nodeID, writer.FormDataContentType(), &body)
}

func securityTimeout() time.Duration {
	if raw := os.Getenv("PGRAPH_SECURITY_TIMEOUT"); raw != "" {
		if timeout, err := time.ParseDuration(raw); err == nil && timeout > 0 {
			return timeout
		}
	}
	return 5 * time.Minute
}
