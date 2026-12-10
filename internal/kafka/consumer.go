package kafka

import (
	"context"
	"encoding/json"
	"log/slog"
	"time"

	"github.com/google/uuid"
	kafkago "github.com/segmentio/kafka-go"

	"github.com/AnarCom/p-graph/internal/model"
	statusSvc "github.com/AnarCom/p-graph/internal/service/status"
)

type StatusView interface {
	Apply(key string, event model.StatusEvent) (uuid.UUID, bool)
	Get(runID uuid.UUID) (statusSvc.RunState, bool)
}

type StatusBroadcaster interface {
	Publish(runID uuid.UUID, state statusSvc.RunState)
}

type Consumer struct {
	reader      *kafkago.Reader
	view        StatusView
	broadcaster StatusBroadcaster
	logger      *slog.Logger
}

func NewConsumer(brokers []string, topic, groupID string, view StatusView, broadcaster StatusBroadcaster) *Consumer {
	groupID += "-" + uuid.NewString()
	logger := slog.With("component", "kafka_consumer", "topic", topic, "group_id", groupID)
	return &Consumer{
		reader: kafkago.NewReader(kafkago.ReaderConfig{
			Brokers:     brokers,
			GroupID:     groupID,
			Topic:       topic,
			StartOffset: kafkago.LastOffset,
		}),
		view:        view,
		broadcaster: broadcaster,
		logger:      logger,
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
		} else {
			runID, applied := c.view.Apply(key, event)
			if applied {
				if state, ok := c.view.Get(runID); ok {
					c.broadcaster.Publish(runID, state)
				}
			}
			logger.InfoContext(ctx, "kafka status event consumed",
				"status", event.Status, "updated_at", event.UpdatedAt, "applied", applied)
		}

		if err := c.reader.CommitMessages(ctx, message); err != nil && ctx.Err() == nil {
			logger.WarnContext(ctx, "kafka consumer commit failed", "error", err)
		}
	}
}

func (c *Consumer) Close() error {
	return c.reader.Close()
}
