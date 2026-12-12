package statusSvc

import (
	"context"
	"testing"
	"time"

	"github.com/google/uuid"

	"github.com/AnarCom/p-graph/internal/broadcast"
	"github.com/AnarCom/p-graph/internal/model"
	"github.com/AnarCom/p-graph/internal/storage/inmemory"
)

type fakeRunStore struct {
	snapshot model.RunSnapshot
	found    bool
	calls    int
}

func (s *fakeRunStore) GetSnapshot(_ context.Context, _ uuid.UUID) (model.RunSnapshot, bool, error) {
	s.calls++
	return s.snapshot, s.found, nil
}

type fakeTransactor struct{}

func (t *fakeTransactor) Do(ctx context.Context, fn func(ctx context.Context) error) error {
	return fn(ctx)
}

func newTestService(store *fakeRunStore) (*StatusService, *inmemory.Repository[uuid.UUID, RunState, StatusUpdate], *broadcast.Broadcaster[RunState]) {
	repository := inmemory.New[uuid.UUID, RunState, StatusUpdate]()
	broadcaster := broadcast.New[RunState]()
	return NewStatusService(store, &fakeTransactor{}, repository, broadcaster), repository, broadcaster
}

func receiveEvent(t *testing.T, events <-chan StreamEvent) StreamEvent {
	t.Helper()
	select {
	case event, ok := <-events:
		if !ok {
			t.Fatal("stream closed")
		}
		return event
	case <-time.After(time.Second):
		t.Fatal("timed out waiting for stream event")
		return StreamEvent{}
	}
}

func TestStreamSendsInitialFromMemory(t *testing.T) {
	runID := uuid.New()
	service, repository, _ := newTestService(&fakeRunStore{})
	storeTestSnapshot(t, repository, model.RunSnapshot{RunID: runID, Status: model.RunStatusRunning, UpdatedAt: time.Unix(100, 0)})

	events := service.Stream(context.Background(), runID)

	event := receiveEvent(t, events)
	if event.Err != nil || event.State.Status.RunStatus() != model.RunStatusRunning {
		t.Fatalf("event = %+v", event)
	}
}

func TestStreamHydratesOnce(t *testing.T) {
	runID := uuid.New()
	store := &fakeRunStore{
		found:    true,
		snapshot: model.RunSnapshot{RunID: runID, Status: model.RunStatusPending, UpdatedAt: time.Unix(100, 0)},
	}
	service, _, _ := newTestService(store)

	first := service.Stream(context.Background(), runID)
	if event := receiveEvent(t, first); event.State.Status.RunStatus() != model.RunStatusPending {
		t.Fatalf("event = %+v", event)
	}

	second := service.Stream(context.Background(), runID)
	receiveEvent(t, second)

	if store.calls != 1 {
		t.Fatalf("store calls = %d, want 1", store.calls)
	}
}

func TestStreamReportsRunNotFound(t *testing.T) {
	runID := uuid.New()
	service, _, _ := newTestService(&fakeRunStore{found: false})

	events := service.Stream(context.Background(), runID)

	event := receiveEvent(t, events)
	if event.State.Status.RunStatus() != "" || event.Err != ErrRunNotFound {
		t.Fatalf("event = %+v, want run not found", event)
	}
}

func TestStreamPumpsEvents(t *testing.T) {
	runID := uuid.New()
	service, repository, broadcaster := newTestService(&fakeRunStore{})
	storeTestSnapshot(t, repository, model.RunSnapshot{RunID: runID, Status: model.RunStatusRunning, UpdatedAt: time.Unix(100, 0)})

	events := service.Stream(context.Background(), runID)
	receiveEvent(t, events)

	run, applied, err := repository.Apply(t.Context(), runID, StatusUpdate{Event: model.StatusEvent{
		Status:    model.RunStatusSucceeded,
		UpdatedAt: time.Unix(200, 0),
	}})
	if err != nil || !applied {
		t.Fatalf("Apply: applied = %v, error = %v", applied, err)
	}
	broadcaster.Publish(runID, run)

	event := receiveEvent(t, events)
	if event.State.Status.RunStatus() != model.RunStatusSucceeded {
		t.Fatalf("event = %+v", event)
	}
}

func TestStreamClosesOnContextCancel(t *testing.T) {
	runID := uuid.New()
	service, repository, _ := newTestService(&fakeRunStore{})
	storeTestSnapshot(t, repository, model.RunSnapshot{RunID: runID, Status: model.RunStatusRunning, UpdatedAt: time.Unix(100, 0)})

	ctx, cancel := context.WithCancel(context.Background())
	events := service.Stream(ctx, runID)
	receiveEvent(t, events)
	cancel()

	select {
	case _, ok := <-events:
		if ok {
			t.Fatal("stream must be closed after context cancel")
		}
	case <-time.After(time.Second):
		t.Fatal("stream must close promptly after context cancel")
	}
}
