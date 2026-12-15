package pipelineSvc

import (
	"context"
	"io"
	"testing"

	"github.com/google/uuid"

	"github.com/AnarCom/p-graph/internal/model"
	"github.com/AnarCom/p-graph/internal/types"
)

func TestPublishDraftStoresSingleTextValue(t *testing.T) {
	const text = " Привет\n{{workflow.name}}\n"
	pipelineID := uuid.New()
	store := textDraftStore{
		draft: model.PipelineDraft{Definition: model.PipelineDefinition{
			Nodes: []model.PipelineNode{{
				ID: "input", Type: types.ValueInput,
				Config: map[string]any{"values": []any{map[string]any{
					"name": "message", "title": "Сообщение", "dataType": "text", "value": text,
				}}},
			}},
			Edges: []model.PipelineEdge{{Source: model.EdgeEndpoint{NodeID: "input", Port: types.ValuePort}}},
		}},
	}
	storage := &textInputStorage{}
	service := NewPipelineService(store, store, nil, storage)
	revision, err := service.PublishDraft(t.Context(), pipelineID.String())
	if err != nil || revision != 1 {
		t.Fatalf("publish returned revision %d, error %v", revision, err)
	}
	wantKey := (model.ValueOutput{Value: text}).TextKey(pipelineID.String())
	if storage.key != wantKey || storage.body != text || storage.mediaType != "text/plain" {
		t.Fatalf("unexpected stored value: %+v", storage)
	}
}

type textDraftStore struct {
	PipelineStore
	draft model.PipelineDraft
}

func (s textDraftStore) GetDraft(context.Context, uuid.UUID) (model.PipelineDraft, bool, error) {
	return s.draft, true, nil
}

func (textDraftStore) CreateRevision(context.Context, uuid.UUID, model.PipelineDraft) (int32, error) {
	return 1, nil
}

func (textDraftStore) DeleteDraft(context.Context, uuid.UUID) error {
	return nil
}

func (textDraftStore) Do(ctx context.Context, fn func(context.Context) error) error {
	return fn(ctx)
}

type textInputStorage struct {
	ObjectStorage
	key       string
	mediaType string
	body      string
}

func (s *textInputStorage) Put(_ context.Context, key, mediaType string, reader io.Reader, _ int64) error {
	body, err := io.ReadAll(reader)
	s.key, s.mediaType, s.body = key, mediaType, string(body)
	return err
}
