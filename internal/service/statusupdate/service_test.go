package statusupdate

import (
	"context"
	"errors"
	"testing"

	"github.com/AnarCom/p-graph/internal/model"
	"github.com/google/uuid"
)

type eventLog struct {
	events []string
}

func (l *eventLog) add(event string) {
	l.events = append(l.events, event)
}

type fakeRunStore struct {
	log    *eventLog
	status model.RunStatus
	err    error
}

func (s *fakeRunStore) UpdateStatus(_ context.Context, _ uuid.UUID, status model.RunStatus) error {
	if s.err != nil {
		return s.err
	}
	s.status = status
	s.log.add("store:run")
	return nil
}

type fakeOperationStore struct {
	log     *eventLog
	created map[string]model.RunStatus
	updated map[string]model.RunStatus
	err     error
}

func newFakeOperationStore(log *eventLog) *fakeOperationStore {
	return &fakeOperationStore{log: log, created: map[string]model.RunStatus{}, updated: map[string]model.RunStatus{}}
}

func (s *fakeOperationStore) Create(_ context.Context, _ uuid.UUID, nodeID string, status model.RunStatus) error {
	if s.err != nil {
		return s.err
	}
	s.created[nodeID] = status
	s.log.add("store:node")
	return nil
}

func (s *fakeOperationStore) UpdateStatus(_ context.Context, _ uuid.UUID, nodeID string, status model.RunStatus) error {
	if s.err != nil {
		return s.err
	}
	s.updated[nodeID] = status
	s.log.add("store:node")
	return nil
}

type fakeTransactor struct {
	log *eventLog
}

func (t *fakeTransactor) Do(ctx context.Context, fn func(ctx context.Context) error) error {
	t.log.add("tx-begin")
	if err := fn(ctx); err != nil {
		t.log.add("tx-rollback")
		return err
	}
	t.log.add("tx-commit")
	return nil
}

type fakePublisher struct {
	log *eventLog
	err error
}

func (p *fakePublisher) PublishRunStatus(_ context.Context, runID string, status model.RunStatus) error {
	p.log.add("publish:run:" + runID + ":" + string(status))
	return p.err
}

func (p *fakePublisher) PublishNodeStatus(_ context.Context, runID, nodeID string, status model.RunStatus) error {
	p.log.add("publish:node:" + runID + ":" + nodeID + ":" + string(status))
	return p.err
}

func newService(t *testing.T, pubErr error) (*StatusUpdateService, *fakeRunStore, *fakeOperationStore, *fakePublisher, *eventLog) {
	t.Helper()
	log := &eventLog{}
	runs := &fakeRunStore{log: log}
	operations := newFakeOperationStore(log)
	tx := &fakeTransactor{log: log}
	pub := &fakePublisher{log: log, err: pubErr}
	return NewStatusUpdateService(runs, operations, tx, pub), runs, operations, pub, log
}

func requireLast(t *testing.T, log *eventLog, want string) {
	t.Helper()
	if len(log.events) == 0 {
		t.Fatalf("no events recorded, want last = %q", want)
	}
	got := log.events[len(log.events)-1]
	if got != want {
		t.Fatalf("last event = %q, want %q (full log: %v)", got, want, log.events)
	}
}

func TestRunWritesThenPublishes(t *testing.T) {
	runID := uuid.NewString()
	svc, runs, _, _, log := newService(t, nil)

	if err := svc.Run(context.Background(), runID, model.RunStatusRunning); err != nil {
		t.Fatalf("Run: %v", err)
	}
	if runs.status != model.RunStatusRunning {
		t.Fatalf("run status = %q, want %q", runs.status, model.RunStatusRunning)
	}
	requireLast(t, log, "publish:run:"+runID+":Running")
	want := []string{"tx-begin", "store:run", "tx-commit", "publish:run:" + runID + ":Running"}
	if len(log.events) != len(want) {
		t.Fatalf("events = %v, want %v", log.events, want)
	}
	for i := range want {
		if log.events[i] != want[i] {
			t.Fatalf("events = %v, want %v", log.events, want)
		}
	}
}

func TestNodeWritesThenPublishes(t *testing.T) {
	runID := uuid.NewString()
	svc, _, operations, _, log := newService(t, nil)

	if err := svc.Node(context.Background(), runID, "extract", model.RunStatusSucceeded); err != nil {
		t.Fatalf("Node: %v", err)
	}
	if operations.updated["extract"] != model.RunStatusSucceeded {
		t.Fatalf("node status = %q", operations.updated["extract"])
	}
	requireLast(t, log, "publish:node:"+runID+":extract:Succeeded")
}

func TestCreateNodeWritesThenPublishes(t *testing.T) {
	runID := uuid.NewString()
	svc, _, operations, _, log := newService(t, nil)

	if err := svc.CreateNode(context.Background(), runID, "extract", model.RunStatusScheduled); err != nil {
		t.Fatalf("CreateNode: %v", err)
	}
	if operations.created["extract"] != model.RunStatusScheduled {
		t.Fatalf("node status = %q", operations.created["extract"])
	}
	requireLast(t, log, "publish:node:"+runID+":extract:Scheduled")
}

func TestStoreErrorSkipsPublish(t *testing.T) {
	runID := uuid.NewString()
	log := &eventLog{}
	runs := &fakeRunStore{log: log, err: errors.New("db down")}
	svc := NewStatusUpdateService(runs, newFakeOperationStore(log), &fakeTransactor{log: log}, &fakePublisher{log: log})

	if err := svc.Run(context.Background(), runID, model.RunStatusRunning); err == nil {
		t.Fatal("Run must return store error")
	}
	requireLast(t, log, "tx-rollback")
}

func TestPublishErrorDoesNotFailWrite(t *testing.T) {
	runID := uuid.NewString()
	svc, runs, _, _, log := newService(t, errors.New("broker down"))

	if err := svc.Run(context.Background(), runID, model.RunStatusFailed); err != nil {
		t.Fatalf("Run must not fail on publish error: %v", err)
	}
	if runs.status != model.RunStatusFailed {
		t.Fatalf("run status = %q, want %q", runs.status, model.RunStatusFailed)
	}
	requireLast(t, log, "publish:run:"+runID+":Failed")
}

func TestNilPublisherSkipsPublish(t *testing.T) {
	runID := uuid.NewString()
	log := &eventLog{}
	runs := &fakeRunStore{log: log}
	svc := NewStatusUpdateService(runs, newFakeOperationStore(log), &fakeTransactor{log: log}, nil)

	if err := svc.Run(context.Background(), runID, model.RunStatusRunning); err != nil {
		t.Fatalf("Run: %v", err)
	}
	requireLast(t, log, "tx-commit")
}
