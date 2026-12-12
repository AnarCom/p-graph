package inmemory

import (
	"context"
	"sync"

	"github.com/AnarCom/p-graph/internal/storage"
)

type value[V, E any] interface {
	Apply(event E) (next V, write, changed bool)
}

type Repository[K comparable, V value[V, E], E any] struct {
	mu      sync.RWMutex
	entries map[K]V
}

func New[K comparable, V value[V, E], E any]() *Repository[K, V, E] {
	return &Repository[K, V, E]{entries: make(map[K]V)}
}

func (v *Repository[K, V, E]) Get(ctx context.Context, key K) (V, bool, error) {
	v.mu.RLock()
	defer v.mu.RUnlock()
	if err := ctx.Err(); err != nil {
		var zero V
		return zero, false, err
	}
	entry, ok := v.entries[key]
	return entry, ok, nil
}

func (v *Repository[K, V, E]) LoadOrStore(ctx context.Context, key K, value V) (V, bool, error) {
	v.mu.Lock()
	defer v.mu.Unlock()
	if err := ctx.Err(); err != nil {
		var zero V
		return zero, false, err
	}
	if entry, ok := v.entries[key]; ok {
		return entry, true, nil
	}
	v.entries[key] = value
	return value, false, nil
}

func (v *Repository[K, V, E]) Apply(ctx context.Context, key K, event E) (V, bool, error) {
	v.mu.Lock()
	defer v.mu.Unlock()
	var zero V
	if err := ctx.Err(); err != nil {
		return zero, false, err
	}
	entry, ok := v.entries[key]
	if !ok {
		return zero, false, storage.ErrNotFound
	}
	next, write, changed := entry.Apply(event)
	if !write {
		return entry, false, nil
	}
	v.entries[key] = next
	return next, changed, nil
}
