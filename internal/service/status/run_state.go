package statusSvc

import (
	"slices"
	"time"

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

type StatusUpdate struct {
	NodeID string
	Event  model.StatusEvent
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

func NewRunState(snapshot model.RunSnapshot) RunState {
	run := RunState{
		Status:    NewState(snapshot.Status),
		UpdatedAt: snapshot.UpdatedAt,
		Nodes:     make([]NodeState, 0, len(snapshot.Operations)),
	}
	for _, operation := range snapshot.Operations {
		var exitCode *int32
		if operation.ExitCode != nil {
			value := *operation.ExitCode
			exitCode = &value
		}
		run.Nodes = append(run.Nodes, NodeState{
			NodeID:    operation.NodeID,
			Status:    NewState(operation.Status),
			Attempt:   operation.Attempt,
			ExitCode:  exitCode,
			UpdatedAt: snapshot.UpdatedAt,
		})
	}
	return run
}

func (r RunState) Apply(update StatusUpdate) (RunState, bool, bool) {
	nodeID, event := update.NodeID, update.Event
	status := NewState(event.Status)
	if nodeID == "" {
		if !event.UpdatedAt.After(r.UpdatedAt) || !r.Status.Transition(status) {
			return r, false, false
		}
		r.UpdatedAt = event.UpdatedAt
		return r, true, true
	}

	for i, node := range r.Nodes {
		if node.NodeID != nodeID {
			continue
		}
		if !event.UpdatedAt.After(node.UpdatedAt) || !node.Status.Transition(status) {
			return r, false, false
		}
		r.Nodes = slices.Clone(r.Nodes)
		node.UpdatedAt = event.UpdatedAt
		r.Nodes[i] = node
		return r, true, true
	}

	r.Nodes = append(slices.Clip(r.Nodes), NodeState{
		NodeID:    nodeID,
		Status:    status,
		UpdatedAt: event.UpdatedAt,
	})
	return r, true, true
}
