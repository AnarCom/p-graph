package statusHandler

import (
	"context"
	"encoding/json"
	"errors"
	"log/slog"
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

type StatusStreamer interface {
	Stream(ctx context.Context, runID uuid.UUID) <-chan statusSvc.StreamEvent
}

type StatusHandler struct {
	statuses  StatusStreamer
	websocket WebSocketConfig
}

type WebSocketConfig struct {
	WriteWait        time.Duration
	PongWait         time.Duration
	PingPeriod       time.Duration
	CloseGracePeriod time.Duration
	MaxConnection    time.Duration
}

func NewStatusHandler(statuses StatusStreamer, websocketConfig WebSocketConfig) *StatusHandler {
	return &StatusHandler{statuses: statuses, websocket: websocketConfig}
}

func (h *StatusHandler) GetRunStatus(w http.ResponseWriter, r *http.Request) {
	runID, err := uuid.Parse(mux.Vars(r)["runId"])
	if err != nil {
		http.Error(w, "invalid run ID", http.StatusBadRequest)
		return
	}

	conn, err := upgrader.Upgrade(w, r, nil)
	if err != nil {
			slog.Error("run status websocket: upgrade", "run_id", runID, "error", err)
		w.WriteHeader(http.StatusInternalServerError)
		return
	}
	defer func() {
		if err := conn.Close(); err != nil {
				slog.Warn("run status websocket: close conn", "error", err)
		}
	}()

	if err := conn.SetReadDeadline(time.Now().Add(h.websocket.PongWait)); err != nil {
			slog.Error("run status websocket: set read deadline", "run_id", runID, "error", err)
		return
	}
	conn.SetPongHandler(func(string) error {
		return conn.SetReadDeadline(time.Now().Add(h.websocket.PongWait))
	})

	ctx, cancel := context.WithCancel(r.Context())
	defer cancel()

	events := h.statuses.Stream(ctx, runID)

	readErr := make(chan error, 1)
	readerDone := make(chan struct{})
	go func() {
		defer close(readerDone)
		for {
			if _, _, err := conn.ReadMessage(); err != nil {
				readErr <- err
				return
			}
		}
	}()

	ticker := time.NewTicker(h.websocket.PingPeriod)
	defer ticker.Stop()
	lifetime := time.NewTimer(h.websocket.MaxConnection)
	defer lifetime.Stop()

	var closeCode int
	peerClosed := false
	closeSent := false
loop:
	for {
		select {
		case event, ok := <-events:
			if !ok {
				closeCode = websocket.CloseGoingAway
				break loop
			}
			if event.Err != nil {
				if !errors.Is(event.Err, statusSvc.ErrRunNotFound) {
					slog.Error("run status websocket: stream event", "run_id", runID, "error", event.Err)
				}
				h.writeErrorAndClose(conn, errorCode(event.Err))
				closeSent = true
				break loop
			}
			if err := h.writeFrame(conn, event.State); err != nil {
				slog.Error("run status websocket: write frame", "run_id", runID, "error", err)
				closeCode = websocket.CloseInternalServerErr
				break loop
			}
			if event.State.IsTerminal() {
				closeCode = websocket.CloseNormalClosure
				break loop
			}
		case <-ticker.C:
			if err := conn.WriteControl(websocket.PingMessage, nil, time.Now().Add(h.websocket.WriteWait)); err != nil {
				closeCode = websocket.CloseGoingAway
				break loop
			}
		case <-lifetime.C:
			closeCode = websocket.CloseNormalClosure
			break loop
		case err := <-readErr:
			var closeErr *websocket.CloseError
			if errors.As(err, &closeErr) {
				closeCode = closeErr.Code
				peerClosed = true
			} else {
				closeCode = websocket.CloseGoingAway
			}
			break loop
		case <-ctx.Done():
			closeCode = websocket.CloseGoingAway
			break loop
		}
	}
	cancel()

	if !peerClosed && !closeSent {
		if err := conn.WriteControl(
			websocket.CloseMessage,
			websocket.FormatCloseMessage(closeCode, ""),
			time.Now().Add(h.websocket.WriteWait),
		); err != nil {
			slog.Warn("run status websocket: write close", "error", err)
		}
		if err := conn.SetReadDeadline(time.Now().Add(h.websocket.CloseGracePeriod)); err != nil {
			slog.Warn("run status websocket: set read deadline", "error", err)
		}
	}
	<-readerDone
}

func errorCode(err error) string {
	if errors.Is(err, statusSvc.ErrRunNotFound) {
		return "run_not_found"
	}
	return "internal_error"
}

func (h *StatusHandler) writeFrame(conn *websocket.Conn, state statusSvc.RunState) error {
	if err := conn.SetWriteDeadline(time.Now().Add(h.websocket.WriteWait)); err != nil {
		return err
	}
	payload, err := json.Marshal(stateToMessage(state))
	if err != nil {
		return err
	}
	return conn.WriteMessage(websocket.TextMessage, payload)
}

func (h *StatusHandler) writeErrorAndClose(conn *websocket.Conn, code string) {
	payload, err := json.Marshal(ErrorMessage{Type: "error", Code: code})
	if err != nil {
		slog.Error("run status websocket: marshal error frame", "error", err)
		return
	}
	if err := conn.SetWriteDeadline(time.Now().Add(h.websocket.WriteWait)); err != nil {
		slog.Error("run status websocket: set write deadline", "error", err)
		return
	}
	if err := conn.WriteMessage(websocket.TextMessage, payload); err != nil {
		slog.Error("run status websocket: write error frame", "error", err)
		return
	}
	if err := conn.WriteControl(
		websocket.CloseMessage,
		websocket.FormatCloseMessage(websocket.CloseNormalClosure, ""),
		time.Now().Add(h.websocket.WriteWait),
	); err != nil {
		slog.Warn("run status websocket: write close", "error", err)
	}
}
