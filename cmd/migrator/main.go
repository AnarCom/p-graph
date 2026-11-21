package main

import (
	"log"

	"github.com/AnarCom/p-graph/internal/config"
	"github.com/AnarCom/p-graph/internal/migrator"
)

func main() {
	cfg, err := config.Load()
	if err != nil {
		log.Fatal(err)
	}

	if err := migrator.Apply(cfg.DatabaseURL); err != nil {
		log.Fatal(err)
	}

	log.Printf("migrations applied")
}
