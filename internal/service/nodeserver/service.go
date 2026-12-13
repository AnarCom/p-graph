package nodeserver

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"os"
	"os/exec"
	"path/filepath"
	"sync"
	"syscall"
)

const defaultOutputDir = "/outputs"

type RunnerRegistry interface {
	Register(context.Context) (bool, error)
	Unregister(context.Context) error
}

type Service struct {
	registry RunnerRegistry

	mu        sync.Mutex
	cancelled chan struct{}
	finished  bool
}

func NewService(registry RunnerRegistry) *Service {
	return &Service{
		registry:  registry,
		cancelled: make(chan struct{}),
	}
}

func (s *Service) Run(ctx context.Context, command []string, outputs []string) (int, error) {
	if ctx.Err() != nil {
		return 143, nil
	}
	outputDir := os.Getenv("PGRAPH_OUTPUT_DIR")
	if outputDir == "" {
		outputDir = defaultOutputDir
	}
	if err := os.MkdirAll(outputDir, 0755); err != nil {
		return 1, fmt.Errorf("create output directory: %w", err)
	}

	cmd := exec.Command(command[0], command[1:]...)
	cmd.SysProcAttr = &syscall.SysProcAttr{Setpgid: true}
	cmd.Stdin, cmd.Stdout, cmd.Stderr = os.Stdin, os.Stdout, os.Stderr
	if err := cmd.Start(); err != nil {
		return 1, fmt.Errorf("start runner: %w", err)
	}

	exited := make(chan error, 1)
	go func() {
		exited <- cmd.Wait()
	}()

	registrationCtx, stopRegistration := context.WithCancel(ctx)
	registrationDone := make(chan struct{})
	go func() {
		defer close(registrationDone)
		s.Register(registrationCtx)
	}()
	defer func() {
		stopRegistration()
		<-registrationDone
		s.Unregister(context.Background())
	}()

	var waitErr error
	select {
	case waitErr = <-exited:
		exited = nil
	case <-ctx.Done():
	case <-s.cancelled:
	}

	cancelled := s.finish()
	if exited != nil || cancelled {
		return 143, stopProcessGroup(cmd.Process.Pid, exited)
	}
	if waitErr != nil {
		return runnerExitStatus(waitErr)
	}

	for _, name := range outputs {
		if _, err := os.Stat(filepath.Join(outputDir, name)); err != nil {
			if errors.Is(err, os.ErrNotExist) {
				return 1, fmt.Errorf("expected output %s was not created", name)
			}
			return 1, fmt.Errorf("check output %s: %w", name, err)
		}
	}

	return 0, nil
}

func (s *Service) Register(ctx context.Context) {
	cancel, err := s.registry.Register(ctx)
	if err != nil && !errors.Is(err, context.Canceled) {
		slog.Warn("register runner", "error", err)
	}

	if cancel {
		s.Cancel()
	}
}

func (s *Service) Unregister(ctx context.Context) {
	if err := s.registry.Unregister(ctx); err != nil {
		slog.Warn("unregister runner", "error", err)
	}
}

func (s *Service) Cancel() bool {
	s.mu.Lock()
	defer s.mu.Unlock()

	if s.finished {
		return false
	}

	select {
	case <-s.cancelled:
	default:
		close(s.cancelled)
	}

	return true
}

func (s *Service) finish() bool {
	s.mu.Lock()
	defer s.mu.Unlock()

	s.finished = true
	select {
	case <-s.cancelled:
		return true
	default:
		return false
	}
}
