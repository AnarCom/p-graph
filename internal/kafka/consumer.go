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
}

func NewConsumer(brokers []string, topic, groupID string, view StatusView, broadcaster StatusBroadcaster) *Consumer {
	return &Consumer{
		reader: kafkago.NewReader(kafkago.ReaderConfig{
			Brokers:     brokers,
			GroupID:     groupID + "-" + uuid.NewString(),
			Topic:       topic,
			StartOffset: kafkago.LastOffset,
		}),
		view:        view,
		broadcaster: broadcaster,
	}
}

func (c *Consumer) Run(ctx context.Context) {
	for {
		message, err := c.reader.FetchMessage(ctx)
		if err != nil {
			if ctx.Err() != nil {
				return
			}
			slog.Warn("status consumer: fetch", "error", err)
			select {
			case <-ctx.Done():
				return
			case <-time.After(time.Second):
			}
			continue
		}

		var event model.StatusEvent
		if err := json.Unmarshal(message.Value, &event); err != nil {
			slog.Error("status consumer: decode key", "key", string(message.Key), "error", err)
		} else if runID, applied := c.view.Apply(string(message.Key), event); applied {
			if state, ok := c.view.Get(runID); ok {
				c.broadcaster.Publish(runID, state)
			}
		}

		if err := c.reader.CommitMessages(ctx, message); err != nil && ctx.Err() == nil {
			slog.Warn("status consumer: commit", "error", err)
		}
	}
}

func (c *Consumer) Close() error {
	return c.reader.Close()
}
