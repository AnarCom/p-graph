package statusSvc

import (
	"testing"
	"time"

	"github.com/google/uuid"

	"github.com/AnarCom/p-graph/internal/model"
)

func runKey(runID uuid.UUID) string {
	return runID.String()
}

func nodeKey(runID uuid.UUID, nodeID string) string {
	return runID.String() + ":" + nodeID
}

func TestApplyRunEventUpdatesState(t *testing.T) {
	runID := uuid.New()
	view := NewView()
	view.PutSnapshot(model.RunSnapshot{
		RunID:     runID,
		Status:    model.RunStatusPending,
		UpdatedAt: time.Unix(100, 0),
	})

	appliedID, applied := view.Apply(runKey(runID), model.StatusEvent{
		Status:    model.RunStatusRunning,
		UpdatedAt: time.Unix(200, 0),
	})
	if !applied || appliedID != runID {
		t.Fatalf("apply = (%v, %v), want (%v, true)", appliedID, applied, runID)
	}
	state, ok := view.Get(runID)
	if !ok || state.Status != model.RunStatusRunning {
		t.Fatalf("run status = %q, want Running", state.Status)
	}
}

func TestApplyIgnoresStaleEvent(t *testing.T) {
	runID := uuid.New()
	view := NewView()
	view.PutSnapshot(model.RunSnapshot{
		RunID:     runID,
		Status:    model.RunStatusRunning,
		UpdatedAt: time.Unix(200, 0),
	})

	if _, applied := view.Apply(runKey(runID), model.StatusEvent{
		Status:    model.RunStatusPending,
		UpdatedAt: time.Unix(100, 0),
	}); applied {
		t.Fatal("stale run event must be ignored")
	}
	if _, applied := view.Apply(runKey(runID), model.StatusEvent{
		Status:    model.RunStatusRunning,
		UpdatedAt: time.Unix(200, 0),
	}); applied {
		t.Fatal("event with same updatedAt must be ignored")
	}
}

func TestApplyNodeEvent(t *testing.T) {
	runID := uuid.New()
	view := NewView()
	view.PutSnapshot(model.RunSnapshot{
		RunID:     runID,
		Status:    model.RunStatusRunning,
		UpdatedAt: time.Unix(100, 0),
		Operations: []model.Operation{
			{RunID: runID, NodeID: "prepare", Status: model.RunStatusRunning},
		},
	})

	if _, applied := view.Apply(nodeKey(runID, "prepare"), model.StatusEvent{
		Status:    model.RunStatusSucceeded,
		UpdatedAt: time.Unix(150, 0),
	}); !applied {
		t.Fatal("node event must be applied")
	}
	state, _ := view.Get(runID)
	if len(state.Nodes) != 1 || state.Nodes[0].Status != model.RunStatusSucceeded {
		t.Fatalf("node status = %+v", state.Nodes)
	}

	if _, applied := view.Apply(nodeKey(runID, "prepare"), model.StatusEvent{
		Status:    model.RunStatusRunning,
		UpdatedAt: time.Unix(120, 0),
	}); applied {
		t.Fatal("stale node event must be ignored")
	}
}

func TestApplyNodeEventCreatesUnknownNode(t *testing.T) {
	runID := uuid.New()
	view := NewView()
	view.PutSnapshot(model.RunSnapshot{
		RunID:     runID,
		Status:    model.RunStatusRunning,
		UpdatedAt: time.Unix(100, 0),
	})

	if _, applied := view.Apply(nodeKey(runID, "train"), model.StatusEvent{
		Status:    model.RunStatusRunning,
		UpdatedAt: time.Unix(150, 0),
	}); !applied {
		t.Fatal("node event for new node must be applied")
	}
	state, _ := view.Get(runID)
	if len(state.Nodes) != 1 || state.Nodes[0].NodeID != "train" {
		t.Fatalf("nodes = %+v", state.Nodes)
	}
}

func TestApplyDropsEventForUnknownRun(t *testing.T) {
	runID := uuid.New()
	view := NewView()

	if _, applied := view.Apply(runKey(runID), model.StatusEvent{
		Status:    model.RunStatusRunning,
		UpdatedAt: time.Unix(200, 0),
	}); applied {
		t.Fatal("event for unknown run must be dropped (lazy memory)")
	}
}

func TestApplyDropsInvalidKey(t *testing.T) {
	view := NewView()

	for _, key := range []string{"", "not-a-uuid", "not-a-uuid:node", ":", "1:2:3"} {
		if _, applied := view.Apply(key, model.StatusEvent{
			Status:    model.RunStatusRunning,
			UpdatedAt: time.Unix(200, 0),
		}); applied {
			t.Fatalf("invalid key %q must be dropped", key)
		}
	}
}

func TestGetReturnsCopy(t *testing.T) {
	runID := uuid.New()
	view := NewView()
	view.PutSnapshot(model.RunSnapshot{
		RunID:     runID,
		Status:    model.RunStatusRunning,
		UpdatedAt: time.Unix(100, 0),
		Operations: []model.Operation{
			{RunID: runID, NodeID: "prepare", Status: model.RunStatusRunning},
		},
	})

	state, _ := view.Get(runID)
	state.Nodes[0].Status = model.RunStatusFailed

	fresh, _ := view.Get(runID)
	if fresh.Nodes[0].Status != model.RunStatusRunning {
		t.Fatalf("Get must return a copy, got %q", fresh.Nodes[0].Status)
	}
}
