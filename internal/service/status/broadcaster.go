package statusSvc

import (
	"log/slog"
	"sync"

	"github.com/google/uuid"
)

type Broadcaster struct {
	mu   sync.RWMutex
	subs map[uuid.UUID][]chan RunState
}

func NewBroadcaster() *Broadcaster {
	return &Broadcaster{subs: map[uuid.UUID][]chan RunState{}}
}

func (b *Broadcaster) Subscribe(runID uuid.UUID, ch chan RunState) {
	b.mu.Lock()
	defer b.mu.Unlock()
	b.subs[runID] = append(b.subs[runID], ch)
}

func (b *Broadcaster) Unsubscribe(runID uuid.UUID, ch chan RunState) {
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

func (b *Broadcaster) Publish(runID uuid.UUID, state RunState) {
	b.mu.RLock()
	defer b.mu.RUnlock()

	for _, ch := range b.subs[runID] {
		select {
		case ch <- state:
		default:
			slog.Warn("status broadcaster: dropping frame for slow subscriber", "run_id", runID)
		}
	}
}
