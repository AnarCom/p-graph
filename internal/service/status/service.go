package statusSvc

import (
	"context"
	"errors"
	"fmt"

	"github.com/google/uuid"

	"github.com/AnarCom/p-graph/internal/model"
)

var ErrRunNotFound = errors.New("run not found")

type RunStore interface {
	GetStatus(ctx context.Context, runID uuid.UUID) (model.RunStatus, bool, error)
	GetSnapshot(ctx context.Context, runID uuid.UUID) (model.RunSnapshot, bool, error)
}

type Transactor interface {
	Do(ctx context.Context, fn func(ctx context.Context) error) error
}

type StatusService struct {
	runs RunStore
	tx   Transactor
}

func NewStatusService(runs RunStore, tx Transactor) *StatusService {
	return &StatusService{runs: runs, tx: tx}
}

func (s *StatusService) GetRunSnapshot(ctx context.Context, runID uuid.UUID) (model.RunSnapshot, error) {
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

func (s *StatusService) GetRunStatus(ctx context.Context, runID uuid.UUID) (model.RunStatus, error) {
	var status model.RunStatus
	err := s.tx.Do(ctx, func(ctx context.Context) error {
		result, ok, err := s.runs.GetStatus(ctx, runID)
		if err != nil {
			return err
		}
		if !ok {
			return fmt.Errorf("%w: %s", ErrRunNotFound, runID)
		}
		status = result
		return nil
	})
	if err != nil {
		return "", err
	}
	return status, nil
}
