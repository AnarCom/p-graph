package statusSvc

import (
	"testing"
	"time"

	"github.com/google/uuid"
)

func receiveState(t *testing.T, ch chan RunState) RunState {
	t.Helper()
	select {
	case state := <-ch:
		return state
	case <-time.After(time.Second):
		t.Fatal("timed out waiting for frame")
		return RunState{}
	}
}

func TestPublishDeliversToSubscribers(t *testing.T) {
	runID := uuid.New()
	b := NewBroadcaster()
	first := make(chan RunState, 16)
	second := make(chan RunState, 16)
	b.Subscribe(runID, first)
	b.Subscribe(runID, second)

	state := RunState{RunID: runID, Status: "Running", UpdatedAt: time.Unix(100, 0)}
	b.Publish(runID, state)

	if got := receiveState(t, first); got.Status != state.Status {
		t.Fatalf("first subscriber status = %q", got.Status)
	}
	if got := receiveState(t, second); got.Status != state.Status {
		t.Fatalf("second subscriber status = %q", got.Status)
	}
}

func TestUnsubscribeStopsDelivery(t *testing.T) {
	runID := uuid.New()
	b := NewBroadcaster()
	ch := make(chan RunState, 16)
	b.Subscribe(runID, ch)
	b.Unsubscribe(runID, ch)

	b.Publish(runID, RunState{RunID: runID})

	select {
	case state := <-ch:
		t.Fatalf("unsubscribed channel must not receive frames, got %+v", state)
	default:
	}
}

func TestUnsubscribeKeepsOtherSubscribers(t *testing.T) {
	runID := uuid.New()
	b := NewBroadcaster()
	first := make(chan RunState, 16)
	second := make(chan RunState, 16)
	b.Subscribe(runID, first)
	b.Subscribe(runID, second)
	b.Unsubscribe(runID, first)

	b.Publish(runID, RunState{RunID: runID})

	select {
	case state := <-first:
		t.Fatalf("unsubscribed channel must not receive frames, got %+v", state)
	default:
	}
	receiveState(t, second)
}

func TestPublishDropsOnFullBuffer(t *testing.T) {
	runID := uuid.New()
	b := NewBroadcaster()
	ch := make(chan RunState, 1)
	b.Subscribe(runID, ch)

	b.Publish(runID, RunState{RunID: runID})
	b.Publish(runID, RunState{RunID: runID})

	if len(ch) != 1 {
		t.Fatalf("channel length = %d, want 1 (second frame dropped)", len(ch))
	}
}

func TestPublishIgnoresOtherRuns(t *testing.T) {
	b := NewBroadcaster()
	ch := make(chan RunState, 16)
	b.Subscribe(uuid.New(), ch)

	b.Publish(uuid.New(), RunState{})

	select {
	case state := <-ch:
		t.Fatalf("channel must not receive frames for other runs, got %+v", state)
	default:
	}
}
