package operationStorage

import (
	"context"
	"errors"
	"fmt"
	"net"

	"github.com/AnarCom/p-graph/internal/model"
	"github.com/AnarCom/p-graph/internal/storage"
	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
)

type OperationPostgresStorage struct{}

func NewOperationPostgresStorage() *OperationPostgresStorage {
	return &OperationPostgresStorage{}
}

func (s *OperationPostgresStorage) RegisterRunner(ctx context.Context, runID uuid.UUID, nodeID, address string, port int) (bool, error) {
	if net.ParseIP(address) == nil || port < 1 || port > 65535 {
		return false, fmt.Errorf("invalid runner address")
	}
	conn, err := storage.ExecutorFrom(ctx)
	if err != nil {
		return false, err
	}
	runStatus, err := waitForSubmission(ctx, conn, runID)
	if errors.Is(err, storage.ErrNotFound) {
		return false, storage.ErrStatusUpdateIgnored
	}
	if err != nil {
		return false, err
	}
	switch runStatus {
	case model.RunStatusScheduled, model.RunStatusPending, model.RunStatusRunning:
	default:
		return false, storage.ErrStatusUpdateIgnored
	}

	var status model.RunStatus
	err = conn.QueryRow(ctx, `
		UPDATE operations SET runner_address = $3, runner_port = $4, updated_at = now()
		WHERE run_id = $1 AND node_id = $2
		  AND status IN ('Scheduled', 'Pending', 'Running', 'Cancelling', 'Cancelled')
		RETURNING status::text
	`, runID, nodeID, address, port).Scan(&status)
	if errors.Is(err, pgx.ErrNoRows) {
		return false, storage.ErrStatusUpdateIgnored
	}
	if err != nil {
		return false, fmt.Errorf("register runner: %w", err)
	}

	return status == model.RunStatusCancelling || status == model.RunStatusCancelled, nil
}

func waitForSubmission(ctx context.Context, conn storage.Conn, runID uuid.UUID) (model.RunStatus, error) {
	var status model.RunStatus
	err := conn.QueryRow(ctx, `
		SELECT status::text FROM runs WHERE id = $1 FOR KEY SHARE
	`, runID).Scan(&status)
	if errors.Is(err, pgx.ErrNoRows) {
		return "", storage.ErrNotFound
	}
	if err != nil {
		return "", fmt.Errorf("wait for workflow submission: %w", err)
	}

	return status, nil
}

func (s *OperationPostgresStorage) ClearRunner(ctx context.Context, runID uuid.UUID, nodeID string) error {
	conn, err := storage.ExecutorFrom(ctx)
	if err != nil {
		return err
	}
	_, err = conn.Exec(ctx, `UPDATE operations SET runner_address=NULL, runner_port=NULL, updated_at=now() WHERE run_id=$1 AND node_id=$2`, runID, nodeID)
	if err != nil {
		return fmt.Errorf("clear runner: %w", storage.ErrStorage)
	}
	return nil
}

func (s *OperationPostgresStorage) GetRunner(ctx context.Context, runID uuid.UUID, nodeID string) (string, int, bool, error) {
	conn, err := storage.ExecutorFrom(ctx)
	if err != nil {
		return "", 0, false, err
	}
	var address *string
	var port *int
	err = conn.QueryRow(ctx, `SELECT runner_address,runner_port FROM operations WHERE run_id=$1 AND node_id=$2`, runID, nodeID).Scan(&address, &port)
	if err != nil {
		return "", 0, false, fmt.Errorf("get runner: %w", storage.ErrStorage)
	}
	if address == nil || port == nil {
		return "", 0, false, nil
	}
	return *address, *port, true, nil
}

func (s *OperationPostgresStorage) Create(ctx context.Context, runID uuid.UUID, nodeID string, status model.RunStatus) error {
	conn, err := storage.ExecutorFrom(ctx)
	if err != nil {
		return err
	}
	_, err = conn.Exec(ctx, `
		INSERT INTO operations (
			run_id,
			node_id,
			status
		)
		VALUES ($1, $2, $3)
	`, runID, nodeID, status)
	if err != nil {
		return fmt.Errorf("create operation: %w", storage.ErrStorage)
	}
	return nil
}

func (s *OperationPostgresStorage) UpdateStatus(ctx context.Context, runID uuid.UUID, nodeID string, status model.RunStatus) error {
	conn, err := storage.ExecutorFrom(ctx)
	if err != nil {
		return err
	}
	tag, err := conn.Exec(ctx, `
		UPDATE operations
		SET status = $3::execution_status, updated_at = now(),
			started_at = CASE
				WHEN $3::execution_status = 'Running'::execution_status AND started_at IS NULL THEN now()
				ELSE started_at
			END,
			finished_at = CASE
				WHEN $3::execution_status IN ('Succeeded'::execution_status, 'Failed'::execution_status, 'Error'::execution_status, 'Cancelled'::execution_status, 'Omitted'::execution_status) THEN now()
				ELSE finished_at
			END
		WHERE run_id = $1 AND node_id = $2
		  AND (status NOT IN ('Cancelling'::execution_status, 'Cancelled'::execution_status) OR $3::execution_status = 'Cancelled'::execution_status)
		  AND status NOT IN ('Succeeded', 'Failed', 'Error', 'Cancelled', 'Omitted')
	`, runID, nodeID, status)
	if err != nil {
		return fmt.Errorf("update operation status: %w", storage.ErrStorage)
	}
	if tag.RowsAffected() == 0 {
		var current model.RunStatus
		err := conn.QueryRow(ctx, `SELECT status::text FROM operations WHERE run_id = $1 AND node_id = $2`, runID, nodeID).Scan(&current)
		if errors.Is(err, pgx.ErrNoRows) {
			return fmt.Errorf("operation %s/%s: %w", runID, nodeID, storage.ErrNotFound)
		}
		if err != nil {
			return fmt.Errorf("get operation status: %w", err)
		}
		if current.IsTerminal() || (status != model.RunStatusCancelled && current == model.RunStatusCancelling) {
			return fmt.Errorf("current operation status %s: %w", current, storage.ErrStatusUpdateIgnored)
		}
		return fmt.Errorf("operation status transition from %s to %s rejected: %w", current, status, storage.ErrStorage)
	}
	return nil
}

func (s *OperationPostgresStorage) RequestCancellation(ctx context.Context, runID uuid.UUID, nodeID string) (bool, error) {
	conn, err := storage.ExecutorFrom(ctx)
	if err != nil {
		return false, err
	}
	if _, err := waitForSubmission(ctx, conn, runID); err != nil {
		if errors.Is(err, storage.ErrNotFound) {
			return false, nil
		}
		return false, err
	}

	tag, err := conn.Exec(ctx, `UPDATE operations SET status='Cancelling', updated_at=now() WHERE run_id=$1 AND node_id=$2 AND status NOT IN ('Succeeded','Failed','Error','Cancelled','Omitted')`, runID, nodeID)
	if err != nil {
		return false, fmt.Errorf("request operation cancellation: %w", storage.ErrStorage)
	}
	return tag.RowsAffected() > 0, nil
}

func (s *OperationPostgresStorage) RequestAllCancellation(ctx context.Context, runID uuid.UUID) error {
	conn, err := storage.ExecutorFrom(ctx)
	if err != nil {
		return err
	}
	_, err = conn.Exec(ctx, `UPDATE operations SET status='Cancelling',updated_at=now() WHERE run_id=$1 AND status NOT IN ('Succeeded','Failed','Error','Cancelled','Omitted')`, runID)
	if err != nil {
		return fmt.Errorf("request operation cancellations: %w", storage.ErrStorage)
	}
	return nil
}

func (s *OperationPostgresStorage) CompleteRunCancellation(ctx context.Context, runID uuid.UUID) error {
	conn, err := storage.ExecutorFrom(ctx)
	if err != nil {
		return err
	}
	_, err = conn.Exec(ctx, `UPDATE operations SET status='Cancelled',finished_at=COALESCE(finished_at,now()),runner_address=NULL,runner_port=NULL,cancellation_claimed_at=NULL,updated_at=now() WHERE run_id=$1 AND status='Cancelling'`, runID)
	if err != nil {
		return fmt.Errorf("complete operation cancellations: %w", storage.ErrStorage)
	}
	return nil
}

func (s *OperationPostgresStorage) ClaimCancelling(ctx context.Context, limit int) ([]model.CancellingOperation, error) {
	conn, err := storage.ExecutorFrom(ctx)
	if err != nil {
		return nil, err
	}
	rows, err := conn.Query(ctx, `WITH claimed AS (SELECT o.id FROM operations o JOIN runs r ON r.id=o.run_id WHERE o.status='Cancelling' AND r.status<>'Cancelling' AND (o.cancellation_claimed_at IS NULL OR o.cancellation_claimed_at < now()-interval '1 minute') ORDER BY o.updated_at LIMIT $1 FOR UPDATE OF o SKIP LOCKED) UPDATE operations o SET cancellation_claimed_at=now() FROM claimed c, runs r WHERE o.id=c.id AND r.id=o.run_id RETURNING o.run_id,o.node_id,COALESCE(r.workflow_name,''),COALESCE(o.runner_address,''),COALESCE(o.runner_port,0)`, limit)
	if err != nil {
		return nil, fmt.Errorf("claim cancelling operations: %w", storage.ErrStorage)
	}
	defer rows.Close()
	out := make([]model.CancellingOperation, 0)
	for rows.Next() {
		var item model.CancellingOperation
		if err := rows.Scan(&item.RunID, &item.NodeID, &item.WorkflowName, &item.RunnerAddress, &item.RunnerPort); err != nil {
			return nil, fmt.Errorf("scan cancelling operation: %w", storage.ErrStorage)
		}
		out = append(out, item)
	}
	return out, rows.Err()
}

func (s *OperationPostgresStorage) ReleaseCancellation(ctx context.Context, runID uuid.UUID, nodeID string) error {
	conn, err := storage.ExecutorFrom(ctx)
	if err != nil {
		return err
	}
	_, err = conn.Exec(ctx, `UPDATE operations SET cancellation_claimed_at=NULL WHERE run_id=$1 AND node_id=$2 AND status='Cancelling'`, runID, nodeID)
	return err
}

func (s *OperationPostgresStorage) ListByRun(ctx context.Context, runID uuid.UUID) ([]model.Operation, error) {
	conn, err := storage.ExecutorFrom(ctx)
	if err != nil {
		return nil, err
	}
	rows, err := conn.Query(ctx, `
		SELECT run_id, node_id, status::text
		FROM operations
		WHERE run_id = $1
		ORDER BY node_id
	`, runID)
	if err != nil {
		return nil, fmt.Errorf("list operations: %w", storage.ErrStorage)
	}
	defer rows.Close()
	var result []model.Operation
	for rows.Next() {
		var item model.Operation
		if err := rows.Scan(&item.RunID, &item.NodeID, &item.Status); err != nil {
			return nil, fmt.Errorf("scan operation: %w", storage.ErrStorage)
		}
		result = append(result, item)
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("list operations: %w", storage.ErrStorage)
	}
	return result, nil
}
