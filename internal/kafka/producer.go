package kafka

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"log/slog"
	"time"

	kafkago "github.com/segmentio/kafka-go"

	"github.com/AnarCom/p-graph/internal/model"
)

const nodeKeySeparator = ":"

func RunKey(runID string) string {
	return runID
}

func NodeKey(runID, nodeID string) string {
	return runID + nodeKeySeparator + nodeID
}

type Producer struct {
	writer *kafkago.Writer
	logger *slog.Logger
}

func NewProducer(brokers []string, topic string) *Producer {
	logger := slog.With("component", "kafka_producer", "topic", topic)
	return &Producer{
		writer: &kafkago.Writer{
			Addr:                   kafkago.TCP(brokers...),
			Topic:                  topic,
			RequiredAcks:           kafkago.RequireAll,
			MaxAttempts:            10,
			AllowAutoTopicCreation: false,
		},
		logger: logger,
	}
}

func (p *Producer) Close() error {
	return p.writer.Close()
}

func (p *Producer) PublishRunStatus(ctx context.Context, runID string, status model.RunStatus) error {
	return p.publish(ctx, RunKey(runID), status)
}

func (p *Producer) PublishNodeStatus(ctx context.Context, runID, nodeID string, status model.RunStatus) error {
	return p.publish(ctx, NodeKey(runID, nodeID), status)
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

func EnsureTopic(ctx context.Context, brokers []string, topic string) error {
	conn, err := kafkago.DialContext(ctx, "tcp", brokers[0])
	if err != nil {
		return fmt.Errorf("dial kafka broker: %w", err)
	}
	defer func() {
		if err := conn.Close(); err != nil {
			slog.Warn("kafka conn close", "error", err)
		}
	}()

	err = conn.CreateTopics(kafkago.TopicConfig{
		Topic:             topic,
		NumPartitions:     1,
		ReplicationFactor: 1,
		ConfigEntries: []kafkago.ConfigEntry{
			{ConfigName: "cleanup.policy", ConfigValue: "compact"},
		},
	})
	if err != nil && !errors.Is(err, kafkago.TopicAlreadyExists) {
		return fmt.Errorf("create topic %s: %w", topic, err)
	}
	return nil
}
