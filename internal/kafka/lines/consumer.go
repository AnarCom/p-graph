package lines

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
	linesSvc "github.com/AnarCom/p-graph/internal/service/lines"
	"github.com/AnarCom/p-graph/internal/storage"
)

type LinesRepository interface {
	Apply(ctx context.Context, runID uuid.UUID, line linesSvc.NodeLine) (linesSvc.LinesState, bool, error)
	LoadOrStore(ctx context.Context, runID uuid.UUID, state linesSvc.LinesState) (linesSvc.LinesState, bool, error)
}

type LineBroadcaster interface {
	Publish(runID uuid.UUID, state linesSvc.LinesState)
}

type Consumer struct {
	reader            *kafkago.Reader
	repository        LinesRepository
	broadcaster       LineBroadcaster
	logger            *slog.Logger
	updateMaxAttempts int
}

func NewConsumer(
	brokers []string,
	topic, groupID string,
	updateMaxAttempts int,
	repository LinesRepository,
	broadcaster LineBroadcaster,
) *Consumer {
	groupID += "-" + uuid.NewString()
	logger := slog.With("component", "kafka_line_consumer", "topic", topic, "group_id", groupID)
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
			c.logger.WarnContext(ctx, "kafka line consumer fetch failed", "error", err)
			select {
			case <-ctx.Done():
				return
			case <-time.After(time.Second):
			}
			continue
		}

		key := string(message.Key)
		logger := c.logger.With("key", key, "partition", message.Partition, "offset", message.Offset)
		var event model.LineEvent
		if err := json.Unmarshal(message.Value, &event); err != nil {
			logger.WarnContext(ctx, "kafka line event decode failed", "error", err)
		} else if runID, nodeID, err := kafka.ParseKey(key); err == nil && nodeID != "" {
			line := linesSvc.NodeLine{NodeID: nodeID, Line: event.Line, UpdatedAt: event.UpdatedAt}
			if !kafka.RetryRepositoryUpdate(ctx, logger, c.updateMaxAttempts, func() error {
				state, changed, err := c.applyLine(ctx, runID, line)
				if err == nil && changed {
					c.broadcaster.Publish(runID, state)
				}
				return err
			}) {
				return
			}
		}

		if err := c.reader.CommitMessages(ctx, message); err != nil && ctx.Err() == nil {
			logger.WarnContext(ctx, "kafka line consumer commit failed", "error", err)
		}
	}
}

func (c *Consumer) applyLine(ctx context.Context, runID uuid.UUID, line linesSvc.NodeLine) (linesSvc.LinesState, bool, error) {
	state, changed, err := c.repository.Apply(ctx, runID, line)
	if !errors.Is(err, storage.ErrNotFound) {
		return state, changed, err
	}
	initial, write, changed := (linesSvc.LinesState{}).Apply(line)
	if !write {
		return initial, false, nil
	}
	_, loaded, err := c.repository.LoadOrStore(ctx, runID, initial)
	if err != nil {
		return linesSvc.LinesState{}, false, err
	}
	if loaded {
		return c.repository.Apply(ctx, runID, line)
	}
	return initial, changed, nil
}

func (c *Consumer) Close() error {
	return c.reader.Close()
}
