package inmemory

import (
	"errors"
	"testing"

	"github.com/AnarCom/p-graph/internal/storage"
)

type testValue int

type testEvent struct {
	increment testValue
	write     bool
	changed   bool
}

func (v testValue) Apply(event testEvent) (testValue, bool, bool) {
	return v + event.increment, event.write, event.changed
}

func TestApplyReturnsErrorForMissingKey(t *testing.T) {
	v := New[string, testValue, testEvent]()
	_, _, err := v.Apply(t.Context(), "missing", testEvent{increment: 1, write: true, changed: true})
	if !errors.Is(err, storage.ErrNotFound) {
		t.Fatalf("Apply error = %v, want ErrNotFound", err)
	}
	if _, exists, err := v.Get(t.Context(), "missing"); err != nil || exists {
		t.Fatalf("Get after Apply: exists = %v, error = %v", exists, err)
	}
}

func TestLoadOrStoreAndApply(t *testing.T) {
	type key struct{ id int }
	v := New[key, testValue, testEvent]()
	ctx := t.Context()
	k := key{id: 1}
	if got, loaded, err := v.LoadOrStore(ctx, k, 0); err != nil || loaded || got != 0 {
		t.Fatalf("first LoadOrStore = %v, %v, %v", got, loaded, err)
	}
	if got, loaded, err := v.LoadOrStore(ctx, k, 10); err != nil || !loaded || got != 0 {
		t.Fatalf("second LoadOrStore = %v, %v, %v", got, loaded, err)
	}
	if got, changed, err := v.Apply(ctx, k, testEvent{increment: 1, write: true, changed: true}); err != nil || !changed || got != 1 {
		t.Fatalf("Apply with change = %v, %v, %v", got, changed, err)
	}
	if got, changed, err := v.Apply(ctx, k, testEvent{increment: 10}); err != nil || changed || got != 1 {
		t.Fatalf("Apply without write = %v, %v, %v", got, changed, err)
	}
	if got, changed, err := v.Apply(ctx, k, testEvent{increment: 1, write: true}); err != nil || changed || got != 2 {
		t.Fatalf("Apply with write and no reported change = %v, %v, %v", got, changed, err)
	}
	if got, exists, err := v.Get(ctx, k); err != nil || !exists || got != 2 {
		t.Fatalf("Get = %v, %v, %v", got, exists, err)
	}
}
