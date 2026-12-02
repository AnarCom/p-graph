package operationStorage

import (
	"context"
	"fmt"

	"github.com/AnarCom/p-graph/internal/model"
	"github.com/AnarCom/p-graph/internal/storage"
	"github.com/google/uuid"
)

type OperationPostgresStorage struct{}

func NewOperationPostgresStorage() *OperationPostgresStorage {
	return &OperationPostgresStorage{}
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
				WHEN $3::execution_status IN ('Succeeded'::execution_status, 'Failed'::execution_status, 'Error'::execution_status, 'Cancelled'::execution_status) THEN now()
				ELSE finished_at
			END
		WHERE run_id = $1 AND node_id = $2
	`, runID, nodeID, status)
	if err != nil {
		return fmt.Errorf("update operation status: %w", storage.ErrStorage)
	}
	if tag.RowsAffected() == 0 {
		return fmt.Errorf("operation %s/%s not found: %w", runID, nodeID, storage.ErrStorage)
	}
	return nil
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
