package statusHandler

import (
	"context"
	"encoding/json"
	"errors"
	"log"
	"net/http"
	"time"

	"github.com/AnarCom/p-graph/internal/middleware"
	"github.com/AnarCom/p-graph/internal/model"
	statusSvc "github.com/AnarCom/p-graph/internal/service/status"
	"github.com/google/uuid"
	"github.com/gorilla/mux"
	"github.com/gorilla/websocket"
)

var upgrader = websocket.Upgrader{
	CheckOrigin: middleware.CheckOrigin,
}

type StatusService interface {
	GetRunStatus(ctx context.Context, runID uuid.UUID) (model.RunStatus, error)
	GetRunSnapshot(ctx context.Context, runID uuid.UUID) (model.RunSnapshot, error)
}

type StatusHandler struct {
	statusSvc StatusService
	websocket WebSocketConfig
}

type WebSocketConfig struct {
	WriteWait        time.Duration
	PongWait         time.Duration
	PingPeriod       time.Duration
	CloseGracePeriod time.Duration
}

func NewStatusHandler(statuses StatusService, websocketConfig WebSocketConfig) *StatusHandler {
	return &StatusHandler{statusSvc: statuses, websocket: websocketConfig}
}

func (h *StatusHandler) GetRunStatus(w http.ResponseWriter, r *http.Request) {
	runID, err := uuid.Parse(mux.Vars(r)["runId"])
	if err != nil {
		http.Error(w, "invalid run ID", http.StatusBadRequest)
		return
	}
	if _, err := h.statusSvc.GetRunSnapshot(r.Context(), runID); err != nil {
		if errors.Is(err, statusSvc.ErrRunNotFound) {
			http.Error(w, err.Error(), http.StatusNotFound)
			return
		}
		log.Printf("run status websocket initial snapshot %s: %v", runID, err)
		http.Error(w, "failed to get run status", http.StatusInternalServerError)
		return
	}

	conn, err := upgrader.Upgrade(w, r, nil)
	if err != nil {
		log.Println(err)
		w.WriteHeader(http.StatusInternalServerError)
		return
	}
	defer conn.Close()

	if err := conn.SetReadDeadline(time.Now().Add(h.websocket.PongWait)); err != nil {
		log.Println(err)
		return
	}
	conn.SetPongHandler(func(string) error {
		return conn.SetReadDeadline(time.Now().Add(h.websocket.PongWait))
	})

	ctx, cancel := context.WithCancel(r.Context())
	defer cancel()

	requests := make(chan struct{}, 16)
	readErr := make(chan error, 1)
	readerDone := make(chan struct{})
	go func() {
		defer close(readerDone)
		for {
			if _, _, err := conn.ReadMessage(); err != nil {
				readErr <- err
				return
			}
			select {
			case requests <- struct{}{}:
			case <-ctx.Done():
				return
			}
		}
	}()

	ticker := time.NewTicker(h.websocket.PingPeriod)
	defer ticker.Stop()
	closeCode, peerClosed, err := h.runStatusLoop(ctx, conn, runID, requests, readErr, ticker.C)
	cancel()
	if err != nil {
		log.Printf("run status websocket: %v", err)
	}
	if !peerClosed {
		_ = conn.WriteControl(
			websocket.CloseMessage,
			websocket.FormatCloseMessage(closeCode, ""),
			time.Now().Add(h.websocket.WriteWait),
		)
		_ = conn.SetReadDeadline(time.Now().Add(h.websocket.CloseGracePeriod))
	}
	<-readerDone
}

func (h *StatusHandler) runStatusLoop(
	ctx context.Context,
	conn *websocket.Conn,
	runID uuid.UUID,
	requests <-chan struct{},
	readErr <-chan error,
	pings <-chan time.Time,
) (int, bool, error) {
	for {
		select {
		case <-requests:
			snapshot, err := h.statusSvc.GetRunSnapshot(ctx, runID)
			if err != nil {
				if errors.Is(err, statusSvc.ErrRunNotFound) {
					payload, _ := json.Marshal(ErrorMessage{Type: "error", Code: "run_not_found"})
					if writeErr := conn.WriteMessage(websocket.TextMessage, payload); writeErr != nil {
						return websocket.CloseInternalServerErr, false, writeErr
					}
					continue
				}
				log.Printf("run status websocket snapshot %s: %v", runID, err)
				return websocket.CloseInternalServerErr, false, err
			}
			if err := conn.SetWriteDeadline(time.Now().Add(h.websocket.WriteWait)); err != nil {
				return websocket.CloseInternalServerErr, false, err
			}
			payload, err := json.Marshal(snapshotToMessage(snapshot))
			if err != nil {
				return websocket.CloseInternalServerErr, false, err
			}
			if err := conn.WriteMessage(websocket.TextMessage, payload); err != nil {
				return websocket.CloseInternalServerErr, false, err
			}
		case <-pings:
			if err := conn.WriteControl(websocket.PingMessage, nil, time.Now().Add(h.websocket.WriteWait)); err != nil {
				return websocket.CloseGoingAway, false, err
			}
		case err := <-readErr:
			var closeErr *websocket.CloseError
			if errors.As(err, &closeErr) {
				return closeErr.Code, true, nil
			}
			return websocket.CloseGoingAway, false, err
		case <-ctx.Done():
			return websocket.CloseGoingAway, false, nil
		}
	}
}
