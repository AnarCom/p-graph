package kafka

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"log/slog"
	"strings"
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

func ParseKey(key string) (runID, nodeID string) {
	if i := strings.Index(key, nodeKeySeparator); i >= 0 {
		return key[:i], key[i+len(nodeKeySeparator):]
	}
	return key, ""
}

type Producer struct {
	writer *kafkago.Writer
}

func NewProducer(brokers []string, topic string) *Producer {
	return &Producer{
		writer: &kafkago.Writer{
			Addr:                   kafkago.TCP(brokers...),
			Topic:                  topic,
			RequiredAcks:           kafkago.RequireAll,
			MaxAttempts:            10,
			AllowAutoTopicCreation: false,
		},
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
	value, err := json.Marshal(model.StatusEvent{
		Status:    status,
		UpdatedAt: time.Now(),
	})
	if err != nil {
		return fmt.Errorf("marshal status event: %w", err)
	}
	return p.writer.WriteMessages(ctx, kafkago.Message{
		Key:   []byte(key),
		Value: value,
	})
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
