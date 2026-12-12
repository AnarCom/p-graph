package linesHandler

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/AnarCom/p-graph/internal/broadcast"
	linesSvc "github.com/AnarCom/p-graph/internal/service/lines"
	"github.com/AnarCom/p-graph/internal/storage/inmemory"
	pgraphws "github.com/AnarCom/p-graph/internal/websocket"
	"github.com/google/uuid"
	"github.com/gorilla/mux"
	"github.com/gorilla/websocket"
)

type wsMessage struct {
	Type  string `json:"type"`
	Nodes []struct {
		NodeID string `json:"nodeId"`
		Line   int32  `json:"line"`
	} `json:"nodes"`
}

func newTestHandler(t *testing.T) (*httptest.Server, *inmemory.Repository[uuid.UUID, linesSvc.LinesState, linesSvc.NodeLine], *broadcast.Broadcaster[linesSvc.LinesState]) {
	t.Helper()
	repository := inmemory.New[uuid.UUID, linesSvc.LinesState, linesSvc.NodeLine]()
	broadcaster := broadcast.New[linesSvc.LinesState]()
	service := linesSvc.NewService(repository, broadcaster)
	handler := NewLinesHandler(service, pgraphws.Config{
		WriteWait:        time.Second,
		PongWait:         time.Second,
		PingPeriod:       250 * time.Millisecond,
		CloseGracePeriod: time.Second,
		MaxConnection:    time.Hour,
	})

	router := mux.NewRouter()
	router.HandleFunc("/runs/{runId}/lines", handler.GetRunLines).Methods(http.MethodGet)
	server := httptest.NewServer(router)
	t.Cleanup(server.Close)
	return server, repository, broadcaster
}

func dialLinesWS(t *testing.T, server *httptest.Server, runID uuid.UUID) *websocket.Conn {
	t.Helper()
	url := "ws" + strings.TrimPrefix(server.URL, "http") + "/runs/" + runID.String() + "/lines"
	conn, _, err := websocket.DefaultDialer.Dial(url, http.Header{"Origin": []string{"http://localhost:5173"}})
	if err != nil {
		t.Fatalf("dial websocket: %v", err)
	}
	t.Cleanup(func() {
		if err := conn.Close(); err != nil {
			t.Logf("close websocket: %v", err)
		}
	})
	return conn
}

func readMessage(t *testing.T, conn *websocket.Conn) wsMessage {
	t.Helper()
	if err := conn.SetReadDeadline(time.Now().Add(2 * time.Second)); err != nil {
		t.Fatalf("set read deadline: %v", err)
	}
	_, payload, err := conn.ReadMessage()
	if err != nil {
		t.Fatalf("read message: %v", err)
	}
	var message wsMessage
	if err := json.Unmarshal(payload, &message); err != nil {
		t.Fatalf("decode message %s: %v", payload, err)
	}
	return message
}

func TestInitialSnapshotOnConnect(t *testing.T) {
	runID := uuid.New()
	server, repository, _ := newTestHandler(t)
	storeTestLines(t, repository, runID, linesSvc.LinesState{Nodes: map[string]linesSvc.NodeLine{
		"train": {NodeID: "train", Line: 7, UpdatedAt: time.Unix(100, 0)},
	}})

	conn := dialLinesWS(t, server, runID)
	message := readMessage(t, conn)
	if message.Type != "node_lines" {
		t.Fatalf("message type = %q", message.Type)
	}
	if len(message.Nodes) != 1 || message.Nodes[0].NodeID != "train" || message.Nodes[0].Line != 7 {
		t.Fatalf("nodes = %+v", message.Nodes)
	}
}

func TestInitialSnapshotEmptyForUnknownRun(t *testing.T) {
	server, _, _ := newTestHandler(t)

	conn := dialLinesWS(t, server, uuid.New())
	message := readMessage(t, conn)
	if message.Type != "node_lines" || message.Nodes == nil || len(message.Nodes) != 0 {
		t.Fatalf("message = %+v, want empty node list", message)
	}
}

func storeTestLines(t *testing.T, v *inmemory.Repository[uuid.UUID, linesSvc.LinesState, linesSvc.NodeLine], runID uuid.UUID, state linesSvc.LinesState) {
	t.Helper()
	if _, _, err := v.LoadOrStore(t.Context(), runID, state); err != nil {
		t.Fatal(err)
	}
}

func applyAndPublish(t *testing.T, v *inmemory.Repository[uuid.UUID, linesSvc.LinesState, linesSvc.NodeLine], broadcaster *broadcast.Broadcaster[linesSvc.LinesState], runID uuid.UUID, line linesSvc.NodeLine) {
	t.Helper()
	state, changed, err := v.Apply(t.Context(), runID, line)
	if err != nil {
		t.Fatal(err)
	}
	if changed {
		broadcaster.Publish(runID, state)
	}
}

func TestLineUpdatesPushedToSubscriber(t *testing.T) {
	runID := uuid.New()
	server, repository, broadcaster := newTestHandler(t)
	storeTestLines(t, repository, runID, linesSvc.LinesState{})

	conn := dialLinesWS(t, server, runID)
	readMessage(t, conn)

	applyAndPublish(t, repository, broadcaster, runID, linesSvc.NodeLine{NodeID: "train", Line: 15, UpdatedAt: time.Unix(200, 0)})

	message := readMessage(t, conn)
	if message.Type != "node_lines" || len(message.Nodes) != 1 ||
		message.Nodes[0].NodeID != "train" || message.Nodes[0].Line != 15 {
		t.Fatalf("update frame = %+v", message)
	}

	applyAndPublish(t, repository, broadcaster, runID, linesSvc.NodeLine{NodeID: "train", Line: 16, UpdatedAt: time.Unix(300, 0)})

	message = readMessage(t, conn)
	if len(message.Nodes) != 1 || message.Nodes[0].Line != 16 {
		t.Fatalf("second frame = %+v", message)
	}
}

func TestDuplicateLineNotPushed(t *testing.T) {
	runID := uuid.New()
	server, repository, broadcaster := newTestHandler(t)
	storeTestLines(t, repository, runID, linesSvc.LinesState{})

	conn := dialLinesWS(t, server, runID)
	readMessage(t, conn)

	applyAndPublish(t, repository, broadcaster, runID, linesSvc.NodeLine{NodeID: "train", Line: 15, UpdatedAt: time.Unix(200, 0)})
	readMessage(t, conn)

	applyAndPublish(t, repository, broadcaster, runID, linesSvc.NodeLine{NodeID: "train", Line: 15, UpdatedAt: time.Unix(300, 0)})

	if err := conn.SetReadDeadline(time.Now().Add(300 * time.Millisecond)); err != nil {
		t.Fatalf("set read deadline: %v", err)
	}
	if _, _, err := conn.ReadMessage(); err == nil {
		t.Fatal("duplicate line must not be pushed")
	}
}
