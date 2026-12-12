package statusSvc

import (
	"context"
	"errors"
	"fmt"

	"github.com/google/uuid"

	"github.com/AnarCom/p-graph/internal/model"
)

var ErrRunNotFound = errors.New("run not found")

const streamBuffer = 16

type RunStore interface {
	GetSnapshot(ctx context.Context, runID uuid.UUID) (model.RunSnapshot, bool, error)
}

type RunStateRepository interface {
	Get(ctx context.Context, runID uuid.UUID) (RunState, bool, error)
	LoadOrStore(ctx context.Context, runID uuid.UUID, state RunState) (RunState, bool, error)
}

type Transactor interface {
	Do(ctx context.Context, fn func(ctx context.Context) error) error
}

type RunBroadcaster interface {
	Subscribe(runID uuid.UUID, ch chan RunState)
	Unsubscribe(runID uuid.UUID, ch chan RunState)
}

type StatusService struct {
	runs        RunStore
	tx          Transactor
	repository  RunStateRepository
	broadcaster RunBroadcaster
}

func NewStatusService(runs RunStore, tx Transactor, repository RunStateRepository, broadcaster RunBroadcaster) *StatusService {
	return &StatusService{runs: runs, tx: tx, repository: repository, broadcaster: broadcaster}
}

type StreamEvent struct {
	State RunState
	Err   error
}

func (s *StatusService) Stream(ctx context.Context, runID uuid.UUID) <-chan StreamEvent {
	ctx, cancel := context.WithCancel(ctx)

	frames := make(chan RunState, streamBuffer)
	s.broadcaster.Subscribe(runID, frames)

	events := make(chan StreamEvent, streamBuffer)

	send := func(event StreamEvent) bool {
		select {
		case events <- event:
			return true
		case <-ctx.Done():
			return false
		}
	}

	go func() {
		defer func() {
			cancel()
			close(events)
			s.broadcaster.Unsubscribe(runID, frames)
		}()

		state, ok, err := s.EnsureRun(ctx, runID)
		if err != nil {
			send(StreamEvent{Err: err})
			return
		}
		if !ok {
			send(StreamEvent{Err: ErrRunNotFound})
			return
		}
		if !send(StreamEvent{State: state}) {
			return
		}

		for {
			select {
			case state := <-frames:
				if !send(StreamEvent{State: state}) {
					return
				}
			case <-ctx.Done():
				return
			}
		}
	}()

	return events
}

func (s *StatusService) EnsureRun(ctx context.Context, runID uuid.UUID) (RunState, bool, error) {
	run, ok, err := s.repository.Get(ctx, runID)
	if err != nil {
		return RunState{}, false, err
	}
	if ok {
		return run, true, nil
	}
	snapshot, err := s.getRunSnapshot(ctx, runID)
	if err != nil {
		if errors.Is(err, ErrRunNotFound) {
			return RunState{}, false, nil
		}
		return RunState{}, false, err
	}
	run, _, err = s.repository.LoadOrStore(ctx, runID, NewRunState(snapshot))
	return run, err == nil, err
}

func (s *StatusService) getRunSnapshot(ctx context.Context, runID uuid.UUID) (model.RunSnapshot, error) {
	var snapshot model.RunSnapshot
	err := s.tx.Do(ctx, func(ctx context.Context) error {
		result, ok, err := s.runs.GetSnapshot(ctx, runID)
		if err != nil {
			return err
		}
		if !ok {
			return fmt.Errorf("%w: %s", ErrRunNotFound, runID)
		}
		snapshot = result
		return nil
	})
	if err != nil {
		return model.RunSnapshot{}, err
	}
	return snapshot, nil
}
