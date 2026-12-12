package config

import (
	"os"
	"path/filepath"
	"strings"
	"testing"
)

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
