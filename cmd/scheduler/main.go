package main

import (
	"context"
	"log"
	"net/http"
	"time"

	handler "github.com/AnarCom/p-graph/internal/api"
	gen "github.com/AnarCom/p-graph/internal/api/gen/scheduler"
	schedulerHandler "github.com/AnarCom/p-graph/internal/api/handler/scheduler"
	"github.com/AnarCom/p-graph/internal/client/argo"
	"github.com/AnarCom/p-graph/internal/config"
	"github.com/AnarCom/p-graph/internal/middleware"
	runSvc "github.com/AnarCom/p-graph/internal/service/run"
	"github.com/AnarCom/p-graph/internal/storage"
	artifactStorage "github.com/AnarCom/p-graph/internal/storage/artifact"
	pipelineStorage "github.com/AnarCom/p-graph/internal/storage/pipeline"
	runStorage "github.com/AnarCom/p-graph/internal/storage/run"
)

func main() {
	cfg, err := config.Load()
	if err != nil {
		log.Fatal(err)
	}

	ctx := context.Background()

	pool, err := storage.NewPool(ctx, cfg.DatabaseURL)
	if err != nil {
		log.Fatal(err)
	}
	defer pool.Close()

	argoClient := argo.NewArgoClient(cfg.Argo.ServerURL, cfg.Argo.Namespace)

	pipelines := pipelineStorage.NewPostgresStorage(pool)
	artifacts := artifactStorage.NewPostgresStorage(pool)
	runs := runStorage.NewPostgresStorage(pool)
	tx := storage.NewTransactor(pool)

	sources := runSvc.S3Sources{
		Endpoint:      cfg.S3.Endpoint,
		Insecure:      !cfg.S3.UseSSL,
		CodeBucket:    cfg.S3.CodeBucket,
		InputsBucket:  cfg.S3.InputsBucket,
		OutputsBucket: cfg.S3.OutputsBucket,
	}

	worker := runSvc.NewWorker(pipelines, artifacts, runs, tx, argoClient, sources, runSvc.WorkerConfig{
		PollInterval: time.Duration(cfg.Worker.PollIntervalSeconds) * time.Second,
		BatchSize:    cfg.Worker.BatchSize,
		Concurrency:  cfg.Worker.Concurrency,
	})
	go worker.Run(ctx)

	srv := &http.Server{
		Addr: cfg.ListenAddr,
		Handler: gen.HandlerFromMux(
			gen.NewStrictHandler(schedulerHandler.NewSchedulerHandler(), nil),
			handler.NewGorillaServeRouter(middleware.Logging, middleware.CORS),
		),
	}

	log.Printf("scheduler listening on %s", cfg.ListenAddr)
	if err := srv.ListenAndServe(); err != nil {
		log.Fatal(err)
	}
}
