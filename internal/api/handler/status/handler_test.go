package statusHandler

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/AnarCom/p-graph/internal/broadcast"
	"github.com/AnarCom/p-graph/internal/model"
	statusSvc "github.com/AnarCom/p-graph/internal/service/status"
	"github.com/AnarCom/p-graph/internal/storage/inmemory"
	"github.com/google/uuid"
	"github.com/gorilla/mux"
	"github.com/gorilla/websocket"
)

type fakeRunStore struct {
	snapshot model.RunSnapshot
	found    bool
	err      error
	calls    int
}

func (s *fakeRunStore) GetSnapshot(_ context.Context, _ uuid.UUID) (model.RunSnapshot, bool, error) {
	s.calls++
	return s.snapshot, s.found, s.err
}

type fakeTransactor struct{}

func (t *fakeTransactor) Do(ctx context.Context, fn func(ctx context.Context) error) error {
	return fn(ctx)
}

type wsMessage struct {
	Type   string `json:"type"`
	Code   string `json:"code"`
	Status string `json:"status"`
	Nodes  []struct {
		NodeID string `json:"nodeId"`
		Status string `json:"status"`
	} `json:"nodes"`
}

func newTestHandler(t *testing.T, store *fakeRunStore) (*httptest.Server, *inmemory.Repository[uuid.UUID, statusSvc.RunState, statusSvc.StatusUpdate], *broadcast.Broadcaster[statusSvc.RunState]) {
	t.Helper()
	repository := inmemory.New[uuid.UUID, statusSvc.RunState, statusSvc.StatusUpdate]()
	broadcaster := broadcast.New[statusSvc.RunState]()
	service := statusSvc.NewStatusService(store, &fakeTransactor{}, repository, broadcaster)
	handler := NewStatusHandler(service, WebSocketConfig{
		WriteWait:        time.Second,
		PongWait:         time.Second,
		PingPeriod:       250 * time.Millisecond,
		CloseGracePeriod: time.Second,
		MaxConnection:    time.Hour,
	})

	router := mux.NewRouter()
	router.HandleFunc("/runs/{runId}/status", handler.GetRunStatus).Methods(http.MethodGet)
	server := httptest.NewServer(router)
	t.Cleanup(server.Close)
	return server, repository, broadcaster
}

func dialStatusWS(t *testing.T, server *httptest.Server, runID uuid.UUID) *websocket.Conn {
	t.Helper()
	url := "ws" + strings.TrimPrefix(server.URL, "http") + "/runs/" + runID.String() + "/status"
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

func storeTestSnapshot(t *testing.T, v *inmemory.Repository[uuid.UUID, statusSvc.RunState, statusSvc.StatusUpdate], snapshot model.RunSnapshot) {
	t.Helper()
	if _, _, err := v.LoadOrStore(t.Context(), snapshot.RunID, statusSvc.NewRunState(snapshot)); err != nil {
		t.Fatal(err)
	}
}

func TestInitialSnapshotFromMemory(t *testing.T) {
	runID := uuid.New()
	server, repository, _ := newTestHandler(t, &fakeRunStore{})
	storeTestSnapshot(t, repository, model.RunSnapshot{
		RunID:     runID,
		Status:    model.RunStatusRunning,
		UpdatedAt: time.Unix(100, 0),
		Operations: []model.Operation{
			{RunID: runID, NodeID: "prepare", Status: model.RunStatusSucceeded},
		},
	})

	conn := dialStatusWS(t, server, runID)
	message := readMessage(t, conn)
	if message.Type != "run_status" || message.Status != "Running" {
		t.Fatalf("message = %+v", message)
	}
	if len(message.Nodes) != 1 || message.Nodes[0].NodeID != "prepare" {
		t.Fatalf("nodes = %+v", message.Nodes)
	}
}

func TestHydrationOnFirstRequest(t *testing.T) {
	runID := uuid.New()
	store := &fakeRunStore{
		found: true,
		snapshot: model.RunSnapshot{
			RunID:     runID,
			Status:    model.RunStatusPending,
			UpdatedAt: time.Unix(100, 0),
		},
	}
	server, _, _ := newTestHandler(t, store)

	conn := dialStatusWS(t, server, runID)
	message := readMessage(t, conn)
	if message.Status != "Pending" {
		t.Fatalf("message = %+v", message)
	}
	if store.calls != 1 {
		t.Fatalf("hydrate calls = %d, want 1", store.calls)
	}
}

func TestSecondConnectionHitsMemory(t *testing.T) {
	runID := uuid.New()
	store := &fakeRunStore{
		found: true,
		snapshot: model.RunSnapshot{
			RunID:     runID,
			Status:    model.RunStatusPending,
			UpdatedAt: time.Unix(100, 0),
		},
	}
	server, repository, _ := newTestHandler(t, store)

	first := dialStatusWS(t, server, runID)
	readMessage(t, first)
	if err := first.Close(); err != nil {
		t.Fatalf("close websocket: %v", err)
	}

	second := dialStatusWS(t, server, runID)
	readMessage(t, second)

	if store.calls != 1 {
		t.Fatalf("hydrate calls = %d, want 1 (second connection served from memory)", store.calls)
	}
	if _, found, err := repository.Get(t.Context(), runID); err != nil || !found {
		t.Fatalf("Get after hydration: found = %v, error = %v", found, err)
	}
}

func TestRunNotFoundSendsErrorFrame(t *testing.T) {
	runID := uuid.New()
	server, _, _ := newTestHandler(t, &fakeRunStore{found: false})

	conn := dialStatusWS(t, server, runID)
	message := readMessage(t, conn)
	if message.Type != "error" || message.Code != "run_not_found" {
		t.Fatalf("message = %+v", message)
	}
}

func TestClosesAfterRunAndNodesFinish(t *testing.T) {
	runID := uuid.New()
	server, repository, broadcaster := newTestHandler(t, &fakeRunStore{})
	storeTestSnapshot(t, repository, model.RunSnapshot{
		RunID:     runID,
		Status:    model.RunStatusRunning,
		UpdatedAt: time.Unix(100, 0),
		Operations: []model.Operation{
			{RunID: runID, NodeID: "prepare", Status: model.RunStatusRunning},
		},
	})

	conn := dialStatusWS(t, server, runID)
	readMessage(t, conn)

	run, applied, err := repository.Apply(t.Context(), runID, statusSvc.StatusUpdate{Event: model.StatusEvent{
		Status:    model.RunStatusSucceeded,
		UpdatedAt: time.Unix(200, 0),
	}})
	if err != nil || !applied {
		t.Fatalf("Apply: applied = %v, error = %v", applied, err)
	}
	broadcaster.Publish(runID, run)

	message := readMessage(t, conn)
	if message.Status != "Succeeded" || len(message.Nodes) != 1 || message.Nodes[0].Status != "Running" {
		t.Fatalf("run completion frame = %+v", message)
	}

	run, applied, err = repository.Apply(t.Context(), runID, statusSvc.StatusUpdate{
		NodeID: "prepare",
		Event: model.StatusEvent{
			Status:    model.RunStatusSucceeded,
			UpdatedAt: time.Unix(300, 0),
		},
	})
	if err != nil || !applied {
		t.Fatalf("Apply: applied = %v, error = %v", applied, err)
	}
	broadcaster.Publish(runID, run)

	message = readMessage(t, conn)
	if message.Status != "Succeeded" || len(message.Nodes) != 1 || message.Nodes[0].Status != "Succeeded" {
		t.Fatalf("final frame = %+v", message)
	}
	if _, _, err := conn.ReadMessage(); !websocket.IsCloseError(err, websocket.CloseNormalClosure) {
		t.Fatalf("expected normal closure after final frame, got %v", err)
	}
}

func TestClosesAfterInitialTerminalSnapshot(t *testing.T) {
	runID := uuid.New()
	server, _, _ := newTestHandler(t, &fakeRunStore{
		found: true,
		snapshot: model.RunSnapshot{
			RunID:     runID,
			Status:    model.RunStatusFailed,
			UpdatedAt: time.Unix(100, 0),
			Operations: []model.Operation{
				{RunID: runID, NodeID: "prepare", Status: model.RunStatusError},
				{RunID: runID, NodeID: "train", Status: model.RunStatusOmitted},
			},
		},
	})

	conn := dialStatusWS(t, server, runID)
	message := readMessage(t, conn)
	if message.Status != "Failed" || len(message.Nodes) != 2 ||
		message.Nodes[0].Status != "Error" || message.Nodes[1].Status != "Omitted" {
		t.Fatalf("initial terminal frame = %+v", message)
	}
	if _, _, err := conn.ReadMessage(); !websocket.IsCloseError(err, websocket.CloseNormalClosure) {
		t.Fatalf("expected normal closure after initial terminal frame, got %v", err)
	}
}

func TestAutoCloseAfterLifetime(t *testing.T) {
	runID := uuid.New()
	repository := inmemory.New[uuid.UUID, statusSvc.RunState, statusSvc.StatusUpdate]()
	broadcaster := broadcast.New[statusSvc.RunState]()
	service := statusSvc.NewStatusService(&fakeRunStore{}, &fakeTransactor{}, repository, broadcaster)
	handler := NewStatusHandler(service, WebSocketConfig{
		WriteWait:        time.Second,
		PongWait:         time.Second,
		PingPeriod:       time.Hour,
		CloseGracePeriod: time.Second,
		MaxConnection:    100 * time.Millisecond,
	})
	storeTestSnapshot(t, repository, model.RunSnapshot{RunID: runID, Status: model.RunStatusRunning, UpdatedAt: time.Unix(100, 0)})

	router := mux.NewRouter()
	router.HandleFunc("/runs/{runId}/status", handler.GetRunStatus).Methods(http.MethodGet)
	server := httptest.NewServer(router)
	t.Cleanup(server.Close)

	conn := dialStatusWS(t, server, runID)
	readMessage(t, conn)

	if err := conn.SetReadDeadline(time.Now().Add(2 * time.Second)); err != nil {
		t.Fatalf("set read deadline: %v", err)
	}
	if _, _, err := conn.ReadMessage(); err == nil {
		t.Fatal("connection must be closed after lifetime")
	}
}
