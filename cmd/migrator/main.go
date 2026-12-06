package main

import (
	"log/slog"

	"github.com/AnarCom/p-graph/internal/config"
	"github.com/AnarCom/p-graph/internal/logging"
	"github.com/AnarCom/p-graph/internal/migrator"
)

func main() {
	cfg, err := config.Load()
	if err != nil {
		logging.Fatal("migrator: load config", "error", err)
	}
	logging.Setup(cfg.Logging)

	if err := migrator.Apply(cfg.DatabaseURL); err != nil {
		logging.Fatal("migrator: apply", "error", err)
	}

	slog.Info("migrations applied")
}
