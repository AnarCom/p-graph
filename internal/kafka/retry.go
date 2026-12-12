package kafka

import (
	"context"
	"log/slog"
	"time"
)

func RetryRepositoryUpdate(ctx context.Context, logger *slog.Logger, maxAttempts int, update func() error) bool {
	for attempt := 1; attempt <= maxAttempts && ctx.Err() == nil; attempt++ {
		err := update()
		if err == nil {
			return true
		}
		if ctx.Err() != nil {
			return false
		}
		if attempt == maxAttempts {
			logger.ErrorContext(ctx, "kafka consumer repository update attempts exhausted", "attempts", attempt, "error", err)
			return false
		}
		logger.WarnContext(ctx, "kafka consumer repository update failed", "attempt", attempt, "max_attempts", maxAttempts, "error", err)
		select {
		case <-ctx.Done():
			return false
		case <-time.After(time.Second):
		}
	}
	return false
}
