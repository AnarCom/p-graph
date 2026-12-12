package linesHandler

import (
	"context"
	"encoding/json"
	"log/slog"
	"net/http"

	"github.com/google/uuid"
	"github.com/gorilla/mux"

	linesSvc "github.com/AnarCom/p-graph/internal/service/lines"
	pgraphws "github.com/AnarCom/p-graph/internal/websocket"
)

type LinesStreamer interface {
	Stream(ctx context.Context, runID uuid.UUID) <-chan linesSvc.LinesState
}

type LinesHandler struct {
	lines     LinesStreamer
	websocket pgraphws.Config
}

func NewLinesHandler(lines LinesStreamer, websocketConfig pgraphws.Config) *LinesHandler {
	return &LinesHandler{lines: lines, websocket: websocketConfig}
}

func (h *LinesHandler) GetRunLines(w http.ResponseWriter, r *http.Request) {
	runID, err := uuid.Parse(mux.Vars(r)["runId"])
	if err != nil {
		http.Error(w, "invalid run ID", http.StatusBadRequest)
		return
	}
	pgraphws.Serve(w, r, h.websocket, "run lines websocket", h.frames(r.Context(), runID))
}

func (h *LinesHandler) frames(ctx context.Context, runID uuid.UUID) <-chan pgraphws.Frame {
	states := h.lines.Stream(ctx, runID)
	frames := make(chan pgraphws.Frame)
	go func() {
		defer close(frames)
		for state := range states {
			payload, err := json.Marshal(stateToMessage(state))
			if err != nil {
				slog.Error("run lines websocket: marshal frame", "run_id", runID, "error", err)
				return
			}
			select {
			case frames <- pgraphws.Frame{Data: payload}:
			case <-ctx.Done():
				return
			}
		}
	}()
	return frames
}

type LinesMessage struct {
	Type  string            `json:"type"`
	Nodes []NodeLineMessage `json:"nodes"`
}

type NodeLineMessage struct {
	NodeID string `json:"nodeId"`
	Line   int32  `json:"line"`
}

func stateToMessage(state linesSvc.LinesState) LinesMessage {
	nodes := make([]NodeLineMessage, 0, len(state.Nodes))
	for _, node := range state.Nodes {
		nodes = append(nodes, NodeLineMessage{NodeID: node.NodeID, Line: node.Line})
	}
	return LinesMessage{Type: "node_lines", Nodes: nodes}
}
