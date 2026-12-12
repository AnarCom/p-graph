package linesSvc

import (
	"errors"
	"testing"
	"time"

	"github.com/google/uuid"

	"github.com/AnarCom/p-graph/internal/storage"
	"github.com/AnarCom/p-graph/internal/storage/inmemory"
)

func newTestRepository(t *testing.T, runIDs ...uuid.UUID) *inmemory.Repository[uuid.UUID, LinesState, NodeLine] {
	t.Helper()
	v := inmemory.New[uuid.UUID, LinesState, NodeLine]()
	for _, runID := range runIDs {
		if _, _, err := v.LoadOrStore(t.Context(), runID, LinesState{}); err != nil {
			t.Fatal(err)
		}
	}
	return v
}

func applyTestLine(t *testing.T, v *inmemory.Repository[uuid.UUID, LinesState, NodeLine], runID uuid.UUID, line NodeLine) bool {
	t.Helper()
	_, changed, err := v.Apply(t.Context(), runID, line)
	if err != nil {
		t.Fatal(err)
	}
	return changed
}

func testSnapshot(t *testing.T, v *inmemory.Repository[uuid.UUID, LinesState, NodeLine], runID uuid.UUID) LinesState {
	t.Helper()
	state, found, err := v.Get(t.Context(), runID)
	if err != nil || !found {
		t.Fatalf("Get(%v): found = %v, error = %v", runID, found, err)
	}
	return state
}

func TestApplyReturnsErrorForUnknownRun(t *testing.T) {
	v := inmemory.New[uuid.UUID, LinesState, NodeLine]()
	_, changed, err := v.Apply(t.Context(), uuid.New(), NodeLine{NodeID: "train", Line: 10, UpdatedAt: time.Unix(100, 0)})
	if changed || !errors.Is(err, storage.ErrNotFound) {
		t.Fatalf("Apply: changed = %v, error = %v", changed, err)
	}
}

func TestApplyUpdatesLine(t *testing.T) {
	runID := uuid.New()
	v := newTestRepository(t, runID)
	applyTestLine(t, v, runID, NodeLine{NodeID: "train", Line: 10, UpdatedAt: time.Unix(100, 0)})

	if !applyTestLine(t, v, runID, NodeLine{NodeID: "train", Line: 42, UpdatedAt: time.Unix(200, 0)}) {
		t.Fatal("changed line must be applied")
	}
	state := testSnapshot(t, v, runID)
	if state.Nodes["train"].Line != 42 {
		t.Fatalf("line = %d, want 42", state.Nodes["train"].Line)
	}
}

func TestApplyIgnoresStaleEvent(t *testing.T) {
	runID := uuid.New()
	v := newTestRepository(t, runID)
	applyTestLine(t, v, runID, NodeLine{NodeID: "train", Line: 10, UpdatedAt: time.Unix(200, 0)})

	if applyTestLine(t, v, runID, NodeLine{NodeID: "train", Line: 11, UpdatedAt: time.Unix(100, 0)}) {
		t.Fatal("stale event must be ignored")
	}
	state := testSnapshot(t, v, runID)
	if state.Nodes["train"].Line != 10 {
		t.Fatalf("line = %d, want 10", state.Nodes["train"].Line)
	}
}

func TestApplyDeduplicatesSameLine(t *testing.T) {
	runID := uuid.New()
	v := newTestRepository(t, runID)
	applyTestLine(t, v, runID, NodeLine{NodeID: "train", Line: 10, UpdatedAt: time.Unix(100, 0)})

	if applyTestLine(t, v, runID, NodeLine{NodeID: "train", Line: 10, UpdatedAt: time.Unix(200, 0)}) {
		t.Fatal("same line must not be reported as applied")
	}
	if applyTestLine(t, v, runID, NodeLine{NodeID: "train", Line: 10, UpdatedAt: time.Unix(300, 0)}) {
		t.Fatal("same line must not be reported as applied")
	}
	if applyTestLine(t, v, runID, NodeLine{NodeID: "train", Line: 11, UpdatedAt: time.Unix(250, 0)}) {
		t.Fatal("same line must refresh the timestamp and reject stale changes")
	}
	if !applyTestLine(t, v, runID, NodeLine{NodeID: "train", Line: 11, UpdatedAt: time.Unix(350, 0)}) {
		t.Fatal("new line must be applied after timestamp refresh")
	}
	state := testSnapshot(t, v, runID)
	if state.Nodes["train"].Line != 11 {
		t.Fatalf("line = %d, want 11", state.Nodes["train"].Line)
	}
}

func TestApplyRejectsEmptyNodeID(t *testing.T) {
	runID := uuid.New()
	v := newTestRepository(t, runID)

	if applyTestLine(t, v, runID, NodeLine{Line: 1, UpdatedAt: time.Unix(100, 0)}) {
		t.Fatal("key without node id must not be applied")
	}
}

func TestSnapshotIsolatedByRun(t *testing.T) {
	first, second := uuid.New(), uuid.New()
	v := newTestRepository(t, first, second)
	applyTestLine(t, v, first, NodeLine{NodeID: "train", Line: 1, UpdatedAt: time.Unix(100, 0)})
	applyTestLine(t, v, second, NodeLine{NodeID: "eval", Line: 2, UpdatedAt: time.Unix(100, 0)})

	state := testSnapshot(t, v, first)
	if len(state.Nodes) != 1 || state.Nodes["train"].Line != 1 {
		t.Fatalf("nodes = %+v", state.Nodes)
	}
}

func TestApplyPreservesPreviousSnapshot(t *testing.T) {
	runID := uuid.New()
	v := newTestRepository(t, runID)
	applyTestLine(t, v, runID, NodeLine{NodeID: "train", Line: 1, UpdatedAt: time.Unix(100, 0)})

	previous := testSnapshot(t, v, runID)
	if !applyTestLine(t, v, runID, NodeLine{NodeID: "train", Line: 2, UpdatedAt: time.Unix(200, 0)}) {
		t.Fatal("changed line must be applied")
	}

	fresh := testSnapshot(t, v, runID)
	if previous.Nodes["train"].Line != 1 || fresh.Nodes["train"].Line != 2 {
		t.Fatalf("previous lines = %+v, updated lines = %+v", previous.Nodes, fresh.Nodes)
	}
}

func TestSnapshotMissingRunIsEmpty(t *testing.T) {
	v := inmemory.New[uuid.UUID, LinesState, NodeLine]()
	if state, found, err := v.Get(t.Context(), uuid.New()); err != nil || found || len(state.Nodes) != 0 {
		t.Fatalf("Get: nodes = %+v, found = %v, error = %v", state.Nodes, found, err)
	}
}
