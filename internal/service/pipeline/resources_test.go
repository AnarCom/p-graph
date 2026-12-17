package pipelineSvc

import (
	"context"
	"errors"
	"testing"

	"github.com/AnarCom/p-graph/internal/model"
	resources "github.com/AnarCom/p-graph/internal/validation/resources"
	"github.com/google/uuid"
)

type resourceDraftStore struct {
	textDraftStore
	writes int
}

func (s *resourceDraftStore) GetNodeCatalog(context.Context, *string) (model.NodeCatalog, error) {
	return model.NodeCatalog{NodeTypes: []model.NodeTypeDefinition{{Type: "builtin.python", Version: 1, ConfigSchema: model.ConfigSchema{Type: "object", Properties: map[string]model.ConfigPropertySchema{}}}}}, nil
}
func (s *resourceDraftStore) UpsertDraft(context.Context, uuid.UUID, model.PipelineDraft) error {
	s.writes++
	return nil
}
func (s *resourceDraftStore) CreateRevision(context.Context, uuid.UUID, model.PipelineDraft) (int32, error) {
	s.writes++
	return 1, nil
}

func TestResourceValidationAtDraftBoundaries(t *testing.T) {
	store := &resourceDraftStore{textDraftStore: textDraftStore{draft: model.PipelineDraft{Definition: model.PipelineDefinition{Nodes: []model.PipelineNode{{ID: "py", Type: "builtin.python", TypeVersion: 1, Config: map[string]any{"cpu": 2}}}}}}}
	limits := resources.Limits{CPU: 1, RAM: "1Gi", VRAM: "0", DiskSpace: "1Gi"}
	service := NewPipelineService(store, store, nil, nil, limits)
	id := uuid.NewString()
	for _, action := range []struct {
		name string
		call func() error
	}{
		{"save", func() error { return service.SaveDraft(t.Context(), id, store.draft) }},
		{"publish", func() error { _, err := service.PublishDraft(t.Context(), id); return err }},
	} {
		t.Run(action.name, func(t *testing.T) {
			var invalid *InvalidDraftError
			if err := action.call(); !errors.As(err, &invalid) {
				t.Fatalf("got %v", err)
			}
			issue := invalid.Issues[0]
			if *issue.Location.NodeID != "py" || *issue.Location.ConfigPath != "/cpu" {
				t.Fatal(issue)
			}
		})
	}
	result, err := service.ValidateDraft(t.Context(), id)
	if err != nil || result.Valid || len(result.Issues) != 1 {
		t.Fatalf("%+v %v", result, err)
	}
	if store.writes != 0 {
		t.Fatal("persisted invalid resources")
	}
}
