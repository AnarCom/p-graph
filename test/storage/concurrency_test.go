package storage_test

import (
	"context"
	"encoding/json"
	"errors"
	"os"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/AnarCom/p-graph/internal/model"
	"github.com/AnarCom/p-graph/internal/storage"
	operationStorage "github.com/AnarCom/p-graph/internal/storage/operation"
	pipelineStorage "github.com/AnarCom/p-graph/internal/storage/pipeline"
	runStorage "github.com/AnarCom/p-graph/internal/storage/run"
	"github.com/AnarCom/p-graph/migrations"
	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgxpool"
)

func database(t *testing.T) (*pgxpool.Pool, uuid.UUID) {
	t.Helper()
	dsn := os.Getenv("PGRAPH_TEST_DATABASE_URL")
	if dsn == "" {
		t.Skip("set PGRAPH_TEST_DATABASE_URL for isolated PostgreSQL integration tests")
	}
	ctx := t.Context()
	admin, err := pgxpool.New(ctx, dsn)
	if err != nil {
		t.Fatal(err)
	}
	schema := "test_" + strings.ReplaceAll(uuid.NewString(), "-", "")
	if _, err = admin.Exec(ctx, "CREATE SCHEMA "+schema); err != nil {
		admin.Close()
		t.Fatal(err)
	}
	t.Cleanup(func() {
		_, err := admin.Exec(context.Background(), "DROP SCHEMA "+schema+" CASCADE")
		admin.Close()
		if err != nil {
			t.Error(err)
		}
	})
	cfg, err := pgxpool.ParseConfig(dsn)
	if err != nil {
		t.Fatal(err)
	}
	cfg.MaxConns = 32
	cfg.ConnConfig.RuntimeParams["search_path"] = schema
	pool, err := pgxpool.NewWithConfig(ctx, cfg)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(pool.Close)
	sql, err := migrations.FS.ReadFile("000001_init.up.sql")
	if err != nil {
		t.Fatal(err)
	}
	if _, err = pool.Exec(ctx, string(sql)); err != nil {
		t.Fatal(err)
	}
	pipeline := uuid.New()
	if _, err = pool.Exec(ctx, "INSERT INTO pipelines(id,name) VALUES($1,'concurrent')", pipeline); err != nil {
		t.Fatal(err)
	}
	if _, err = pool.Exec(ctx, "INSERT INTO pipeline_revisions(pipeline_id,revision,definition) VALUES($1,1,'{}')", pipeline); err != nil {
		t.Fatal(err)
	}
	return pool, pipeline
}

func TestConcurrentRunsPreserveInputSnapshotsAndAtomicDefaults(t *testing.T) {
	pool, pipeline := database(t)
	ctx, cancel := context.WithTimeout(t.Context(), 20*time.Second)
	defer cancel()
	const count = 20
	pairs := make([]map[string]string, count)
	for i := range count {
		pairs[i] = map[string]string{}
		for _, key := range []string{"left", "right"} {
			id := uuid.NewString()
			pairs[i][key] = id
			if _, err := pool.Exec(ctx, "INSERT INTO artifacts(id,filename,size_bytes,s3_key) VALUES($1::uuid,'input',1,$1::text)", id); err != nil {
				t.Fatal(err)
			}
		}
	}
	transactor := storage.NewTransactor(pool)
	runs := runStorage.NewRunPostgresStorage()
	pipelines := pipelineStorage.NewPipelinePostgresStorage(pool)
	ready := make(chan struct{}, count)
	start := make(chan struct{})
	results := make(chan error, count)
	var wg sync.WaitGroup
	for i := range count {
		wg.Add(1)
		go func() {
			defer wg.Done()
			results <- transactor.Do(ctx, func(c context.Context) error {
				if _, err := runs.Create(c, pipeline, 1, pairs[i]); err != nil {
					ready <- struct{}{}
					return err
				}
				ready <- struct{}{}
				select {
				case <-start:
				case <-ctx.Done():
					return ctx.Err()
				}
				return pipelines.SetRevisionInputs(c, pipeline, 1, pairs[i])
			})
		}()
	}
	for range count {
		select {
		case <-ready:
		case <-ctx.Done():
			t.Fatal(ctx.Err())
		}
	}
	close(start)
	wg.Wait()
	close(results)
	for err := range results {
		if err != nil {
			t.Fatal(err)
		}
	}
	rows, err := pool.Query(ctx, "SELECT inputs FROM runs WHERE pipeline_id=$1", pipeline)
	if err != nil {
		t.Fatal(err)
	}
	defer rows.Close()
	seen := map[string]bool{}
	for rows.Next() {
		var raw []byte
		if err := rows.Scan(&raw); err != nil {
			t.Fatal(err)
		}
		var got map[string]string
		if err := json.Unmarshal(raw, &got); err != nil {
			t.Fatal(err)
		}
		matched := false
		for _, p := range pairs {
			if got["left"] == p["left"] && got["right"] == p["right"] {
				matched = true
				seen[p["left"]] = true
			}
		}
		if !matched {
			t.Fatal("run contains mixed inputs")
		}
	}
	if rows.Err() != nil {
		t.Fatal(rows.Err())
	}
	rows.Close()
	if len(seen) != count {
		t.Fatalf("only %d complete run snapshots", len(seen))
	}
	if err := transactor.Do(ctx, func(c context.Context) error {
		got, err := pipelines.GetRevisionInputs(c, pipeline, 1)
		if err != nil {
			return err
		}
		for _, p := range pairs {
			if got["left"] == p["left"] && got["right"] == p["right"] {
				return nil
			}
		}
		return errors.New("defaults mixed across concurrent transactions")
	}); err != nil {
		t.Fatal(err)
	}
}

func TestTerminalDatabaseStatesIgnoreLateAndDuplicateCallbacks(t *testing.T) {
	pool, pipeline := database(t)
	ctx := t.Context()
	tx := storage.NewTransactor(pool)
	runs := runStorage.NewRunPostgresStorage()
	ops := operationStorage.NewOperationPostgresStorage()
	for _, terminal := range []model.RunStatus{model.RunStatusSucceeded, model.RunStatusFailed, model.RunStatusError, model.RunStatusCancelled, model.RunStatusOmitted} {
		t.Run(string(terminal), func(t *testing.T) {
			var id uuid.UUID
			if err := tx.Do(ctx, func(c context.Context) error {
				var err error
				id, err = runs.Create(c, pipeline, 1, nil)
				if err != nil {
					return err
				}
				return ops.Create(c, id, "n0", model.RunStatusScheduled)
			}); err != nil {
				t.Fatal(err)
			}
			if err := tx.Do(ctx, func(c context.Context) error {
				if err := runs.UpdateStatus(c, id, terminal); err != nil {
					return err
				}
				return ops.UpdateStatus(c, id, "n0", terminal)
			}); err != nil {
				t.Fatal(err)
			}
			for _, late := range []model.RunStatus{model.RunStatusRunning, model.RunStatusPending, terminal} {
				for _, update := range []func(context.Context) error{func(c context.Context) error { return runs.UpdateStatus(c, id, late) }, func(c context.Context) error { return ops.UpdateStatus(c, id, "n0", late) }} {
					if err := tx.Do(ctx, update); !errors.Is(err, storage.ErrStatusUpdateIgnored) {
						t.Fatalf("late %s: %v", late, err)
					}
				}
			}
			var runStatus, nodeStatus string
			if err := pool.QueryRow(ctx, "SELECT r.status::text,o.status::text FROM runs r JOIN operations o ON o.run_id=r.id WHERE r.id=$1", id).Scan(&runStatus, &nodeStatus); err != nil {
				t.Fatal(err)
			}
			if runStatus != string(terminal) || nodeStatus != string(terminal) {
				t.Fatalf("regression: %s %s", runStatus, nodeStatus)
			}
		})
	}
}
