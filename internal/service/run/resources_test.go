package runSvc

import (
	"context"
	"errors"
	"testing"

	"github.com/AnarCom/p-graph/internal/model"
	resources "github.com/AnarCom/p-graph/internal/validation/resources"
	"github.com/google/uuid"
)

type resourceRunStore struct {
	RunStore
	creates int
}

func (s *resourceRunStore) GetRevision(context.Context, uuid.UUID, int32) (model.PipelineDraft, bool, error) {
	return model.PipelineDraft{Definition: model.PipelineDefinition{Nodes: []model.PipelineNode{{ID: "py", Type: "builtin.python", Config: map[string]any{"cpu": 2}}}}}, true, nil
}
func (s *resourceRunStore) GetRevisionInputs(context.Context, uuid.UUID, int32) (map[string]string, error) {
	return nil, nil
}
func (s *resourceRunStore) GetNodeContent(context.Context, uuid.UUID, string) (model.NodeContent, bool, error) {
	return model.NodeContent{}, true, nil
}
func (s *resourceRunStore) SetRevisionInputs(context.Context, uuid.UUID, int32, map[string]string) error {
	return nil
}
func (s *resourceRunStore) Create(context.Context, uuid.UUID, int32, map[string]string) (uuid.UUID, error) {
	s.creates++
	return uuid.New(), nil
}
func (s *resourceRunStore) Do(ctx context.Context, fn func(context.Context) error) error {
	return fn(ctx)
}

func TestRunRechecksCurrentResourceCapacity(t *testing.T) {
	store := &resourceRunStore{}
	limits := resources.Limits{CPU: 4, RAM: "4Gi", VRAM: "0", DiskSpace: "10Gi"}
	service := NewRunService(store, nil, store, store, limits)
	if _, err := service.CreateRun(t.Context(), uuid.NewString(), 1, nil); err != nil {
		t.Fatal(err)
	}
	limits.CPU = 1
	service = NewRunService(store, nil, store, store, limits)
	if _, err := service.CreateRun(t.Context(), uuid.NewString(), 1, nil); !errors.Is(err, ErrInvalidPipeline) {
		t.Fatalf("got %v", err)
	}
	if store.creates != 1 {
		t.Fatal("created run above reduced capacity")
	}
}
