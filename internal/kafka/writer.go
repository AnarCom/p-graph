package kafka

import kafkago "github.com/segmentio/kafka-go"

func NewWriter(brokers []string, topic string) *kafkago.Writer {
	return &kafkago.Writer{
		Addr:                   kafkago.TCP(brokers...),
		Topic:                  topic,
		RequiredAcks:           kafkago.RequireAll,
		MaxAttempts:            10,
		AllowAutoTopicCreation: false,
	}
}
