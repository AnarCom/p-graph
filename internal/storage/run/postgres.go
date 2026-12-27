package runStorage

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"log/slog"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"

	"github.com/AnarCom/p-graph/internal/model"
	"github.com/AnarCom/p-graph/internal/storage"
)

type RunPostgresStorage struct{}

func NewRunPostgresStorage() *RunPostgresStorage {
	return &RunPostgresStorage{}
}

func (s *RunPostgresStorage) Create(ctx context.Context, pipelineID uuid.UUID, revision int32, inputs map[string]string) (uuid.UUID, error) {
	conn, err := storage.ExecutorFrom(ctx)
	if err != nil {
		return uuid.Nil, err
	}

	encoded, err := json.Marshal(inputs)
	if err != nil {
		return uuid.Nil, fmt.Errorf("encode inputs: %w", err)
	}

	var id uuid.UUID
	err = conn.QueryRow(ctx, `
		INSERT INTO runs (pipeline_id, revision, inputs)
		VALUES ($1, $2, $3)
		RETURNING id
	`, pipelineID, revision, encoded).Scan(&id)
	if err != nil {
		slog.Error("run storage: create", "pipeline_id", pipelineID, "revision", revision, "error", err)
		return uuid.Nil, fmt.Errorf("create run: %w", storage.ErrStorage)
	}
	return id, nil
}

func (s *RunPostgresStorage) ClaimScheduled(ctx context.Context, limit int) ([]model.PendingRun, error) {
	conn, err := storage.ExecutorFrom(ctx)
	if err != nil {
		return nil, err
	}

	rows, err := conn.Query(ctx, `
		UPDATE runs SET status = 'Scheduled', updated_at = now()
		WHERE id IN (
			SELECT id FROM runs
			WHERE status = 'Created'
			ORDER BY created_at
			LIMIT $1
			FOR UPDATE SKIP LOCKED
		)
		RETURNING id, pipeline_id, revision, inputs
	`, limit)
	if err != nil {
		slog.Error("run storage: claim created", "error", err)
		return nil, fmt.Errorf("claim created runs: %w", storage.ErrStorage)
	}
	defer rows.Close()

	var runs []model.PendingRun
	for rows.Next() {
		var run model.PendingRun
		var encoded []byte
		if err := rows.Scan(&run.RunID, &run.PipelineID, &run.Revision, &encoded); err != nil {
			slog.Error("run storage: scan claimed", "error", err)
			return nil, fmt.Errorf("scan claimed run: %w", storage.ErrStorage)
		}
		if err := json.Unmarshal(encoded, &run.Inputs); err != nil {
			slog.Error("run storage: decode inputs", "run_id", run.RunID, "error", err)
			return nil, fmt.Errorf("decode run inputs: %w", storage.ErrStorage)
		}
		runs = append(runs, run)
	}
	if err := rows.Err(); err != nil {
		slog.Error("run storage: claim created rows", "error", err)
		return nil, fmt.Errorf("claim created runs: %w", storage.ErrStorage)
	}

	return runs, nil
}

func (s *RunPostgresStorage) LockForSubmission(ctx context.Context, runID uuid.UUID) (bool, error) {
	conn, err := storage.ExecutorFrom(ctx)
	if err != nil {
		return false, err
	}
	var locked bool
	err = conn.QueryRow(ctx, `
		SELECT true FROM runs WHERE id = $1 AND status = 'Scheduled' FOR UPDATE
	`, runID).Scan(&locked)
	if errors.Is(err, pgx.ErrNoRows) {
		return false, nil
	}
	if err != nil {
		return false, fmt.Errorf("lock run for workflow submission: %w", err)
	}
	return locked, nil
}

func (s *RunPostgresStorage) AttachWorkflow(ctx context.Context, runID uuid.UUID, workflowName string) error {
	conn, err := storage.ExecutorFrom(ctx)
	if err != nil {
		return err
	}

	_, err = conn.Exec(ctx, `
		UPDATE runs SET workflow_name = $2, updated_at = now()
		WHERE id = $1
	`, runID, workflowName)
	if err != nil {
		slog.Error("run storage: attach workflow", "run_id", runID, "error", err)
		return fmt.Errorf("attach workflow name: %w", storage.ErrStorage)
	}
	return nil
}

func (s *RunPostgresStorage) UpdateStatus(ctx context.Context, runID uuid.UUID, status model.RunStatus) error {
	conn, err := storage.ExecutorFrom(ctx)
	if err != nil {
		return err
	}

	tag, err := conn.Exec(ctx, `
		UPDATE runs SET status = $2::execution_status, updated_at = now(),
			started_at = CASE WHEN $2::execution_status = 'Running'::execution_status AND started_at IS NULL THEN now() ELSE started_at END,
			finished_at = CASE WHEN $2::execution_status IN ('Succeeded'::execution_status, 'Failed'::execution_status, 'Error'::execution_status, 'Cancelled'::execution_status, 'Omitted'::execution_status) THEN now() ELSE finished_at END
		WHERE id = $1
		  AND (status NOT IN ('Cancelling'::execution_status, 'Cancelled'::execution_status) OR $2::execution_status = 'Cancelled'::execution_status)
			  AND status NOT IN ('Succeeded', 'Failed', 'Error', 'Cancelled', 'Omitted')
	`, runID, status)
	if err != nil {
		slog.Error("run storage: update status", "run_id", runID, "error", err)
		return fmt.Errorf("update run status: %w", storage.ErrStorage)
	}
	if tag.RowsAffected() == 0 {
		current, found, err := s.GetStatus(ctx, runID)
		if err != nil {
			return err
		}
		if !found {
			return fmt.Errorf("run %s: %w", runID, storage.ErrNotFound)
		}
		if current.IsTerminal() || (status != model.RunStatusCancelled && current == model.RunStatusCancelling) {
			return fmt.Errorf("current run status %s: %w", current, storage.ErrStatusUpdateIgnored)
		}
		return fmt.Errorf("run status transition from %s to %s rejected: %w", current, status, storage.ErrStorage)
	}
	return nil
}

func (s *RunPostgresStorage) RequestCancellation(ctx context.Context, runID uuid.UUID) (bool, error) {
	conn, err := storage.ExecutorFrom(ctx)
	if err != nil {
		return false, err
	}
	var accepted bool
	err = conn.QueryRow(ctx, `UPDATE runs SET status='Cancelling', updated_at=now() WHERE id=$1 AND status NOT IN ('Succeeded','Failed','Error','Cancelled') RETURNING true`, runID).Scan(&accepted)
	if errors.Is(err, pgx.ErrNoRows) {
		return false, nil
	}
	if err != nil {
		return false, fmt.Errorf("request run cancellation: %w", storage.ErrStorage)
	}
	return accepted, nil
}

func (s *RunPostgresStorage) ClaimCancelling(ctx context.Context, limit int) ([]model.CancellingRun, error) {
	conn, err := storage.ExecutorFrom(ctx)
	if err != nil {
		return nil, err
	}
	rows, err := conn.Query(ctx, `WITH claimed AS (SELECT id FROM runs WHERE status='Cancelling' AND (cancellation_claimed_at IS NULL OR cancellation_claimed_at < now()-interval '1 minute') AND (workflow_name IS NOT NULL OR updated_at < now()-interval '30 seconds') ORDER BY updated_at LIMIT $1 FOR UPDATE SKIP LOCKED) UPDATE runs r SET cancellation_claimed_at=now() FROM claimed c WHERE r.id=c.id RETURNING r.id, COALESCE(r.workflow_name,'')`, limit)
	if err != nil {
		return nil, fmt.Errorf("claim cancelling runs: %w", storage.ErrStorage)
	}
	defer rows.Close()
	out := make([]model.CancellingRun, 0)
	for rows.Next() {
		var item model.CancellingRun
		if err := rows.Scan(&item.RunID, &item.WorkflowName); err != nil {
			return nil, fmt.Errorf("scan cancelling run: %w", storage.ErrStorage)
		}
		out = append(out, item)
	}
	return out, rows.Err()
}

func (s *RunPostgresStorage) ReleaseCancellation(ctx context.Context, runID uuid.UUID) error {
	conn, err := storage.ExecutorFrom(ctx)
	if err != nil {
		return err
	}
	_, err = conn.Exec(ctx, `UPDATE runs SET cancellation_claimed_at=NULL WHERE id=$1 AND status='Cancelling'`, runID)
	return err
}

func (s *RunPostgresStorage) GetSnapshot(ctx context.Context, runID uuid.UUID) (model.RunSnapshot, bool, error) {
	conn, err := storage.ExecutorFrom(ctx)
	if err != nil {
		return model.RunSnapshot{}, false, err
	}
	var snapshot model.RunSnapshot
	err = conn.QueryRow(ctx, `SELECT id, status::text, updated_at FROM runs WHERE id = $1`, runID).Scan(&snapshot.RunID, &snapshot.Status, &snapshot.UpdatedAt)
	if errors.Is(err, pgx.ErrNoRows) {
		return model.RunSnapshot{}, false, nil
	}
	if err != nil {
		slog.Error("run storage: get snapshot", "run_id", runID, "error", err)
		return model.RunSnapshot{}, false, fmt.Errorf("get run snapshot: %w", storage.ErrStorage)
	}
	rows, err := conn.Query(ctx, `SELECT node_id, status::text, attempt, exit_code FROM operations WHERE run_id = $1 ORDER BY node_id`, runID)
	if err != nil {
		slog.Error("run storage: list snapshot operations", "run_id", runID, "error", err)
		return model.RunSnapshot{}, false, fmt.Errorf("list run operations: %w", storage.ErrStorage)
	}
	defer rows.Close()
	snapshot.Operations = make([]model.Operation, 0)
	for rows.Next() {
		var operation model.Operation
		var exitCode *int32
		if err := rows.Scan(&operation.NodeID, &operation.Status, &operation.Attempt, &exitCode); err != nil {
			return model.RunSnapshot{}, false, fmt.Errorf("scan run operation: %w", storage.ErrStorage)
		}
		operation.RunID = runID
		operation.ExitCode = exitCode
		snapshot.Operations = append(snapshot.Operations, operation)
	}
	if err := rows.Err(); err != nil {
		return model.RunSnapshot{}, false, fmt.Errorf("list run operations: %w", storage.ErrStorage)
	}
	return snapshot, true, nil
}

func (s *RunPostgresStorage) ListByPipeline(ctx context.Context, pipelineID uuid.UUID) ([]model.RunListItem, error) {
	conn, err := storage.ExecutorFrom(ctx)
	if err != nil {
		return nil, err
	}
	rows, err := conn.Query(ctx, `SELECT id, pipeline_id, revision, status::text, created_at FROM runs WHERE pipeline_id = $1 ORDER BY created_at DESC`, pipelineID)
	if err != nil {
		return nil, fmt.Errorf("list pipeline runs: %w", storage.ErrStorage)
	}
	defer rows.Close()
	result := make([]model.RunListItem, 0)
	for rows.Next() {
		var item model.RunListItem
		if err := rows.Scan(&item.RunID, &item.PipelineID, &item.Revision, &item.Status, &item.CreatedAt); err != nil {
			return nil, fmt.Errorf("scan pipeline run: %w", storage.ErrStorage)
		}
		result = append(result, item)
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("list pipeline runs: %w", storage.ErrStorage)
	}
	return result, nil
}

func (s *RunPostgresStorage) Get(ctx context.Context, runID uuid.UUID) (model.RunRow, bool, error) {
	conn, err := storage.ExecutorFrom(ctx)
	if err != nil {
		return model.RunRow{}, false, err
	}

	var run model.RunRow
	var encoded []byte
	var workflowName *string
	err = conn.QueryRow(ctx, `
		SELECT id, pipeline_id, revision, inputs, workflow_name, status::text
		FROM runs
		WHERE id = $1
	`, runID).Scan(&run.RunID, &run.PipelineID, &run.Revision, &encoded, &workflowName, &run.Status)
	if errors.Is(err, pgx.ErrNoRows) {
		return model.RunRow{}, false, nil
	}
	if err != nil {
		slog.Error("run storage: get", "run_id", runID, "error", err)
		return model.RunRow{}, false, fmt.Errorf("get run: %w", storage.ErrStorage)
	}
	if err := json.Unmarshal(encoded, &run.Inputs); err != nil {
		slog.Error("run storage: decode inputs", "run_id", runID, "error", err)
		return model.RunRow{}, false, fmt.Errorf("decode run inputs: %w", storage.ErrStorage)
	}
	if workflowName != nil {
		run.WorkflowName = *workflowName
	}
	return run, true, nil
}

func (s *RunPostgresStorage) GetStatus(ctx context.Context, runID uuid.UUID) (model.RunStatus, bool, error) {
	conn, err := storage.ExecutorFrom(ctx)
	if err != nil {
		return "", false, err
	}
	var status model.RunStatus
	err = conn.QueryRow(ctx, `
		SELECT status::text
		FROM runs
		WHERE id = $1
	`, runID).Scan(&status)
	if errors.Is(err, pgx.ErrNoRows) {
		return "", false, nil
	}
	if err != nil {
		slog.Error("run storage: get status", "run_id", runID, "error", err)
		return "", false, fmt.Errorf("get run status: %w", storage.ErrStorage)
	}
	return status, true, nil
}

func (s *RunPostgresStorage) GetWorkflowName(ctx context.Context, runID uuid.UUID) (string, bool, error) {
	conn, err := storage.ExecutorFrom(ctx)
	if err != nil {
		return "", false, err
	}

	var name *string
	err = conn.QueryRow(ctx, `
		SELECT workflow_name FROM runs WHERE id = $1
	`, runID).Scan(&name)
	if errors.Is(err, pgx.ErrNoRows) {
		return "", false, nil
	}
	if err != nil {
		slog.Error("run storage: get workflow name", "run_id", runID, "error", err)
		return "", false, fmt.Errorf("get run: %w", storage.ErrStorage)
	}
	if name == nil {
		return "", true, nil
	}
	return *name, true, nil
}
