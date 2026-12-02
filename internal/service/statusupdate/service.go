package statusupdate

import (
	"context"
	"fmt"

	"github.com/AnarCom/p-graph/internal/model"
	"github.com/google/uuid"
)

type RunStatusStore interface {
	UpdateStatus(context.Context, uuid.UUID, model.RunStatus) error
}

type OperationStatusStore interface {
	Create(context.Context, uuid.UUID, string, model.RunStatus) error
	UpdateStatus(context.Context, uuid.UUID, string, model.RunStatus) error
}

type Transactor interface {
	Do(ctx context.Context, fn func(ctx context.Context) error) error
}

type StatusUpdateService struct {
	runs       RunStatusStore
	operations OperationStatusStore
	tx         Transactor
}

func NewStatusUpdateService(runs RunStatusStore, operations OperationStatusStore, tx Transactor) *StatusUpdateService {
	return &StatusUpdateService{runs: runs, operations: operations, tx: tx}
}

func (w *StatusUpdateService) Run(ctx context.Context, runID string, status model.RunStatus) error {
	id, err := uuid.Parse(runID)
	if err != nil {
		return fmt.Errorf("invalid run id: %w", err)
	}
	return w.tx.Do(ctx, func(ctx context.Context) error { return w.runs.UpdateStatus(ctx, id, status) })
}

func (w *StatusUpdateService) Node(ctx context.Context, runID, nodeID string, status model.RunStatus) error {
	id, err := uuid.Parse(runID)
	if err != nil {
		return fmt.Errorf("invalid run id: %w", err)
	}
	return w.tx.Do(ctx, func(ctx context.Context) error {
		return w.operations.UpdateStatus(ctx, id, nodeID, status)
	})
}

func (w *StatusUpdateService) CreateNode(ctx context.Context, runID, nodeID string, status model.RunStatus) error {
	id, err := uuid.Parse(runID)
	if err != nil {
		return fmt.Errorf("invalid run id: %w", err)
	}
	return w.tx.Do(ctx, func(ctx context.Context) error {
		return w.operations.Create(ctx, id, nodeID, status)
	})
}
