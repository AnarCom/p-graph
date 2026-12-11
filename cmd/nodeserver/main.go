package main

import (
	"context"
	"errors"
	"fmt"
	"net"
	"net/http"
	"os"
	"os/signal"
	"strconv"
	"strings"
	"sync"
	"syscall"
	"time"

	nodeAPI "github.com/AnarCom/p-graph/internal/api/gen/nodeserver"
	schedulerAPI "github.com/AnarCom/p-graph/internal/api/gen/scheduler"
	nodeHandler "github.com/AnarCom/p-graph/internal/api/handler/nodeserver"
	"github.com/AnarCom/p-graph/internal/client/scheduler"
	"github.com/AnarCom/p-graph/internal/logging"
	"github.com/AnarCom/p-graph/internal/service/nodeserver"
)

const port = 8081

func main() {
	ctx, stop := signal.NotifyContext(context.Background(), syscall.SIGTERM, syscall.SIGINT)
	defer stop()

	exitCode, err := run(ctx, os.Args[1:])
	if err != nil {
		logging.Fatal("nodeserver: run", "error", err)
	}
	if exitCode != 0 {
		os.Exit(exitCode)
	}
}

func run(ctx context.Context, command []string) (int, error) {
	if len(command) == 0 {
		return 1, errors.New("nodeserver requires a runner command")
	}

	identity := schedulerAPI.RunnerRegistration{
		RunId:   os.Getenv("PGRAPH_RUN_ID"),
		NodeId:  os.Getenv("PGRAPH_NODE_ID"),
		Address: os.Getenv("POD_IP"),
		Port:    port,
	}
	if identity.RunId == "" || identity.NodeId == "" || net.ParseIP(identity.Address) == nil {
		return 1, errors.New("PGRAPH_RUN_ID, PGRAPH_NODE_ID and a valid POD_IP are required")
	}

	registry, err := scheduler.NewRegisterClient(os.Getenv("PGRAPH_SCHEDULER_URL"), identity)
	if err != nil {
		return 1, err
	}

	service := nodeserver.NewService(registry)
	handler := nodeHandler.NewHandler(service)
	server := &http.Server{
		Addr:              ":" + strconv.Itoa(port),
		Handler:           nodeAPI.Handler(nodeAPI.NewStrictHandler(handler, nil)),
		ReadHeaderTimeout: 5 * time.Second,
	}

	ctx, stop := context.WithCancel(ctx)
	defer stop()

	var background sync.WaitGroup
	var exitCode int
	var runErr error
	server.BaseContext = func(net.Listener) context.Context {
		background.Go(func() {
			exitCode, runErr = service.Run(ctx, command, strings.Fields(os.Getenv("PGRAPH_OUTPUTS")))
			runErr = errors.Join(runErr, server.Close())
		})
		return ctx
	}

	serveErr := server.ListenAndServe()
	stop()
	background.Wait()
	if !errors.Is(serveErr, http.ErrServerClosed) {
		return 1, errors.Join(runErr, fmt.Errorf("serve HTTP: %w", serveErr))
	}

	return exitCode, runErr
}
