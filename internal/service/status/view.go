package statusSvc

import (
	"sync"
	"time"

	"github.com/google/uuid"

	"github.com/AnarCom/p-graph/internal/model"
)

type NodeState struct {
	NodeID    string
	Status    State
	Attempt   int32
	ExitCode  *int32
	UpdatedAt time.Time
}

type RunState struct {
	Status    State
	UpdatedAt time.Time
	Nodes     []NodeState
}

func (s RunState) IsTerminal() bool {
	if !s.Status.IsTerminal() {
		return false
	}
	for _, node := range s.Nodes {
		if !node.Status.IsTerminal() {
			return false
		}
	}
	return true
}

type View struct {
	mu   sync.RWMutex
	runs map[uuid.UUID]*RunState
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
		Status:    NewState(snapshot.Status),
		UpdatedAt: snapshot.UpdatedAt,
		Nodes:     make([]NodeState, 0, len(snapshot.Operations)),
	}
	for _, operation := range snapshot.Operations {
		state.Nodes = append(state.Nodes, NodeState{
			NodeID:    operation.NodeID,
			Status:    NewState(operation.Status),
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
		if !run.Status.Transition(NewState(event.Status)) {
			return uuid.Nil, false
		}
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
		if !run.Nodes[i].Status.Transition(NewState(event.Status)) {
			return uuid.Nil, false
		}
		run.Nodes[i].UpdatedAt = event.UpdatedAt
		return runID, true
	}

	run.Nodes = append(run.Nodes, NodeState{
		NodeID:    nodeID,
		Status:    NewState(event.Status),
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
