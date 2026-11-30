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
}

type StatusService struct {
	runs RunStore
}

func NewStatusService(runs RunStore) *StatusService {
	return &StatusService{runs: runs}
}

func (s *StatusService) GetRunStatus(ctx context.Context, runID uuid.UUID) (model.RunStatus, error) {
	status, ok, err := s.runs.GetStatus(ctx, runID)
	if err != nil {
		return "", err
	}
	if !ok {
		return "", fmt.Errorf("%w: %s", ErrRunNotFound, runID)
	}
	return status, nil
}
