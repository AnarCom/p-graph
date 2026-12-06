package artifactStorage

import (
	"context"
	"errors"
	"fmt"
	"log/slog"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"

	"github.com/AnarCom/p-graph/internal/model"
	"github.com/AnarCom/p-graph/internal/storage"
)

var ErrFolderNotFound = errors.New("folder not found")

type ArtifactPostgresStorage struct {
	db storage.Conn
}

func NewArtifactPostgresStorage(db storage.Conn) *ArtifactPostgresStorage {
	return &ArtifactPostgresStorage{db: db}
}

func (s *ArtifactPostgresStorage) Create(ctx context.Context, id uuid.UUID, a model.Artifact) (model.Artifact, error) {
	conn, err := storage.ExecutorFrom(ctx)
	if err != nil {
		return model.Artifact{}, err
	}

	err = conn.QueryRow(ctx, `
		INSERT INTO artifacts (id, folder_id, filename, content_type, size_bytes, s3_key)
		VALUES ($1, $2, $3, $4, $5, $6)
		RETURNING created_at
	`, id, a.FolderID, a.Filename, a.ContentType, a.Size, a.S3Key).Scan(&a.CreatedAt)
	if isForeignKeyViolation(err) {
		return model.Artifact{}, ErrFolderNotFound
	}
	if err != nil {
		slog.Error("artifact storage: create", "artifact_id", id, "error", err)
		return model.Artifact{}, fmt.Errorf("create artifact: %w", storage.ErrStorage)
	}
	return a, nil
}

func (s *ArtifactPostgresStorage) GetArtifact(ctx context.Context, id uuid.UUID) (model.Artifact, bool, error) {
	conn, err := storage.ExecutorFrom(ctx)
	if err != nil {
		return model.Artifact{}, false, err
	}

	var a model.Artifact
	err = conn.QueryRow(ctx, `
		SELECT id, folder_id, filename, content_type, size_bytes, s3_key, created_at
		FROM artifacts
		WHERE id = $1
	`, id).Scan(&a.ArtifactID, &a.FolderID, &a.Filename, &a.ContentType, &a.Size, &a.S3Key, &a.CreatedAt)
	if errors.Is(err, pgx.ErrNoRows) {
		return model.Artifact{}, false, nil
	}
	if err != nil {
		slog.Error("artifact storage: get", "artifact_id", id, "error", err)
		return model.Artifact{}, false, fmt.Errorf("get artifact: %w", storage.ErrStorage)
	}
	return a, true, nil
}

func (s *ArtifactPostgresStorage) List(ctx context.Context, folderID *string) ([]model.Artifact, error) {
	conn, err := storage.ExecutorFrom(ctx)
	if err != nil {
		return nil, err
	}

	query := `
		SELECT id, folder_id, filename, content_type, size_bytes, s3_key, created_at
		FROM artifacts`
	args := []any{}
	if folderID != nil {
		query += ` WHERE folder_id = $1`
		args = append(args, *folderID)
	} else {
		query += ` WHERE folder_id IS NULL`
	}
	query += `
		ORDER BY created_at DESC`

	rows, err := conn.Query(ctx, query, args...)
	if err != nil {
		slog.Error("artifact storage: list", "error", err)
		return nil, fmt.Errorf("list artifacts: %w", storage.ErrStorage)
	}
	defer rows.Close()

	artifacts := make([]model.Artifact, 0)
	for rows.Next() {
		var a model.Artifact
		if err := rows.Scan(&a.ArtifactID, &a.FolderID, &a.Filename, &a.ContentType, &a.Size, &a.S3Key, &a.CreatedAt); err != nil {
			slog.Error("artifact storage: scan", "error", err)
			return nil, fmt.Errorf("list artifacts: %w", storage.ErrStorage)
		}
		artifacts = append(artifacts, a)
	}
	if err := rows.Err(); err != nil {
		slog.Error("artifact storage: iterate", "error", err)
		return nil, fmt.Errorf("list artifacts: %w", storage.ErrStorage)
	}
	return artifacts, nil
}

func (s *ArtifactPostgresStorage) UpdateFolder(ctx context.Context, id uuid.UUID, folderID *string) (model.Artifact, bool, error) {
	conn, err := storage.ExecutorFrom(ctx)
	if err != nil {
		return model.Artifact{}, false, err
	}

	var a model.Artifact
	err = conn.QueryRow(ctx, `
		UPDATE artifacts
		SET folder_id = $2
		WHERE id = $1
		RETURNING id, folder_id, filename, content_type, size_bytes, s3_key, created_at
	`, id, folderID).Scan(&a.ArtifactID, &a.FolderID, &a.Filename, &a.ContentType, &a.Size, &a.S3Key, &a.CreatedAt)
	if errors.Is(err, pgx.ErrNoRows) {
		return model.Artifact{}, false, nil
	}
	if isForeignKeyViolation(err) {
		return model.Artifact{}, false, ErrFolderNotFound
	}
	if err != nil {
		slog.Error("artifact storage: update folder", "artifact_id", id, "error", err)
		return model.Artifact{}, false, fmt.Errorf("update artifact folder: %w", storage.ErrStorage)
	}
	return a, true, nil
}

func (s *ArtifactPostgresStorage) Delete(ctx context.Context, id uuid.UUID) (bool, error) {
	conn, err := storage.ExecutorFrom(ctx)
	if err != nil {
		return false, err
	}

	tag, err := conn.Exec(ctx, `DELETE FROM artifacts WHERE id = $1`, id)
	if err != nil {
		slog.Error("artifact storage: delete", "artifact_id", id, "error", err)
		return false, fmt.Errorf("delete artifact: %w", storage.ErrStorage)
	}
	return tag.RowsAffected() > 0, nil
}

func isForeignKeyViolation(err error) bool {
	var pgErr *pgconn.PgError
	return errors.As(err, &pgErr) && pgErr.Code == "23503"
}
