package kafka

import (
	"context"
	"errors"
	"log/slog"
	"testing"
)

func TestRetryRepositoryUpdateStopsAtLimit(t *testing.T) {
	t.Parallel()
	logger := slog.New(slog.DiscardHandler)
	failed := errors.New("repository unavailable")
	attempts := 0
	ok := RetryRepositoryUpdate(t.Context(), logger, 2, func() error {
		attempts++
		return failed
	})
	if ok || attempts != 2 {
		t.Fatalf("RetryRepositoryUpdate = %v after %d attempts, want false after 2", ok, attempts)
	}
}

func TestRetryRepositoryUpdateStopsOnSuccess(t *testing.T) {
	t.Parallel()
	logger := slog.New(slog.DiscardHandler)
	failed := errors.New("repository unavailable")
	attempts := 0
	ok := RetryRepositoryUpdate(t.Context(), logger, 3, func() error {
		attempts++
		if attempts == 1 {
			return failed
		}
		return nil
	})
	if !ok || attempts != 2 {
		t.Fatalf("RetryRepositoryUpdate = %v after %d attempts, want true after 2", ok, attempts)
	}
}

func TestRetryRepositoryUpdateStopsOnCancel(t *testing.T) {
	t.Parallel()
	ctx, cancel := context.WithCancel(t.Context())
	defer cancel()
	logger := slog.New(slog.DiscardHandler)
	attempts := 0
	ok := RetryRepositoryUpdate(ctx, logger, 3, func() error {
		attempts++
		cancel()
		return ctx.Err()
	})
	if ok || attempts != 1 {
		t.Fatalf("RetryRepositoryUpdate = %v after %d attempts, want false after 1", ok, attempts)
	}
}
