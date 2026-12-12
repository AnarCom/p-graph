package broadcast

import (
	"testing"
	"time"

	"github.com/google/uuid"
)

type frame struct {
	Value int
}

func newTestBroadcaster() *Broadcaster[frame] {
	return New[frame]()
}

func receive(t *testing.T, ch chan frame) frame {
	t.Helper()
	select {
	case value := <-ch:
		return value
	case <-time.After(time.Second):
		t.Fatal("timed out waiting for frame")
		return frame{}
	}
}

func TestPublishDeliversToSubscribers(t *testing.T) {
	runID := uuid.New()
	b := newTestBroadcaster()
	first := make(chan frame, 16)
	second := make(chan frame, 16)
	b.Subscribe(runID, first)
	b.Subscribe(runID, second)

	state := frame{Value: 42}
	b.Publish(runID, state)

	if got := receive(t, first); got.Value != state.Value {
		t.Fatalf("first subscriber value = %d", got.Value)
	}
	if got := receive(t, second); got.Value != state.Value {
		t.Fatalf("second subscriber value = %d", got.Value)
	}
}

func TestUnsubscribeStopsDelivery(t *testing.T) {
	runID := uuid.New()
	b := newTestBroadcaster()
	ch := make(chan frame, 16)
	b.Subscribe(runID, ch)
	b.Unsubscribe(runID, ch)

	b.Publish(runID, frame{})

	select {
	case state := <-ch:
		t.Fatalf("unsubscribed channel must not receive frames, got %+v", state)
	default:
	}
}

func TestUnsubscribeKeepsOtherSubscribers(t *testing.T) {
	runID := uuid.New()
	b := newTestBroadcaster()
	first := make(chan frame, 16)
	second := make(chan frame, 16)
	b.Subscribe(runID, first)
	b.Subscribe(runID, second)
	b.Unsubscribe(runID, first)

	b.Publish(runID, frame{})

	select {
	case state := <-first:
		t.Fatalf("unsubscribed channel must not receive frames, got %+v", state)
	default:
	}
	receive(t, second)
}

func TestPublishDropsOnFullBuffer(t *testing.T) {
	runID := uuid.New()
	b := newTestBroadcaster()
	ch := make(chan frame, 1)
	b.Subscribe(runID, ch)

	b.Publish(runID, frame{})
	b.Publish(runID, frame{})

	if len(ch) != 1 {
		t.Fatalf("channel length = %d, want 1 (second frame dropped)", len(ch))
	}
}

func TestPublishIgnoresOtherKeys(t *testing.T) {
	b := newTestBroadcaster()
	ch := make(chan frame, 16)
	b.Subscribe(uuid.New(), ch)

	b.Publish(uuid.New(), frame{})

	select {
	case state := <-ch:
		t.Fatalf("channel must not receive frames for other keys, got %+v", state)
	default:
	}
}
