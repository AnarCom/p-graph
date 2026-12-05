package statusSvc

import (
	"sync"
	"time"

	"github.com/google/uuid"

	"github.com/AnarCom/p-graph/internal/model"
)

type NodeState struct {
	NodeID    string
	Status    model.RunStatus
	Attempt   int32
	ExitCode  *int32
	UpdatedAt time.Time
}

type RunState struct {
	RunID     uuid.UUID
	Status    model.RunStatus
	UpdatedAt time.Time
	Nodes     []NodeState
}

type View struct {
	mu    sync.RWMutex
	runs  map[uuid.UUID]*RunState
}

func NewView() *View {
	return &View{runs: map[uuid.UUID]*RunState{}}
}

func (v *View) Get(runID uuid.UUID) (RunState, bool) {
	v.mu.RLock()
	defer v.mu.RUnlock()
	run, ok := v.runs[runID]
	if !ok {
		return RunState{}, false
	}
	state := *run
	state.Nodes = append([]NodeState(nil), run.Nodes...)
	return state, true
}

func (v *View) PutSnapshot(snapshot model.RunSnapshot) RunState {
	v.mu.Lock()
	defer v.mu.Unlock()

	state := &RunState{
		RunID:     snapshot.RunID,
		Status:    snapshot.Status,
		UpdatedAt: snapshot.UpdatedAt,
		Nodes:     make([]NodeState, 0, len(snapshot.Operations)),
	}
	for _, operation := range snapshot.Operations {
		state.Nodes = append(state.Nodes, NodeState{
			NodeID:    operation.NodeID,
			Status:    operation.Status,
			Attempt:   operation.Attempt,
			ExitCode:  operation.ExitCode,
			UpdatedAt: snapshot.UpdatedAt,
		})
	}
	v.runs[snapshot.RunID] = state
	result := *state
	result.Nodes = append([]NodeState(nil), state.Nodes...)
	return result
}

func (v *View) Apply(key string, event model.StatusEvent) (uuid.UUID, bool) {
	runID, nodeID, ok := splitKey(key)
	if !ok {
		return uuid.Nil, false
	}

	v.mu.Lock()
	defer v.mu.Unlock()

	run, exists := v.runs[runID]
	if !exists {
		return uuid.Nil, false
	}

	if nodeID == "" {
		if !event.UpdatedAt.After(run.UpdatedAt) {
			return uuid.Nil, false
		}
		run.Status = event.Status
		run.UpdatedAt = event.UpdatedAt
		return runID, true
	}

	for i := range run.Nodes {
		if run.Nodes[i].NodeID != nodeID {
			continue
		}
		if !event.UpdatedAt.After(run.Nodes[i].UpdatedAt) {
			return uuid.Nil, false
		}
		run.Nodes[i].Status = event.Status
		run.Nodes[i].UpdatedAt = event.UpdatedAt
		return runID, true
	}

	run.Nodes = append(run.Nodes, NodeState{
		NodeID:    nodeID,
		Status:    event.Status,
		UpdatedAt: event.UpdatedAt,
	})
	return runID, true
}

func splitKey(key string) (uuid.UUID, string, bool) {
	for i := 0; i < len(key); i++ {
		if key[i] != ':' {
			continue
		}
		runID, err := uuid.Parse(key[:i])
		if err != nil {
			return uuid.Nil, "", false
		}
		return runID, key[i+1:], true
	}
	runID, err := uuid.Parse(key)
	if err != nil {
		return uuid.Nil, "", false
	}
	return runID, "", true
}
