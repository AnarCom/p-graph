package nodeserver

import (
	"errors"
	"fmt"
	"os/exec"
	"syscall"
	"time"
)

const stopGracePeriod = 10 * time.Second

func runnerExitStatus(err error) (int, error) {
	var exitErr *exec.ExitError
	if !errors.As(err, &exitErr) {
		return 1, fmt.Errorf("wait for runner: %w", err)
	}
	if status, ok := exitErr.Sys().(syscall.WaitStatus); ok && status.Signaled() {
		return 128 + int(status.Signal()), nil
	}

	return exitErr.ExitCode(), nil
}

func stopProcessGroup(pid int, exited <-chan error) error {
	err := syscall.Kill(-pid, syscall.SIGTERM)
	if errors.Is(err, syscall.ESRCH) {
		if exited != nil {
			<-exited
		}
		return nil
	}
	if err != nil {
		return fmt.Errorf("stop runner process group: %w", err)
	}

	grace := time.NewTimer(stopGracePeriod)
	defer grace.Stop()

	select {
	case <-exited:
		exited = nil
		if errors.Is(syscall.Kill(-pid, 0), syscall.ESRCH) {
			return nil
		}
		<-grace.C
	case <-grace.C:
	}

	if err := syscall.Kill(-pid, syscall.SIGKILL); err != nil && !errors.Is(err, syscall.ESRCH) {
		return fmt.Errorf("kill runner process group: %w", err)
	}
	if exited != nil {
		<-exited
	}

	return nil
}
