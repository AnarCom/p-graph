package nodeserver

import (
	"context"
	"os"
	"path/filepath"
	"testing"
)

func TestCancelRunner(t *testing.T) {
	service := NewService(nil)

	if !service.Cancel() {
		t.Fatal("expected cancellation to be accepted")
	}

	if !service.finish() {
		t.Fatal("expected cancellation to be recorded")
	}

	if service.Cancel() {
		t.Fatal("accepted cancellation after the runner exited")
	}
}

func TestRunWithoutOutputsDoesNotCreateOutputDirectory(t *testing.T) {
	outputDir := filepath.Join(t.TempDir(), "outputs")
	t.Setenv("PGRAPH_OUTPUT_DIR", outputDir)

	service := NewService(testRunnerRegistry{})
	if code, err := service.Run(t.Context(), []string{"sh", "-c", "exit 0"}, nil); code != 0 || err != nil {
		t.Fatalf("run returned code %d, err %v", code, err)
	}
	if _, err := os.Stat(outputDir); !os.IsNotExist(err) {
		t.Fatalf("expected the output directory to remain absent, stat returned %v", err)
	}
}

type testRunnerRegistry struct{}

func (testRunnerRegistry) Register(context.Context) (bool, error) { return false, nil }
func (testRunnerRegistry) Unregister(context.Context) error       { return nil }
