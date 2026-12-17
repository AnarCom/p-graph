package config

import (
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestLoadEnvOverrides(t *testing.T) {
	settings := "listen_addr: \":8080\"\ndatabase_url: postgres://from-file@localhost:5432/pgraph\ns3:\n  endpoint: minio-service:9000\n"
	path := filepath.Join(t.TempDir(), "config.yaml")
	if err := os.WriteFile(path, []byte(settings), 0o600); err != nil {
		t.Fatal(err)
	}
	t.Setenv("CONFIG_PATH", path)
	t.Setenv("PGRAPH_DATABASE_URL", "postgres://pgraph:secret@postgres.pgraph.svc:5432/pgraph")
	t.Setenv("PGRAPH_S3_ACCESS_KEY", "minioadmin")
	t.Setenv("PGRAPH_S3_SECRET_KEY", "rootpass")

	cfg, err := Load()
	if err != nil {
		t.Fatal(err)
	}
	if cfg.DatabaseURL != "postgres://pgraph:secret@postgres.pgraph.svc:5432/pgraph" {
		t.Fatalf("DatabaseURL = %q, want env value", cfg.DatabaseURL)
	}
	if cfg.S3.AccessKey != "minioadmin" {
		t.Fatalf("S3.AccessKey = %q, want env value", cfg.S3.AccessKey)
	}
	if cfg.S3.SecretKey != "rootpass" {
		t.Fatalf("S3.SecretKey = %q, want env value", cfg.S3.SecretKey)
	}
}

func TestLoadRepositoryUpdateMaxAttempts(t *testing.T) {
	for _, test := range []struct {
		name     string
		settings string
		want     int
	}{
		{name: "default", settings: "kafka:\n  topic: run-status\n", want: 3},
		{name: "configured", settings: "kafka:\n  repository_update_max_attempts: 5\n", want: 5},
		{name: "invalid", settings: "kafka:\n  repository_update_max_attempts: 0\n"},
	} {
		t.Run(test.name, func(t *testing.T) {
			path := filepath.Join(t.TempDir(), "config.yaml")
			if err := os.WriteFile(path, []byte(test.settings), 0o600); err != nil {
				t.Fatal(err)
			}
			t.Setenv("CONFIG_PATH", path)
			cfg, err := Load()
			if test.want == 0 {
				if err == nil || !strings.Contains(err.Error(), "kafka.repository_update_max_attempts") {
					t.Fatalf("Load error = %v, want invalid repository update attempts", err)
				}
				return
			}
			if err != nil {
				t.Fatal(err)
			}
			if got := cfg.Kafka.RepositoryUpdateMaxAttempts; got != test.want {
				t.Fatalf("RepositoryUpdateMaxAttempts = %d, want %d", got, test.want)
			}
		})
	}
}

func TestLoadPythonNodeResources(t *testing.T) {
	path := filepath.Join(t.TempDir(), "config.yaml")
	settings := "python_node_resources:\n  cpu: 2.5\n  ram: 4Gi\n  vram: '0'\n  disk_space: 10Gi\n"
	if err := os.WriteFile(path, []byte(settings), 0600); err != nil {
		t.Fatal(err)
	}
	t.Setenv("CONFIG_PATH", path)
	cfg, err := Load()
	if err != nil {
		t.Fatal(err)
	}
	if err := cfg.PythonNodeResources.Validate(); err != nil {
		t.Fatal(err)
	}
	if cfg.PythonNodeResources.CPU != 2.5 || cfg.PythonNodeResources.DiskSpace != "10Gi" {
		t.Fatalf("%+v", cfg.PythonNodeResources)
	}
}
