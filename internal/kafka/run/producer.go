package run

import (
	"context"
	"encoding/json"
	"fmt"
	"log/slog"
	"time"

	kafkago "github.com/segmentio/kafka-go"

	"github.com/AnarCom/p-graph/internal/kafka"
	"github.com/AnarCom/p-graph/internal/model"
)

type Producer struct {
	writer *kafkago.Writer
	logger *slog.Logger
}

func NewProducer(brokers []string, topic string) *Producer {
	logger := slog.With("component", "kafka_producer", "topic", topic)
	writer := kafka.NewWriter(brokers, topic)
	// Status updates are on the submission/callback critical path. Keep
	// synchronous acknowledgements, but do not wait a second for a full batch.
	writer.BatchTimeout = 10 * time.Millisecond
	return &Producer{
		writer: writer,
		logger: logger,
	}
}

func (p *Producer) Close() error {
	return p.writer.Close()
}

func (p *Producer) PublishRunStatus(ctx context.Context, runID string, status model.RunStatus) error {
	return p.publish(ctx, kafka.RunKey(runID), status)
}

func (p *Producer) PublishNodeStatus(ctx context.Context, runID, nodeID string, status model.RunStatus) error {
	return p.publish(ctx, kafka.NodeKey(runID, nodeID), status)
}

func (p *Producer) publish(ctx context.Context, key string, status model.RunStatus) error {
	event := model.StatusEvent{
		Status:    status,
		UpdatedAt: time.Now(),
	}
	value, err := json.Marshal(event)
	if err != nil {
		return fmt.Errorf("marshal status event: %w", err)
	}
	if err := p.writer.WriteMessages(ctx, kafkago.Message{
		Key:   []byte(key),
		Value: value,
	}); err != nil {
		return fmt.Errorf("publish status %s to kafka topic %q: %w", status, p.writer.Topic, err)
	}
	p.logger.InfoContext(ctx, "kafka status event published",
		"key", key, "status", event.Status, "updated_at", event.UpdatedAt)
	return nil
}
