package config

import (
	"fmt"
	"os"

	resources "github.com/AnarCom/p-graph/internal/validation/resources"
	"github.com/spf13/viper"
)

type ArgoConfig struct {
	ServerURL string `mapstructure:"server_url"`
	Namespace string `mapstructure:"namespace"`
}

type S3Config struct {
	Endpoint      string `mapstructure:"endpoint"`
	CodeBucket    string `mapstructure:"code_bucket"`
	InputsBucket  string `mapstructure:"inputs_bucket"`
	OutputsBucket string `mapstructure:"outputs_bucket"`
	LogsBucket    string `mapstructure:"logs_bucket"`
	UseSSL        bool   `mapstructure:"use_ssl"`
	AccessKey     string `mapstructure:"access_key"`
	SecretKey     string `mapstructure:"secret_key"`
}

type WorkerConfig struct {
	PollIntervalSeconds int `mapstructure:"poll_interval_seconds"`
	BatchSize           int `mapstructure:"batch_size"`
	Concurrency         int `mapstructure:"concurrency"`
}

type WebSocketConfig struct {
	WriteWaitSeconds        int `mapstructure:"write_wait_seconds"`
	PongWaitSeconds         int `mapstructure:"pong_wait_seconds"`
	PingPeriodSeconds       int `mapstructure:"ping_period_seconds"`
	CloseGracePeriodSeconds int `mapstructure:"close_grace_period_seconds"`
	MaxConnectionSeconds    int `mapstructure:"max_connection_seconds"`
}

type KafkaConfig struct {
	Brokers                     []string `mapstructure:"brokers"`
	Topic                       string   `mapstructure:"topic"`
	LineTopic                   string   `mapstructure:"line_topic"`
	ConsumerGroup               string   `mapstructure:"consumer_group"`
	RepositoryUpdateMaxAttempts int      `mapstructure:"repository_update_max_attempts"`
}

type LoggingConfig struct {
	Level  string `mapstructure:"log_level"`
	Format string `mapstructure:"log_format"`
}

type Config struct {
	UserComputeResources resources.Limits `mapstructure:"user_compute_resources"`
	PythonNodeResources  resources.Limits `mapstructure:"python_node_resources"`
	ListenAddr           string           `mapstructure:"listen_addr"`
	CallbackBaseURL      string           `mapstructure:"callback_base_url"`
	DatabaseURL          string           `mapstructure:"database_url"`
	Argo                 ArgoConfig       `mapstructure:"argo"`
	S3                   S3Config         `mapstructure:"s3"`
	Worker               WorkerConfig     `mapstructure:"worker"`
	WebSocket            WebSocketConfig  `mapstructure:"websocket"`
	Kafka                KafkaConfig      `mapstructure:"kafka"`
	Logging              LoggingConfig    `mapstructure:"logging"`
}

func Load() (*Config, error) {
	v := viper.New()
	v.SetDefault("kafka.repository_update_max_attempts", 3)
	v.BindEnv("database_url", "PGRAPH_DATABASE_URL")
	v.BindEnv("s3.access_key", "PGRAPH_S3_ACCESS_KEY")
	v.BindEnv("s3.secret_key", "PGRAPH_S3_SECRET_KEY")

	path := os.Getenv("CONFIG_PATH")

	v.SetConfigType("yaml")
	v.SetConfigFile(path)

	if err := v.ReadInConfig(); err != nil {
		return nil, err
	}

	var cfg Config
	if err := v.Unmarshal(&cfg); err != nil {
		return nil, err
	}
	if cfg.Kafka.RepositoryUpdateMaxAttempts < 1 {
		return nil, fmt.Errorf("kafka.repository_update_max_attempts must be greater than zero")
	}

	return &cfg, nil
}

func (cfg WebSocketConfig) Validate() error {
	for _, field := range []struct {
		name  string
		value int
	}{
		{name: "write_wait_seconds", value: cfg.WriteWaitSeconds},
		{name: "pong_wait_seconds", value: cfg.PongWaitSeconds},
		{name: "ping_period_seconds", value: cfg.PingPeriodSeconds},
		{name: "close_grace_period_seconds", value: cfg.CloseGracePeriodSeconds},
		{name: "max_connection_seconds", value: cfg.MaxConnectionSeconds},
	} {
		if field.value <= 0 {
			return fmt.Errorf("websocket.%s must be greater than zero", field.name)
		}
	}
	if cfg.PingPeriodSeconds >= cfg.PongWaitSeconds {
		return fmt.Errorf("websocket.ping_period_seconds must be less than websocket.pong_wait_seconds")
	}
	return nil
}

func (cfg Config) ValidateResources() error {
	return resources.ValidateHierarchy(cfg.PythonNodeResources, cfg.UserComputeResources)
}
