package folderStorage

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

type FolderPostgresStorage struct {
	db storage.Conn
}

func NewFolderPostgresStorage(db storage.Conn) *FolderPostgresStorage {
	return &FolderPostgresStorage{db: db}
}

func (s *FolderPostgresStorage) Create(ctx context.Context, id uuid.UUID, f model.Folder) (model.Folder, error) {
	conn, err := storage.ExecutorFrom(ctx)
	if err != nil {
		return model.Folder{}, err
	}

	f.FolderID = id.String()
	err = conn.QueryRow(ctx, `
		INSERT INTO folders (id, parent_id, name)
		VALUES ($1, $2, $3)
		RETURNING created_at
	`, id, f.ParentID, f.Name).Scan(&f.CreatedAt)
	if err != nil {
		slog.Error("folder storage: create", "folder_id", id, "error", err)
		return model.Folder{}, fmt.Errorf("create folder: %w", storage.ErrStorage)
	}
	return f, nil
}

func (s *FolderPostgresStorage) Get(ctx context.Context, id uuid.UUID) (model.Folder, bool, error) {
	conn, err := storage.ExecutorFrom(ctx)
	if err != nil {
		return model.Folder{}, false, err
	}

	var f model.Folder
	err = conn.QueryRow(ctx, `
		SELECT id, parent_id, name, created_at
		FROM folders
		WHERE id = $1
	`, id).Scan(&f.FolderID, &f.ParentID, &f.Name, &f.CreatedAt)
	if errors.Is(err, pgx.ErrNoRows) {
		return model.Folder{}, false, nil
	}
	if err != nil {
		slog.Error("folder storage: get", "folder_id", id, "error", err)
		return model.Folder{}, false, fmt.Errorf("get folder: %w", storage.ErrStorage)
	}
	return f, true, nil
}

func (s *FolderPostgresStorage) List(ctx context.Context, parentID *string) ([]model.Folder, error) {
	conn, err := storage.ExecutorFrom(ctx)
	if err != nil {
		return nil, err
	}

	query := `
		SELECT id, parent_id, name, created_at
		FROM folders`
	args := []any{}
	if parentID != nil {
		query += ` WHERE parent_id = $1`
		args = append(args, *parentID)
	} else {
		query += ` WHERE parent_id IS NULL`
	}
	query += `
		ORDER BY created_at`

	rows, err := conn.Query(ctx, query, args...)
	if err != nil {
		slog.Error("folder storage: list", "error", err)
		return nil, fmt.Errorf("list folders: %w", storage.ErrStorage)
	}
	defer rows.Close()

	folders := make([]model.Folder, 0)
	for rows.Next() {
		var f model.Folder
		if err := rows.Scan(&f.FolderID, &f.ParentID, &f.Name, &f.CreatedAt); err != nil {
			slog.Error("folder storage: scan", "error", err)
			return nil, fmt.Errorf("list folders: %w", storage.ErrStorage)
		}
		folders = append(folders, f)
	}
	if err := rows.Err(); err != nil {
		slog.Error("folder storage: iterate", "error", err)
		return nil, fmt.Errorf("list folders: %w", storage.ErrStorage)
	}
	return folders, nil
}

func (s *FolderPostgresStorage) Update(ctx context.Context, id uuid.UUID, name *string, parentID *string) (model.Folder, bool, error) {
	conn, err := storage.ExecutorFrom(ctx)
	if err != nil {
		return model.Folder{}, false, err
	}

	var f model.Folder
	err = conn.QueryRow(ctx, `
		UPDATE folders
		SET name = COALESCE($2, name),
		    parent_id = $3
		WHERE id = $1
		RETURNING id, parent_id, name, created_at
	`, id, name, parentID).Scan(&f.FolderID, &f.ParentID, &f.Name, &f.CreatedAt)
	if errors.Is(err, pgx.ErrNoRows) {
		return model.Folder{}, false, nil
	}
	if err != nil {
		slog.Error("folder storage: update", "folder_id", id, "error", err)
		return model.Folder{}, false, fmt.Errorf("update folder: %w", storage.ErrStorage)
	}
	return f, true, nil
}

func (s *FolderPostgresStorage) Delete(ctx context.Context, id uuid.UUID) (bool, error) {
	conn, err := storage.ExecutorFrom(ctx)
	if err != nil {
		return false, err
	}

	tag, err := conn.Exec(ctx, `DELETE FROM folders WHERE id = $1`, id)
	if isForeignKeyViolation(err) {
		return false, ErrFolderInUse
	}
	if err != nil {
		slog.Error("folder storage: delete", "folder_id", id, "error", err)
		return false, fmt.Errorf("delete folder: %w", storage.ErrStorage)
	}
	return tag.RowsAffected() > 0, nil
}

func isForeignKeyViolation(err error) bool {
	var pgErr *pgconn.PgError
	return errors.As(err, &pgErr) && pgErr.Code == "23503"
}
