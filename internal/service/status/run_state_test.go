package statusSvc

import (
	"errors"
	"testing"
	"time"

	"github.com/google/uuid"

	"github.com/AnarCom/p-graph/internal/model"
	"github.com/AnarCom/p-graph/internal/storage"
	"github.com/AnarCom/p-graph/internal/storage/inmemory"
)

func storeTestSnapshot(t *testing.T, v *inmemory.Repository[uuid.UUID, RunState, StatusUpdate], snapshot model.RunSnapshot) {
	t.Helper()
	if _, _, err := v.LoadOrStore(t.Context(), snapshot.RunID, NewRunState(snapshot)); err != nil {
		t.Fatal(err)
	}
}

func applyTestEvent(t *testing.T, v *inmemory.Repository[uuid.UUID, RunState, StatusUpdate], runID uuid.UUID, nodeID string, event model.StatusEvent) bool {
	t.Helper()
	_, applied, err := v.Apply(t.Context(), runID, StatusUpdate{NodeID: nodeID, Event: event})
	if err != nil {
		t.Fatal(err)
	}
	return applied
}

func getTestRun(t *testing.T, v *inmemory.Repository[uuid.UUID, RunState, StatusUpdate], runID uuid.UUID) RunState {
	t.Helper()
	run, found, err := v.Get(t.Context(), runID)
	if err != nil || !found {
		t.Fatalf("Get(%v): found = %v, error = %v", runID, found, err)
	}
	return run
}

func TestApplyRunEventUpdatesState(t *testing.T) {
	runID := uuid.New()
	repository := inmemory.New[uuid.UUID, RunState, StatusUpdate]()
	storeTestSnapshot(t, repository, model.RunSnapshot{
		RunID:     runID,
		Status:    model.RunStatusPending,
		UpdatedAt: time.Unix(100, 0),
	})

	if !applyTestEvent(t, repository, runID, "", model.StatusEvent{
		Status:    model.RunStatusRunning,
		UpdatedAt: time.Unix(200, 0),
	}) {
		t.Fatal("run event must be applied")
	}
	run := getTestRun(t, repository, runID)
	if run.Status.RunStatus() != model.RunStatusRunning {
		t.Fatalf("run status = %q, want Running", run.Status)
	}
}

func TestApplyIgnoresStaleEvent(t *testing.T) {
	runID := uuid.New()
	repository := inmemory.New[uuid.UUID, RunState, StatusUpdate]()
	storeTestSnapshot(t, repository, model.RunSnapshot{
		RunID:     runID,
		Status:    model.RunStatusRunning,
		UpdatedAt: time.Unix(200, 0),
	})

	if applyTestEvent(t, repository, runID, "", model.StatusEvent{
		Status:    model.RunStatusPending,
		UpdatedAt: time.Unix(100, 0),
	}) {
		t.Fatal("stale run event must be ignored")
	}
	if applyTestEvent(t, repository, runID, "", model.StatusEvent{
		Status:    model.RunStatusRunning,
		UpdatedAt: time.Unix(200, 0),
	}) {
		t.Fatal("event with same updatedAt must be ignored")
	}
}

func TestCancelledRunIgnoresLaterFailedEvent(t *testing.T) {
	runID := uuid.New()
	repository := inmemory.New[uuid.UUID, RunState, StatusUpdate]()
	storeTestSnapshot(t, repository, model.RunSnapshot{RunID: runID, Status: model.RunStatusCancelled, UpdatedAt: time.Unix(200, 0)})

	if applyTestEvent(t, repository, runID, "", model.StatusEvent{Status: model.RunStatusFailed, UpdatedAt: time.Unix(300, 0)}) {
		t.Fatal("Failed event must not overwrite Cancelled run")
	}
	run := getTestRun(t, repository, runID)
	if run.Status.RunStatus() != model.RunStatusCancelled {
		t.Fatalf("run status = %q, want Cancelled", run.Status)
	}
}

func TestApplyNodeEvent(t *testing.T) {
	runID := uuid.New()
	repository := inmemory.New[uuid.UUID, RunState, StatusUpdate]()
	storeTestSnapshot(t, repository, model.RunSnapshot{
		RunID:     runID,
		Status:    model.RunStatusRunning,
		UpdatedAt: time.Unix(100, 0),
		Operations: []model.Operation{
			{RunID: runID, NodeID: "prepare", Status: model.RunStatusRunning},
		},
	})

	if !applyTestEvent(t, repository, runID, "prepare", model.StatusEvent{
		Status:    model.RunStatusSucceeded,
		UpdatedAt: time.Unix(150, 0),
	}) {
		t.Fatal("node event must be applied")
	}
	run := getTestRun(t, repository, runID)
	if len(run.Nodes) != 1 || run.Nodes[0].Status.RunStatus() != model.RunStatusSucceeded {
		t.Fatalf("node status = %+v", run.Nodes)
	}

	if applyTestEvent(t, repository, runID, "prepare", model.StatusEvent{
		Status:    model.RunStatusRunning,
		UpdatedAt: time.Unix(120, 0),
	}) {
		t.Fatal("stale node event must be ignored")
	}
}

func TestCancelledNodeIgnoresLaterFailedEvent(t *testing.T) {
	runID := uuid.New()
	repository := inmemory.New[uuid.UUID, RunState, StatusUpdate]()
	storeTestSnapshot(t, repository, model.RunSnapshot{
		RunID: runID, Status: model.RunStatusCancelled, UpdatedAt: time.Unix(200, 0),
		Operations: []model.Operation{{RunID: runID, NodeID: "python", Status: model.RunStatusCancelled}},
	})

	if applyTestEvent(t, repository, runID, "python", model.StatusEvent{Status: model.RunStatusFailed, UpdatedAt: time.Unix(300, 0)}) {
		t.Fatal("Failed event must not overwrite Cancelled node")
	}
	run := getTestRun(t, repository, runID)
	if run.Nodes[0].Status.RunStatus() != model.RunStatusCancelled {
		t.Fatalf("node status = %q, want Cancelled", run.Nodes[0].Status)
	}
}

func TestApplyNodeEventCreatesUnknownNode(t *testing.T) {
	runID := uuid.New()
	repository := inmemory.New[uuid.UUID, RunState, StatusUpdate]()
	storeTestSnapshot(t, repository, model.RunSnapshot{
		RunID:     runID,
		Status:    model.RunStatusRunning,
		UpdatedAt: time.Unix(100, 0),
	})

	if !applyTestEvent(t, repository, runID, "train", model.StatusEvent{
		Status:    model.RunStatusRunning,
		UpdatedAt: time.Unix(150, 0),
	}) {
		t.Fatal("node event for new node must be applied")
	}
	run := getTestRun(t, repository, runID)
	if len(run.Nodes) != 1 || run.Nodes[0].NodeID != "train" {
		t.Fatalf("nodes = %+v", run.Nodes)
	}
}

func TestApplyNewNodeKeepsSnapshotsIndependent(t *testing.T) {
	run := RunState{Nodes: make([]NodeState, 1, 2)}
	run.Nodes[0].NodeID = "prepare"
	event := model.StatusEvent{Status: model.RunStatusRunning, UpdatedAt: time.Unix(150, 0)}
	train, _, _ := run.Apply(StatusUpdate{NodeID: "train", Event: event})
	eval, _, _ := run.Apply(StatusUpdate{NodeID: "eval", Event: event})
	if len(train.Nodes) != 2 || len(eval.Nodes) != 2 || train.Nodes[1].NodeID != "train" || eval.Nodes[1].NodeID != "eval" {
		t.Fatalf("train nodes = %+v, eval nodes = %+v", train.Nodes, eval.Nodes)
	}
}

func TestApplyReturnsErrorForUnknownRun(t *testing.T) {
	repository := inmemory.New[uuid.UUID, RunState, StatusUpdate]()

	_, applied, err := repository.Apply(t.Context(), uuid.New(), StatusUpdate{Event: model.StatusEvent{
		Status:    model.RunStatusRunning,
		UpdatedAt: time.Unix(200, 0),
	}})
	if applied || !errors.Is(err, storage.ErrNotFound) {
		t.Fatalf("Apply: applied = %v, error = %v", applied, err)
	}
}

func TestApplyPreservesPreviousSnapshot(t *testing.T) {
	runID := uuid.New()
	repository := inmemory.New[uuid.UUID, RunState, StatusUpdate]()
	storeTestSnapshot(t, repository, model.RunSnapshot{
		RunID:     runID,
		Status:    model.RunStatusRunning,
		UpdatedAt: time.Unix(100, 0),
		Operations: []model.Operation{
			{RunID: runID, NodeID: "prepare", Status: model.RunStatusRunning},
		},
	})

	previous := getTestRun(t, repository, runID)
	if !applyTestEvent(t, repository, runID, "prepare", model.StatusEvent{
		Status:    model.RunStatusFailed,
		UpdatedAt: time.Unix(200, 0),
	}) {
		t.Fatal("node event must be applied")
	}

	fresh := getTestRun(t, repository, runID)
	if previous.Nodes[0].Status.RunStatus() != model.RunStatusRunning || fresh.Nodes[0].Status.RunStatus() != model.RunStatusFailed {
		t.Fatalf("previous status = %q, updated status = %q", previous.Nodes[0].Status, fresh.Nodes[0].Status)
	}
}
