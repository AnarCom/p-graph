package statusHandler

import (
	"context"
	"encoding/json"
	"errors"
	"log/slog"
	"net/http"

	"github.com/google/uuid"
	"github.com/gorilla/mux"

	"github.com/AnarCom/p-graph/internal/model"
	statusSvc "github.com/AnarCom/p-graph/internal/service/status"
	pgraphws "github.com/AnarCom/p-graph/internal/websocket"
)

type WebSocketConfig = pgraphws.Config

type StatusService interface {
	GetRunStatus(ctx context.Context, runID uuid.UUID) (model.RunStatus, error)
	GetRunSnapshot(ctx context.Context, runID uuid.UUID) (model.RunSnapshot, error)
}

type StatusStreamer interface {
	Stream(ctx context.Context, runID uuid.UUID) <-chan statusSvc.StreamEvent
}

type StatusHandler struct {
	statuses  StatusStreamer
	websocket pgraphws.Config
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
	pgraphws.Serve(w, r, h.websocket, "run status websocket", h.frames(r.Context(), runID))
}

func (h *StatusHandler) frames(ctx context.Context, runID uuid.UUID) <-chan pgraphws.Frame {
	events := h.statuses.Stream(ctx, runID)
	frames := make(chan pgraphws.Frame)
	go func() {
		defer close(frames)
		for event := range events {
			frame, ok := h.frame(runID, event)
			if !ok {
				return
			}
			select {
			case frames <- frame:
			case <-ctx.Done():
				return
			}
		}
	}()
	return frames
}

func (h *StatusHandler) frame(runID uuid.UUID, event statusSvc.StreamEvent) (pgraphws.Frame, bool) {
	if event.Err != nil {
		if !errors.Is(event.Err, statusSvc.ErrRunNotFound) {
			slog.Error("run status websocket: stream event", "run_id", runID, "error", event.Err)
		}
		payload, err := json.Marshal(ErrorMessage{Type: "error", Code: errorCode(event.Err)})
		if err != nil {
			slog.Error("run status websocket: marshal error frame", "error", err)
			return pgraphws.Frame{}, false
		}
		return pgraphws.Frame{Data: payload, Final: true}, true
	}
	payload, err := json.Marshal(stateToMessage(event.State))
	if err != nil {
		slog.Error("run status websocket: marshal frame", "run_id", runID, "error", err)
		return pgraphws.Frame{}, false
	}
	return pgraphws.Frame{Data: payload, Final: event.State.IsTerminal()}, true
}

func errorCode(err error) string {
	if errors.Is(err, statusSvc.ErrRunNotFound) {
		return "run_not_found"
	}
	return "internal_error"
}
