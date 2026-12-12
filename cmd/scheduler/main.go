package main

import (
	"context"
	"log/slog"
	"net/http"
	"time"

	handler "github.com/AnarCom/p-graph/internal/api"
	gen "github.com/AnarCom/p-graph/internal/api/gen/scheduler"
	schedulerHandler "github.com/AnarCom/p-graph/internal/api/handler/scheduler"
	"github.com/AnarCom/p-graph/internal/client/argo"
	runnerClient "github.com/AnarCom/p-graph/internal/client/runner"
	"github.com/AnarCom/p-graph/internal/config"
	"github.com/AnarCom/p-graph/internal/kafka"
	linesKafka "github.com/AnarCom/p-graph/internal/kafka/lines"
	runKafka "github.com/AnarCom/p-graph/internal/kafka/run"
	"github.com/AnarCom/p-graph/internal/logging"
	"github.com/AnarCom/p-graph/internal/middleware"
	"github.com/AnarCom/p-graph/internal/service/statusupdate"
	"github.com/AnarCom/p-graph/internal/storage"
	artifactStorage "github.com/AnarCom/p-graph/internal/storage/artifact"
	operationStorage "github.com/AnarCom/p-graph/internal/storage/operation"
	pipelineStorage "github.com/AnarCom/p-graph/internal/storage/pipeline"
	runStorage "github.com/AnarCom/p-graph/internal/storage/run"
	cancellationWorker "github.com/AnarCom/p-graph/internal/worker/cancellation"
	runsWorker "github.com/AnarCom/p-graph/internal/worker/runs"
	"github.com/gorilla/mux"
	kafkago "github.com/segmentio/kafka-go"
)

func ensureTopic(ctx context.Context, brokers []string, topic string, cfgs ...kafkago.ConfigEntry) {
	for {
		if err := kafka.EnsureTopic(ctx, brokers, topic, cfgs...); err == nil {
			return
		} else {
			slog.Warn("kafka ensure topic", "error", err)
		}
		select {
		case <-ctx.Done():
			return
		case <-time.After(10 * time.Second):
		}
	}
}

func main() {
	cfg, err := config.Load()
	if err != nil {
		logging.Fatal("scheduler: load config", "error", err)
	}
	logging.Setup(cfg.Logging)

	ctx := context.Background()

	pool, err := storage.NewPool(ctx, cfg.DatabaseURL)
	if err != nil {
		logging.Fatal("scheduler: create pool", "error", err)
	}
	defer pool.Close()

	argoClient := argo.NewArgoClient(cfg.Argo.ServerURL, cfg.Argo.Namespace)

	pipelines := pipelineStorage.NewPipelinePostgresStorage(pool)
	artifacts := artifactStorage.NewArtifactPostgresStorage(pool)
	runs := runStorage.NewRunPostgresStorage()
	operations := operationStorage.NewOperationPostgresStorage()
	tx := storage.NewTransactor(pool)
	producer := runKafka.NewProducer(cfg.Kafka.Brokers, cfg.Kafka.Topic)
	defer func() {
		if err := producer.Close(); err != nil {
			slog.Warn("kafka producer close", "error", err)
		}
	}()
	go ensureTopic(ctx, cfg.Kafka.Brokers, cfg.Kafka.Topic)
	lineProducer := linesKafka.NewProducer(cfg.Kafka.Brokers, cfg.Kafka.LineTopic)
	defer func() {
		if err := lineProducer.Close(); err != nil {
			slog.Warn("kafka line producer close", "error", err)
		}
	}()
	go ensureTopic(ctx, cfg.Kafka.Brokers, cfg.Kafka.LineTopic,
		kafkago.ConfigEntry{ConfigName: "cleanup.policy", ConfigValue: "delete"},
		kafkago.ConfigEntry{ConfigName: "retention.ms", ConfigValue: "3600000"})
	statusUpdateService := statusupdate.NewStatusUpdateService(runs, operations, tx, producer)

	sources := runsWorker.S3Sources{
		Endpoint:        cfg.S3.Endpoint,
		Insecure:        !cfg.S3.UseSSL,
		CodeBucket:      cfg.S3.CodeBucket,
		InputsBucket:    cfg.S3.InputsBucket,
		OutputsBucket:   cfg.S3.OutputsBucket,
		CallbackBaseURL: cfg.CallbackBaseURL,
	}

	worker := runsWorker.NewWorker(pipelines, artifacts, runs, statusUpdateService, tx, argoClient, sources, runsWorker.WorkerConfig{
		PollInterval: time.Duration(cfg.Worker.PollIntervalSeconds) * time.Second,
		BatchSize:    cfg.Worker.BatchSize,
		Concurrency:  cfg.Worker.Concurrency,
	})
	go worker.Run(ctx)
	cancelWorker := cancellationWorker.New(runs, operations, tx, argoClient, runnerClient.NewRunnerClient(), statusUpdateService, 2*time.Second, cfg.Worker.BatchSize)
	go cancelWorker.Run(ctx)

	root := mux.NewRouter()
	root.Use(middleware.Logging, middleware.CORS)
	apiHandler := schedulerHandler.NewSchedulerHandler(statusUpdateService, operations, tx, lineProducer)
	root.PathPrefix("/").Handler(
		gen.HandlerFromMux(
			gen.NewStrictHandler(apiHandler, nil),
			handler.NewGorillaServeRouter(),
		),
	)

	srv := &http.Server{
		Addr:    cfg.ListenAddr,
		Handler: root,
	}

	slog.Info("scheduler listening", "addr", cfg.ListenAddr)
	if err := srv.ListenAndServe(); err != nil {
		logging.Fatal("scheduler: serve", "error", err)
	}
}
