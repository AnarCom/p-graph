package storage_test

import (
	"context"
	"os"
	"strings"
	"testing"

	"github.com/AnarCom/p-graph/internal/migrator"
	"github.com/AnarCom/p-graph/migrations"
	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/jackc/pgx/v5/stdlib"
)

// The old v2 schema had seven statuses and no runner/cancellation columns.
// Only tables needed to exercise the upgrade are included in this fixture.
const legacyExecutionSchema = `
CREATE TYPE execution_status AS ENUM ('Pending','Scheduled','Running','Succeeded','Failed','Error','Cancelled');
CREATE TABLE pipelines (id UUID PRIMARY KEY, name TEXT NOT NULL);
CREATE TABLE pipeline_revisions (pipeline_id UUID, revision INTEGER, definition JSONB, PRIMARY KEY(pipeline_id,revision));
CREATE TABLE runs (
    id UUID PRIMARY KEY, pipeline_id UUID NOT NULL, revision INTEGER NOT NULL,
    inputs JSONB NOT NULL DEFAULT '{}', status execution_status NOT NULL DEFAULT 'Pending',
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(), started_at TIMESTAMPTZ, finished_at TIMESTAMPTZ
);
CREATE TABLE operations (
    id UUID PRIMARY KEY, run_id UUID NOT NULL REFERENCES runs(id), node_id TEXT NOT NULL,
    status execution_status NOT NULL DEFAULT 'Pending', attempt INTEGER NOT NULL DEFAULT 1
);
`

func TestExecutionSchemaUpgrade(t *testing.T) {
	for _, initial := range []string{"legacy_v2", "already_updated_v2", "fresh"} {
		t.Run(initial, func(t *testing.T) {
			dsn := os.Getenv("PGRAPH_TEST_DATABASE_URL")
			if dsn == "" {
				t.Skip("set PGRAPH_TEST_DATABASE_URL for isolated PostgreSQL integration tests")
			}
			ctx := t.Context()
			admin, err := pgxpool.New(ctx, dsn)
			if err != nil {
				t.Fatal(err)
			}
			schema := "upgrade_" + strings.ReplaceAll(uuid.NewString(), "-", "")
			if _, err := admin.Exec(ctx, "CREATE SCHEMA "+schema); err != nil {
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
			cfg.ConnConfig.RuntimeParams["search_path"] = schema
			pool, err := pgxpool.NewWithConfig(ctx, cfg)
			if err != nil {
				t.Fatal(err)
			}
			t.Cleanup(pool.Close)
			exec := func(query string, args ...any) {
				t.Helper()
				if _, err := pool.Exec(ctx, query, args...); err != nil {
					t.Fatal(err)
				}
			}
			if initial == "legacy_v2" {
				exec(legacyExecutionSchema)
			} else if initial == "already_updated_v2" {
				for _, name := range []string{"000001_init.up.sql", "000002_node_catalog.up.sql"} {
					body, err := migrations.FS.ReadFile(name)
					if err != nil {
						t.Fatal(err)
					}
					exec(string(body))
				}
			}
			if initial != "fresh" {
				exec("CREATE TABLE schema_migrations (version BIGINT PRIMARY KEY, dirty BOOLEAN NOT NULL); INSERT INTO schema_migrations VALUES(2,false)")
			}
			pipeline, run, operation := uuid.New(), uuid.New(), uuid.New()
			seed := func() {
				exec("INSERT INTO pipelines(id,name) VALUES($1,'existing pipeline')", pipeline)
				exec("INSERT INTO pipeline_revisions(pipeline_id,revision,definition) VALUES($1,1,'{}')", pipeline)
				exec("INSERT INTO runs(id,pipeline_id,revision,inputs,status) VALUES($1,$2,1,'{\"source\":\"existing input\"}','Succeeded')", run, pipeline)
				exec("INSERT INTO operations(id,run_id,node_id,status) VALUES($1,$2,'existing node','Succeeded')", operation, run)
			}
			snapshot := func() [2]string {
				var result [2]string
				if err := pool.QueryRow(ctx, "SELECT (to_jsonb(r)-'cancellation_claimed_at')::text FROM runs r WHERE id=$1", run).Scan(&result[0]); err != nil {
					t.Fatal(err)
				}
				if err := pool.QueryRow(ctx, "SELECT (to_jsonb(o)-ARRAY['runner_address','runner_port','cancellation_claimed_at'])::text FROM operations o WHERE id=$1", operation).Scan(&result[1]); err != nil {
					t.Fatal(err)
				}
				return result
			}
			apply := func() {
				m, err := migrator.NewMigrator(migrations.FS, ".")
				if err != nil {
					t.Fatal(err)
				}
				db := stdlib.OpenDB(*cfg.ConnConfig.Copy())
				defer db.Close()
				if err := m.Apply(db); err != nil {
					t.Fatal(err)
				}
			}
			var before [2]string
			if initial != "fresh" {
				seed()
				before = snapshot()
			}
			apply()
			if initial == "fresh" {
				seed()
				before = snapshot()
			}
			// A second startup must be harmless and retain existing user data.
			apply()
			if after := snapshot(); after != before {
				t.Fatalf("existing rows changed: before=%v after=%v", before, after)
			}
			var version int
			var dirty bool
			if err := pool.QueryRow(ctx, "SELECT version,dirty FROM schema_migrations").Scan(&version, &dirty); err != nil {
				t.Fatal(err)
			}
			if version != 4 || dirty {
				t.Fatalf("migration state: version=%d dirty=%v", version, dirty)
			}
			newRun, newOperation := uuid.New(), uuid.New()
			exec("INSERT INTO runs(id,pipeline_id,revision) VALUES($1,$2,1)", newRun, pipeline)
			exec("INSERT INTO operations(id,run_id,node_id) VALUES($1,$2,'new node')", newOperation, newRun)
			var runStatus, nodeStatus string
			if err := pool.QueryRow(ctx, "SELECT r.status::text,o.status::text FROM runs r JOIN operations o ON o.run_id=r.id WHERE r.id=$1", newRun).Scan(&runStatus, &nodeStatus); err != nil {
				t.Fatal(err)
			}
			if runStatus != "Created" || nodeStatus != "Created" {
				t.Fatalf("new defaults: run=%s node=%s", runStatus, nodeStatus)
			}
			exec("UPDATE runs SET status='Cancelling',cancellation_claimed_at=now() WHERE id=$1", newRun)
			exec("UPDATE operations SET status='Omitted',runner_address='runner.local',runner_port=8080,cancellation_claimed_at=now() WHERE id=$1", newOperation)
			// Once real cancellation metadata exists, an additional startup must not reset it.
			apply()
			var preserved bool
			if err := pool.QueryRow(ctx, "SELECT r.status='Cancelling' AND r.cancellation_claimed_at IS NOT NULL AND o.status='Omitted' AND o.runner_address='runner.local' AND o.runner_port=8080 AND o.cancellation_claimed_at IS NOT NULL FROM runs r JOIN operations o ON o.run_id=r.id WHERE r.id=$1", newRun).Scan(&preserved); err != nil {
				t.Fatal(err)
			}
			if !preserved {
				t.Fatal("cancellation metadata changed after repeated migration")
			}
		})
	}
}
