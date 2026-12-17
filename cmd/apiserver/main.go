package main

import (
	"context"
	"log/slog"
	"net/http"
	"time"

	"github.com/google/uuid"

	handler "github.com/AnarCom/p-graph/internal/api"
	"github.com/AnarCom/p-graph/internal/api/docs"
	gen "github.com/AnarCom/p-graph/internal/api/gen/apiserver"
	artifactHandler "github.com/AnarCom/p-graph/internal/api/handler/artifact"
	folderHandler "github.com/AnarCom/p-graph/internal/api/handler/folder"
	linesHandler "github.com/AnarCom/p-graph/internal/api/handler/lines"
	logsHandler "github.com/AnarCom/p-graph/internal/api/handler/logs"
	outputsHandler "github.com/AnarCom/p-graph/internal/api/handler/outputs"
	pipelineHandler "github.com/AnarCom/p-graph/internal/api/handler/pipeline"
	runHandler "github.com/AnarCom/p-graph/internal/api/handler/run"
	statusHandler "github.com/AnarCom/p-graph/internal/api/handler/status"
	"github.com/AnarCom/p-graph/internal/broadcast"
	"github.com/AnarCom/p-graph/internal/client/argo"
	"github.com/AnarCom/p-graph/internal/config"
	linesKafka "github.com/AnarCom/p-graph/internal/kafka/lines"
	runKafka "github.com/AnarCom/p-graph/internal/kafka/run"
	"github.com/AnarCom/p-graph/internal/logging"
	"github.com/AnarCom/p-graph/internal/middleware"
	artifactSvc "github.com/AnarCom/p-graph/internal/service/artifact"
	folderSvc "github.com/AnarCom/p-graph/internal/service/folder"
	linesSvc "github.com/AnarCom/p-graph/internal/service/lines"
	logsSvc "github.com/AnarCom/p-graph/internal/service/logs"
	outputsSvc "github.com/AnarCom/p-graph/internal/service/outputs"
	pipelineSvc "github.com/AnarCom/p-graph/internal/service/pipeline"
	runSvc "github.com/AnarCom/p-graph/internal/service/run"
	statusSvc "github.com/AnarCom/p-graph/internal/service/status"
	"github.com/AnarCom/p-graph/internal/storage"
	artifactStorage "github.com/AnarCom/p-graph/internal/storage/artifact"
	folderStorage "github.com/AnarCom/p-graph/internal/storage/folder"
	"github.com/AnarCom/p-graph/internal/storage/inmemory"
	operationStorage "github.com/AnarCom/p-graph/internal/storage/operation"
	pipelineStorage "github.com/AnarCom/p-graph/internal/storage/pipeline"
	runStorage "github.com/AnarCom/p-graph/internal/storage/run"
	s3Storage "github.com/AnarCom/p-graph/internal/storage/s3"
	pgraphws "github.com/AnarCom/p-graph/internal/websocket"
	"github.com/gorilla/mux"
)

const APIBasePath = "/api/v1"

type httpServerHandler struct {
	*pipelineHandler.PipelineHandler
	*artifactHandler.ArtifactHandler
	*folderHandler.FolderHandler
	*linesHandler.LinesHandler
	*logsHandler.LogHandler
	*outputsHandler.OutputHandler
	*runHandler.RunHandler
	*statusHandler.StatusHandler
}

var _ gen.StrictServerInterface = (*httpServerHandler)(nil)

func main() {
	cfg, err := config.Load()
	if err != nil {
		logging.Fatal("apiserver: load config", "error", err)
	}
	logging.Setup(cfg.Logging)
	if err := cfg.ValidateResources(); err != nil {
		logging.Fatal("apiserver: invalid resource configuration", "error", err)
	}
	if err := cfg.WebSocket.Validate(); err != nil {
		logging.Fatal("apiserver: validate websocket config", "error", err)
	}

	ctx := context.Background()

	pool, err := storage.NewPool(ctx, cfg.DatabaseURL)
	if err != nil {
		logging.Fatal("apiserver: create pool", "error", err)
	}
	defer pool.Close()

	newStorage := func(bucket string) *s3Storage.ObjectStorage {
		s, err := s3Storage.NewObjectStorage(
			cfg.S3.Endpoint,
			cfg.S3.AccessKey,
			cfg.S3.SecretKey,
			bucket,
			cfg.S3.UseSSL,
		)
		if err != nil {
			logging.Fatal("apiserver: create s3 storage", "bucket", bucket, "error", err)
		}
		if err = s.EnsureBucket(ctx); err != nil {
			logging.Fatal("apiserver: ensure s3 bucket", "bucket", bucket, "error", err)
		}
		return s
	}

	codeObjects := newStorage(cfg.S3.CodeBucket)
	inputsObjects := newStorage(cfg.S3.InputsBucket)
	outputsObjects := newStorage(cfg.S3.OutputsBucket)
	logsObjects := newStorage(cfg.S3.LogsBucket)

	tx := storage.NewTransactor(pool)
	pipelines := pipelineStorage.NewPipelinePostgresStorage(pool)
	artifacts := artifactStorage.NewArtifactPostgresStorage(pool)
	folders := folderStorage.NewFolderPostgresStorage(pool)
	runs := runStorage.NewRunPostgresStorage()
	argoClient := argo.NewArgoClient(cfg.Argo.ServerURL, cfg.Argo.Namespace)

	runStateRepository := inmemory.New[uuid.UUID, statusSvc.RunState, statusSvc.StatusUpdate]()
	broadcaster := broadcast.New[statusSvc.RunState]()
	consumer := runKafka.NewConsumer(
		cfg.Kafka.Brokers, cfg.Kafka.Topic, cfg.Kafka.ConsumerGroup, cfg.Kafka.RepositoryUpdateMaxAttempts,
		runStateRepository, broadcaster,
	)
	go func() {
		consumer.Run(ctx)
		if err := consumer.Close(); err != nil {
			slog.Warn("apiserver: status consumer close", "error", err)
		}
	}()

	linesRepository := inmemory.New[uuid.UUID, linesSvc.LinesState, linesSvc.NodeLine]()
	linesBroadcaster := broadcast.New[linesSvc.LinesState]()
	lineConsumer := linesKafka.NewConsumer(
		cfg.Kafka.Brokers, cfg.Kafka.LineTopic, cfg.Kafka.ConsumerGroup, cfg.Kafka.RepositoryUpdateMaxAttempts,
		linesRepository, linesBroadcaster,
	)
	go func() {
		lineConsumer.Run(ctx)
		if err := lineConsumer.Close(); err != nil {
			slog.Warn("apiserver: line consumer close", "error", err)
		}
	}()

	wsConfig := pgraphws.Config{
		WriteWait:        time.Duration(cfg.WebSocket.WriteWaitSeconds) * time.Second,
		PongWait:         time.Duration(cfg.WebSocket.PongWaitSeconds) * time.Second,
		PingPeriod:       time.Duration(cfg.WebSocket.PingPeriodSeconds) * time.Second,
		CloseGracePeriod: time.Duration(cfg.WebSocket.CloseGracePeriodSeconds) * time.Second,
		MaxConnection:    time.Duration(cfg.WebSocket.MaxConnectionSeconds) * time.Second,
	}

	httpServer := &httpServerHandler{
		PipelineHandler: pipelineHandler.NewPipelineHandler(
			pipelineSvc.NewPipelineService(pipelines, tx, codeObjects, inputsObjects, cfg.PythonNodeResources),
		),
		ArtifactHandler: artifactHandler.NewArtifactHandler(
			artifactSvc.NewArtifactService(artifacts, tx, inputsObjects),
		),
		FolderHandler: folderHandler.NewFolderHandler(
			folderSvc.NewFolderService(folders, tx),
		),
		LogHandler: logsHandler.NewLogHandler(
			logsSvc.NewLogService(runs, tx, argoClient, logsObjects),
		),
		RunHandler: runHandler.NewRunHandler(
			runSvc.NewRunService(pipelines, artifacts, runs, tx, cfg.PythonNodeResources), runs, tx, runs, operationStorage.NewOperationPostgresStorage(),
		),
		OutputHandler: outputsHandler.NewOutputHandler(
			outputsSvc.NewOutputService(runs, pipelines, artifacts, tx, argoClient, inputsObjects, outputsObjects),
		),
		StatusHandler: statusHandler.NewStatusHandler(
			statusSvc.NewStatusService(runs, tx, runStateRepository, broadcaster),
			wsConfig,
		),
		LinesHandler: linesHandler.NewLinesHandler(
			linesSvc.NewService(linesRepository, linesBroadcaster),
			wsConfig,
		),
	}

	root := mux.NewRouter()
	docs.Register(root)
	root.HandleFunc(APIBasePath+"/runs/{runId}/status", httpServer.StatusHandler.GetRunStatus).Methods(http.MethodGet)
	root.HandleFunc(APIBasePath+"/runs/{runId}/lines", httpServer.LinesHandler.GetRunLines).Methods(http.MethodGet)

	httpRouter := mux.NewRouter()
	httpRouter.Use(middleware.Logging, middleware.CORS)
	httpRouter.PathPrefix("/").Handler(
		gen.HandlerFromMuxWithBaseURL(
			gen.NewStrictHandler(httpServer, nil),
			handler.NewGorillaServeRouter(),
			APIBasePath,
		),
	)
	root.PathPrefix("/").Handler(httpRouter)

	srv := &http.Server{
		Addr:    cfg.ListenAddr,
		Handler: root,
	}

	slog.Info("apiserver listening", "addr", cfg.ListenAddr)
	if err := srv.ListenAndServe(); err != nil {
		logging.Fatal("apiserver: serve", "error", err)
	}
}
