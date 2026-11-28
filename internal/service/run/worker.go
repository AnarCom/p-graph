package runSvc

import (
	"context"
	"encoding/json"
	"log"
	"sync"
	"time"

	"github.com/google/uuid"

	"github.com/AnarCom/p-graph/internal/model"
)

type WorkflowSubmitter interface {
	SubmitWorkflow(ctx context.Context, workflow json.RawMessage) (string, error)
}

type RunWorkerRegistry interface {
	ClaimPending(ctx context.Context, limit int) ([]model.PendingRun, error)
	MarkScheduled(ctx context.Context, runID uuid.UUID, workflowName string) error
	MarkFailed(ctx context.Context, runID uuid.UUID) error
}

type WorkerConfig struct {
	PollInterval time.Duration
	BatchSize    int
	Concurrency  int
}

type Worker struct {
	store     RunStore
	artifacts ArtifactStore
	runs      RunWorkerRegistry
	tx        Transactor
	argo      WorkflowSubmitter
	sources   S3Sources
	cfg       WorkerConfig
}

func NewWorker(store RunStore, artifacts ArtifactStore, runs RunWorkerRegistry, tx Transactor, argo WorkflowSubmitter, sources S3Sources, cfg WorkerConfig) *Worker {
	return &Worker{store: store, artifacts: artifacts, runs: runs, tx: tx, argo: argo, sources: sources, cfg: cfg}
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
		log.Printf("run worker: claim: %v", err)
		return
	}
	if len(batch) == 0 {
		return
	}

	log.Printf("run worker: claimed %d pending runs", len(batch))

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
		batch, claimErr = w.runs.ClaimPending(ctx, w.cfg.BatchSize)
		return claimErr
	})
	return batch, err
}

func (w *Worker) process(ctx context.Context, run model.PendingRun) {
	var workflowName string
	err := w.tx.Do(ctx, func(ctx context.Context) error {
		res, err := resolveRun(ctx, w.store, w.artifacts, run.PipelineID, run.Revision, run.Inputs)
		if err != nil {
			return w.fail(ctx, run.RunID, err)
		}

		workflow, err := buildWorkflow(res.definition, run.PipelineID.String(), run.Revision, run.RunID.String(), res.resolved, res.contents, w.sources)
		if err != nil {
			return w.fail(ctx, run.RunID, err)
		}

		name, err := w.argo.SubmitWorkflow(ctx, workflow)
		if err != nil {
			return w.fail(ctx, run.RunID, err)
		}

		workflowName = name
		return w.runs.MarkScheduled(ctx, run.RunID, name)
	})
	if err != nil {
		log.Printf("run worker: run %s: %v", run.RunID, err)
		return
	}

	log.Printf("run worker: run %s scheduled as %s", run.RunID, workflowName)
}

func (w *Worker) fail(ctx context.Context, runID uuid.UUID, cause error) error {
	if err := w.runs.MarkFailed(ctx, runID); err != nil {
		return err
	}
	log.Printf("run worker: run %s failed: %v", runID, cause)
	return nil
}
