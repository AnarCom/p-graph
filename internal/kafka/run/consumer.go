package run

import (
	"context"
	"encoding/json"
	"errors"
	"log/slog"
	"time"

	"github.com/google/uuid"
	kafkago "github.com/segmentio/kafka-go"

	"github.com/AnarCom/p-graph/internal/kafka"
	"github.com/AnarCom/p-graph/internal/model"
	statusSvc "github.com/AnarCom/p-graph/internal/service/status"
	"github.com/AnarCom/p-graph/internal/storage"
)

type RunStateRepository interface {
	Apply(ctx context.Context, runID uuid.UUID, update statusSvc.StatusUpdate) (statusSvc.RunState, bool, error)
}

type StatusBroadcaster interface {
	Publish(runID uuid.UUID, state statusSvc.RunState)
}

type Consumer struct {
	reader            *kafkago.Reader
	repository        RunStateRepository
	broadcaster       StatusBroadcaster
	logger            *slog.Logger
	updateMaxAttempts int
}

func NewConsumer(
	brokers []string,
	topic, groupID string,
	updateMaxAttempts int,
	repository RunStateRepository,
	broadcaster StatusBroadcaster,
) *Consumer {
	groupID += "-" + uuid.NewString()
	logger := slog.With("component", "kafka_consumer", "topic", topic, "group_id", groupID)
	return &Consumer{
		reader: kafkago.NewReader(kafkago.ReaderConfig{
			Brokers:     brokers,
			GroupID:     groupID,
			Topic:       topic,
			StartOffset: kafkago.LastOffset,
		}),
		repository:        repository,
		broadcaster:       broadcaster,
		logger:            logger,
		updateMaxAttempts: updateMaxAttempts,
	}
}

func (c *Consumer) Run(ctx context.Context) {
	for {
		message, err := c.reader.FetchMessage(ctx)
		if err != nil {
			if ctx.Err() != nil {
				return
			}
			c.logger.WarnContext(ctx, "kafka consumer fetch failed", "error", err)
			select {
			case <-ctx.Done():
				return
			case <-time.After(time.Second):
			}
			continue
		}

		key := string(message.Key)
		logger := c.logger.With("key", key, "partition", message.Partition, "offset", message.Offset)
		var event model.StatusEvent
		if err := json.Unmarshal(message.Value, &event); err != nil {
			logger.ErrorContext(ctx, "kafka status event decode failed", "error", err)
		} else if runID, nodeID, err := kafka.ParseKey(key); err == nil {
			if !kafka.RetryRepositoryUpdate(ctx, logger, c.updateMaxAttempts, func() error {
				state, applied, err := c.repository.Apply(ctx, runID, statusSvc.StatusUpdate{NodeID: nodeID, Event: event})
				if err != nil && !errors.Is(err, storage.ErrNotFound) {
					return err
				}
				if applied {
					c.broadcaster.Publish(runID, state)
				}
				logger.InfoContext(ctx, "kafka status event consumed",
					"status", event.Status, "updated_at", event.UpdatedAt, "applied", applied)
				return nil
			}) {
				return
			}
		}

		if err := c.reader.CommitMessages(ctx, message); err != nil && ctx.Err() == nil {
			logger.WarnContext(ctx, "kafka consumer commit failed", "error", err)
		}
	}
}

func (c *Consumer) Close() error {
	return c.reader.Close()
}
