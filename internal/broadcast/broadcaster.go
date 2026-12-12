package broadcast

import (
	"log/slog"
	"sync"

	"github.com/google/uuid"
)

type Broadcaster[T any] struct {
	mu   sync.RWMutex
	subs map[uuid.UUID][]chan T
}

func New[T any]() *Broadcaster[T] {
	return &Broadcaster[T]{subs: map[uuid.UUID][]chan T{}}
}

func (b *Broadcaster[T]) Subscribe(runID uuid.UUID, ch chan T) {
	b.mu.Lock()
	defer b.mu.Unlock()
	b.subs[runID] = append(b.subs[runID], ch)
}

func (b *Broadcaster[T]) Unsubscribe(runID uuid.UUID, ch chan T) {
	b.mu.Lock()
	defer b.mu.Unlock()

	subs := b.subs[runID]
	for i := range subs {
		if subs[i] == ch {
			subs = append(subs[:i], subs[i+1:]...)
			break
		}
	}
	if len(subs) == 0 {
		delete(b.subs, runID)
		return
	}
	b.subs[runID] = subs
}

func (b *Broadcaster[T]) Publish(runID uuid.UUID, state T) {
	b.mu.RLock()
	defer b.mu.RUnlock()

	for _, ch := range b.subs[runID] {
		select {
		case ch <- state:
		default:
			slog.Warn("broadcaster: dropping frame for slow subscriber", "run_id", runID)
		}
	}
}
