package statusupdate

import (
	"context"
	"fmt"
	"log/slog"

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

type StatusPublisher interface {
	PublishRunStatus(ctx context.Context, runID string, status model.RunStatus) error
	PublishNodeStatus(ctx context.Context, runID, nodeID string, status model.RunStatus) error
}

type StatusUpdateService struct {
	runs       RunStatusStore
	operations OperationStatusStore
	tx         Transactor
	publisher  StatusPublisher
}

func NewStatusUpdateService(runs RunStatusStore, operations OperationStatusStore, tx Transactor, publisher StatusPublisher) *StatusUpdateService {
	return &StatusUpdateService{runs: runs, operations: operations, tx: tx, publisher: publisher}
}

func (w *StatusUpdateService) UpdateRunStatus(ctx context.Context, runID string, status model.RunStatus) error {
	id, err := uuid.Parse(runID)
	if err != nil {
		return fmt.Errorf("invalid run id: %w", err)
	}
	if err := w.tx.Do(ctx, func(ctx context.Context) error { return w.runs.UpdateStatus(ctx, id, status) }); err != nil {
		return err
	}
	w.NotifyRunStatus(ctx, runID, status)
	return nil
}

func (w *StatusUpdateService) UpdateNodeStatus(ctx context.Context, runID, nodeID string, status model.RunStatus) error {
	id, err := uuid.Parse(runID)
	if err != nil {
		return fmt.Errorf("invalid run id: %w", err)
	}
	if err := w.tx.Do(ctx, func(ctx context.Context) error {
		return w.operations.UpdateStatus(ctx, id, nodeID, status)
	}); err != nil {
		return err
	}
	w.publishNodeStatus(ctx, runID, nodeID, status)
	return nil
}

func (w *StatusUpdateService) CreateNode(ctx context.Context, runID, nodeID string, status model.RunStatus) error {
	id, err := uuid.Parse(runID)
	if err != nil {
		return fmt.Errorf("invalid run id: %w", err)
	}
	if err := w.tx.Do(ctx, func(ctx context.Context) error {
		return w.operations.Create(ctx, id, nodeID, status)
	}); err != nil {
		return err
	}
	w.publishNodeStatus(ctx, runID, nodeID, status)
	return nil
}

func (w *StatusUpdateService) NotifyRunStatus(ctx context.Context, runID string, status model.RunStatus) {
	if err := w.publisher.PublishRunStatus(ctx, runID, status); err != nil {
		slog.Error("status publish: run", "run_id", runID, "error", err)
	}
}

func (w *StatusUpdateService) NotifyNodeStatus(ctx context.Context, runID, nodeID string, status model.RunStatus) {
	w.publishNodeStatus(ctx, runID, nodeID, status)
}

func (w *StatusUpdateService) publishNodeStatus(ctx context.Context, runID, nodeID string, status model.RunStatus) {
	if err := w.publisher.PublishNodeStatus(ctx, runID, nodeID, status); err != nil {
		slog.Error("status publish: node", "run_id", runID, "node_id", nodeID, "error", err)
	}
}
