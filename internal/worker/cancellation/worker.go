package cancellation

import (
	"context"
	"log/slog"
	"time"

	"github.com/AnarCom/p-graph/internal/model"
	"github.com/AnarCom/p-graph/internal/service/statusupdate"
	"github.com/google/uuid"
)

type Transactor interface {
	Do(context.Context, func(context.Context) error) error
}
type RunStore interface {
	ClaimCancelling(context.Context, int) ([]model.CancellingRun, error)
	ReleaseCancellation(context.Context, uuid.UUID) error
	UpdateStatus(context.Context, uuid.UUID, model.RunStatus) error
}
type OperationStore interface {
	ClaimCancelling(context.Context, int) ([]model.CancellingOperation, error)
	ReleaseCancellation(context.Context, uuid.UUID, string) error
	UpdateStatus(context.Context, uuid.UUID, string, model.RunStatus) error
	ClearRunner(context.Context, uuid.UUID, string) error
	CompleteRunCancellation(context.Context, uuid.UUID) error
	ListByRun(context.Context, uuid.UUID) ([]model.Operation, error)
}
type WorkflowStopper interface {
	StopWorkflow(context.Context, string, string) error
}
type RunnerCanceler interface {
	Cancel(context.Context, string, int) error
}
type Worker struct {
	runs       RunStore
	operations OperationStore
	tx         Transactor
	argo       WorkflowStopper
	runner     RunnerCanceler
	interval   time.Duration
	batch      int
	status     *statusupdate.StatusUpdateService
}

func New(runs RunStore, operations OperationStore, tx Transactor, argo WorkflowStopper, runner RunnerCanceler, status *statusupdate.StatusUpdateService, interval time.Duration, batch int) *Worker {
	return &Worker{runs: runs, operations: operations, tx: tx, argo: argo, runner: runner, status: status, interval: interval, batch: batch}
}
func (w *Worker) Run(ctx context.Context) {
	ticker := time.NewTicker(w.interval)
	defer ticker.Stop()
	for {
		if err := w.process(ctx); err != nil {
			slog.Warn("cancellation worker", "error", err)
		}
		select {
		case <-ctx.Done():
			return
		case <-ticker.C:
		}
	}
}
func (w *Worker) process(ctx context.Context) error {
	var runs []model.CancellingRun
	if err := w.tx.Do(ctx, func(ctx context.Context) error { var e error; runs, e = w.runs.ClaimCancelling(ctx, w.batch); return e }); err != nil {
		return err
	}
	for _, run := range runs {
		if run.WorkflowName != "" {
			if err := w.argo.StopWorkflow(ctx, run.WorkflowName, "Stopped by user"); err != nil {
				_ = w.releaseRun(ctx, run.RunID)
				continue
			}
		}
		if err := w.tx.Do(ctx, func(ctx context.Context) error {
			if err := w.runs.UpdateStatus(ctx, run.RunID, model.RunStatusCancelled); err != nil {
				return err
			}
			return w.operations.CompleteRunCancellation(ctx, run.RunID)
		}); err != nil {
			_ = w.releaseRun(ctx, run.RunID)
			continue
		}
		w.status.NotifyRunStatus(ctx, run.RunID.String(), model.RunStatusCancelled)
		var completed []model.Operation
		if err := w.tx.Do(ctx, func(ctx context.Context) error {
			var e error
			completed, e = w.operations.ListByRun(ctx, run.RunID)
			return e
		}); err == nil {
			for _, op := range completed {
				if op.Status == model.RunStatusCancelled {
					w.status.NotifyNodeStatus(ctx, run.RunID.String(), op.NodeID, model.RunStatusCancelled)
				}
			}
		}
	}
	var ops []model.CancellingOperation
	if err := w.tx.Do(ctx, func(ctx context.Context) error {
		var e error
		ops, e = w.operations.ClaimCancelling(ctx, w.batch)
		return e
	}); err != nil {
		return err
	}
	for _, op := range ops {
		if op.RunnerAddress == "" || op.RunnerPort == 0 {
			if err := w.tx.Do(ctx, func(ctx context.Context) error {
				return w.operations.UpdateStatus(ctx, op.RunID, op.NodeID, model.RunStatusCancelled)
			}); err != nil {
				_ = w.releaseOp(ctx, op.RunID, op.NodeID)
			} else {
				w.status.NotifyNodeStatus(ctx, op.RunID.String(), op.NodeID, model.RunStatusCancelled)
			}
			continue
		}
		if err := w.runner.Cancel(ctx, op.RunnerAddress, op.RunnerPort); err != nil {
			_ = w.releaseOp(ctx, op.RunID, op.NodeID)
			continue
		}
		if err := w.tx.Do(ctx, func(ctx context.Context) error {
			if err := w.operations.UpdateStatus(ctx, op.RunID, op.NodeID, model.RunStatusCancelled); err != nil {
				return err
			}
			return w.operations.ClearRunner(ctx, op.RunID, op.NodeID)
		}); err != nil {
			_ = w.releaseOp(ctx, op.RunID, op.NodeID)
		} else {
			w.status.NotifyNodeStatus(ctx, op.RunID.String(), op.NodeID, model.RunStatusCancelled)
		}
	}
	return nil
}
func (w *Worker) releaseRun(ctx context.Context, id uuid.UUID) error {
	return w.tx.Do(ctx, func(ctx context.Context) error { return w.runs.ReleaseCancellation(ctx, id) })
}
func (w *Worker) releaseOp(ctx context.Context, id uuid.UUID, node string) error {
	return w.tx.Do(ctx, func(ctx context.Context) error { return w.operations.ReleaseCancellation(ctx, id, node) })
}
