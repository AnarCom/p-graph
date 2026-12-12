package lines

import (
	"context"
	"encoding/json"
	"fmt"
	"time"

	kafkago "github.com/segmentio/kafka-go"

	"github.com/AnarCom/p-graph/internal/kafka"
	"github.com/AnarCom/p-graph/internal/model"
)

type Producer struct {
	writer *kafkago.Writer
}

func NewProducer(brokers []string, topic string) *Producer {
	writer := kafka.NewWriter(brokers, topic)
	writer.BatchSize = 1
	return &Producer{writer: writer}
}

func (p *Producer) Close() error {
	return p.writer.Close()
}

func (p *Producer) PublishNodeLine(ctx context.Context, runID, nodeID string, line int32) error {
	event := model.LineEvent{
		Line:      line,
		UpdatedAt: time.Now(),
	}
	value, err := json.Marshal(event)
	if err != nil {
		return fmt.Errorf("marshal line event: %w", err)
	}
	key := kafka.NodeKey(runID, nodeID)
	if err := p.writer.WriteMessages(ctx, kafkago.Message{
		Key:   []byte(key),
		Value: value,
	}); err != nil {
		return fmt.Errorf("publish line %d to kafka topic %q: %w", line, p.writer.Topic, err)
	}
	return nil
}
