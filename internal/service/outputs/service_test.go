package outputsSvc

import (
	"context"
	"encoding/base64"
	"errors"
	"io"
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/google/uuid"

	"github.com/AnarCom/p-graph/internal/client/argo"
	"github.com/AnarCom/p-graph/internal/model"
	"github.com/AnarCom/p-graph/internal/types"
)

func TestScalarRunOutputsComeFromArgo(t *testing.T) {
	const payload = `{"items":[false,null,0]}`
	encoded := base64.StdEncoding.EncodeToString([]byte(payload))
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		_, _ = io.WriteString(w, `{"status":{"nodes":{"pod":{"type":"Pod","displayName":"producer","phase":"Succeeded","outputs":{"parameters":[{"name":"count","value":"0"},{"name":"ready","value":"false"},{"name":"payload","value":"`+encoded+`"},{"name":"settings","value":"`+encoded+`"}],"artifacts":[{"name":"missing","s3":{"key":"unexpected-artifact"}}]}}}}}`)
	}))
	t.Cleanup(server.Close)
	store := scalarOutputStore{
		row: model.RunRow{WorkflowName: "test-workflow"},
		def: model.PipelineDefinition{
			Nodes: []model.PipelineNode{
				{ID: "producer", Type: types.Python, Outputs: []model.OutputPortDefinition{
					{Name: "count", DataType: "integer"}, {Name: "ready", DataType: "boolean"},
					{Name: "payload", DataType: "json"}, {Name: "settings", DataType: types.MultipartPort},
					{Name: "missing", DataType: "float"},
				}},
				{ID: "end", Type: types.End, Inputs: []model.InputPortDefinition{{Name: "count"}, {Name: "ready"}, {Name: "payload"}, {Name: "settings"}, {Name: "missing"}}},
			},
			Edges: []model.PipelineEdge{
				{Source: model.EdgeEndpoint{NodeID: "producer", Port: "count"}, Target: model.EdgeEndpoint{NodeID: "end", Port: "count"}},
				{Source: model.EdgeEndpoint{NodeID: "producer", Port: "ready"}, Target: model.EdgeEndpoint{NodeID: "end", Port: "ready"}},
				{Source: model.EdgeEndpoint{NodeID: "producer", Port: "payload"}, Target: model.EdgeEndpoint{NodeID: "end", Port: "payload"}},
				{Source: model.EdgeEndpoint{NodeID: "producer", Port: "settings"}, Target: model.EdgeEndpoint{NodeID: "end", Port: "settings"}},
				{Source: model.EdgeEndpoint{NodeID: "producer", Port: "missing"}, Target: model.EdgeEndpoint{NodeID: "end", Port: "missing"}},
			},
		},
	}
	service := NewOutputService(store, store, nil, store, argo.NewArgoClient(server.URL, "test"), nil, nil)
	runID := uuid.NewString()
	results, err := service.GetRunOutputs(t.Context(), runID)
	if err != nil || len(results.Outputs) != 5 {
		t.Fatalf("results = %+v, err = %v", results, err)
	}
	if results.Outputs[4].Status != "Error" {
		t.Fatalf("expected a missing parameter error, got %+v", results.Outputs[4])
	}
	if _, err := service.DownloadRunOutput(t.Context(), runID, "missing"); !errors.Is(err, ErrOutputNotFound) {
		t.Fatalf("expected a missing parameter error, got %v", err)
	}
	want := map[string]string{"count": "0", "ready": "false", "payload": payload, "settings": payload}
	for _, result := range results.Outputs[:4] {
		if result.Status != "Ready" {
			t.Fatalf("unexpected result status: %+v", result)
		}
		body, err := service.DownloadRunOutput(t.Context(), runID, result.Port)
		if err != nil {
			t.Fatal(err)
		}
		value, err := io.ReadAll(body)
		_ = body.Close()
		if err != nil || string(value) != want[result.Port] {
			t.Fatalf("%s = %q, err = %v", result.Port, value, err)
		}
	}
}

type scalarOutputStore struct {
	row model.RunRow
	def model.PipelineDefinition
}

func (s scalarOutputStore) Get(context.Context, uuid.UUID) (model.RunRow, bool, error) {
	return s.row, true, nil
}

func (s scalarOutputStore) GetRevision(context.Context, uuid.UUID, int32) (model.PipelineDraft, bool, error) {
	return model.PipelineDraft{Definition: s.def}, true, nil
}

func (scalarOutputStore) Do(ctx context.Context, fn func(context.Context) error) error {
	return fn(ctx)
}
