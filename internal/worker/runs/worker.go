package runs

import (
	"context"
	"encoding/json"
	"log/slog"
	"sync"
	"time"

	"github.com/google/uuid"

	"github.com/AnarCom/p-graph/internal/model"
	runSvc "github.com/AnarCom/p-graph/internal/service/run"
	"github.com/AnarCom/p-graph/internal/service/statusupdate"
	"github.com/AnarCom/p-graph/internal/types"
)

type WorkflowSubmitter interface {
	SubmitWorkflow(ctx context.Context, workflow json.RawMessage) (string, error)
}

type RunWorkerRegistry interface {
	ClaimScheduled(ctx context.Context, limit int) ([]model.PendingRun, error)
	LockForSubmission(ctx context.Context, runID uuid.UUID) (bool, error)
	AttachWorkflow(ctx context.Context, runID uuid.UUID, workflowName string) error
}

type WorkerConfig struct {
	PollInterval time.Duration
	BatchSize    int
	Concurrency  int
}

type Worker struct {
	store               runSvc.RunStore
	artifacts           runSvc.ArtifactStore
	runs                RunWorkerRegistry
	statusUpdateService *statusupdate.StatusUpdateService
	tx                  runSvc.Transactor
	argo                WorkflowSubmitter
	sources             S3Sources
	cfg                 WorkerConfig
}

func NewWorker(store runSvc.RunStore, artifacts runSvc.ArtifactStore, runs RunWorkerRegistry, statusUpdateService *statusupdate.StatusUpdateService, tx runSvc.Transactor, argo WorkflowSubmitter, sources S3Sources, cfg WorkerConfig) *Worker {
	return &Worker{store: store, artifacts: artifacts, runs: runs, statusUpdateService: statusUpdateService, tx: tx, argo: argo, sources: sources, cfg: cfg}
}

func (w *Worker) Run(ctx context.Context) {
	ticker := time.NewTicker(w.cfg.PollInterval)
	defer ticker.Stop()

	for {
		select {
		case <-ctx.Done():
			return
		case <-ticker.C:
			w.tick(ctx)
		}
	}
}

func (w *Worker) tick(ctx context.Context) {
	batch, err := w.claim(ctx)
	if err != nil {
		slog.Warn("run worker: claim", "error", err)
		return
	}
	if len(batch) == 0 {
		return
	}

	slog.Info("run worker: claimed created runs", "count", len(batch))

	var wg sync.WaitGroup
	sem := make(chan struct{}, w.cfg.Concurrency)
	for _, run := range batch {
		wg.Add(1)
		go func(run model.PendingRun) {
			defer wg.Done()
			sem <- struct{}{}
			defer func() { <-sem }()
			w.process(ctx, run)
		}(run)
	}
	wg.Wait()
}

func (w *Worker) claim(ctx context.Context) ([]model.PendingRun, error) {
	var batch []model.PendingRun
	err := w.tx.Do(ctx, func(ctx context.Context) error {
		var claimErr error
		batch, claimErr = w.runs.ClaimScheduled(ctx, w.cfg.BatchSize)
		return claimErr
	})
	if err != nil {
		return nil, err
	}
	for _, run := range batch {
		w.statusUpdateService.NotifyRunStatus(ctx, run.RunID.String(), model.RunStatusScheduled)
	}
	return batch, nil
}

func (w *Worker) process(ctx context.Context, run model.PendingRun) {
	var workflowName string
	err := w.tx.Do(ctx, func(ctx context.Context) error {
		res, err := runSvc.ResolveRun(ctx, w.store, w.artifacts, run.PipelineID, run.Revision, run.Inputs)
		if err != nil {
			return w.fail(ctx, run.RunID, err)
		}

		workflow, err := buildWorkflow(res.Definition, run.PipelineID.String(), run.Revision, run.RunID.String(), res.Resolved, res.Contents, w.sources)
		if err != nil {
			return w.fail(ctx, run.RunID, err)
		}

		locked, err := w.runs.LockForSubmission(ctx, run.RunID)
		if err != nil || !locked {
			return err
		}

		for _, node := range res.Definition.Nodes {
			if node.Type == types.Python || node.Type == types.ConsolePrint {
				if err := w.statusUpdateService.CreateNode(ctx, run.RunID.String(), node.ID, model.RunStatusScheduled); err != nil {
					return w.fail(ctx, run.RunID, err)
				}
			}
		}
		name, err := w.argo.SubmitWorkflow(ctx, workflow)
		if err != nil {
			return w.fail(ctx, run.RunID, err)
		}

		workflowName = name
		return w.runs.AttachWorkflow(ctx, run.RunID, name)
	})
	if err != nil {
		slog.Error("run worker: process run", "run_id", run.RunID, "error", err)
		return
	}

	if workflowName != "" {
		slog.Info("run worker: run scheduled", "run_id", run.RunID, "workflow", workflowName)
	}
}

func (w *Worker) fail(ctx context.Context, runID uuid.UUID, cause error) error {
	if err := w.statusUpdateService.UpdateRunStatus(ctx, runID.String(), model.RunStatusFailed); err != nil {
		return err
	}
	slog.Error("run worker: run failed", "run_id", runID, "error", cause)
	return nil
}
