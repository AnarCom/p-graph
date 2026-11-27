package runStorage

import (
	"context"
	"errors"
	"fmt"
	"log"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"

	"github.com/AnarCom/p-graph/internal/model"
	"github.com/AnarCom/p-graph/internal/storage"
)

type PostgresStorage struct {
	db storage.Conn
}

func NewPostgresStorage(db storage.Conn) *PostgresStorage {
	return &PostgresStorage{db: db}
}

func (s *PostgresStorage) Create(ctx context.Context, pipelineID uuid.UUID, revision int32, workflowName string, status model.RunStatus) (uuid.UUID, error) {
	conn, err := storage.ExecutorFrom(ctx)
	if err != nil {
		return uuid.Nil, err
	}

	var id uuid.UUID
	err = conn.QueryRow(ctx, `
		INSERT INTO runs (pipeline_id, revision, status, workflow_name)
		VALUES ($1, $2, $3, $4)
		RETURNING id
	`, pipelineID, revision, status, workflowName).Scan(&id)
	if err != nil {
		log.Printf("run storage: create %s: %v", workflowName, err)
		return uuid.Nil, fmt.Errorf("create run: %w", storage.ErrStorage)
	}
	return id, nil
}

func (s *PostgresStorage) GetWorkflowName(ctx context.Context, runID uuid.UUID) (string, bool, error) {
	conn, err := storage.ExecutorFrom(ctx)
	if err != nil {
		return "", false, err
	}

	var name string
	err = conn.QueryRow(ctx, `
		SELECT workflow_name FROM runs WHERE id = $1
	`, runID).Scan(&name)
	if errors.Is(err, pgx.ErrNoRows) {
		return "", false, nil
	}
	if err != nil {
		log.Printf("run storage: get workflow name %s: %v", runID, err)
		return "", false, fmt.Errorf("get run: %w", storage.ErrStorage)
	}
	return name, true, nil
}
