package linesSvc

import (
	"context"
	"log/slog"

	"github.com/google/uuid"

	"github.com/AnarCom/p-graph/internal/broadcast"
)

const streamBuffer = 16

type LinesRepository interface {
	Get(ctx context.Context, runID uuid.UUID) (LinesState, bool, error)
}

type Service struct {
	repository  LinesRepository
	broadcaster *broadcast.Broadcaster[LinesState]
}

func NewService(repository LinesRepository, broadcaster *broadcast.Broadcaster[LinesState]) *Service {
	return &Service{repository: repository, broadcaster: broadcaster}
}

func (s *Service) Stream(ctx context.Context, runID uuid.UUID) <-chan LinesState {
	ctx, cancel := context.WithCancel(ctx)

	frames := make(chan LinesState, streamBuffer)
	s.broadcaster.Subscribe(runID, frames)

	states := make(chan LinesState, streamBuffer)

	go func() {
		defer func() {
			cancel()
			close(states)
			s.broadcaster.Unsubscribe(runID, frames)
		}()

		state, _, err := s.repository.Get(ctx, runID)
		if err != nil {
			if ctx.Err() == nil {
				slog.ErrorContext(ctx, "load line snapshot failed", "run_id", runID, "error", err)
			}
			return
		}
		select {
		case states <- state:
		case <-ctx.Done():
			return
		}

		for {
			select {
			case state := <-frames:
				select {
				case states <- state:
				case <-ctx.Done():
					return
				}
			case <-ctx.Done():
				return
			}
		}
	}()

	return states
}
