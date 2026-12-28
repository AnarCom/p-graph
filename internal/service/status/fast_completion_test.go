package statusSvc

import (
	"testing"
	"time"

	"github.com/AnarCom/p-graph/internal/model"
)

func TestCompletionDoesNotRequireObservedRunning(t *testing.T) {
	for _, initial := range []model.RunStatus{model.RunStatusCreated, model.RunStatusPending, model.RunStatusScheduled} {
		t.Run(string(initial), func(t *testing.T) {
			before := RunState{Status: NewState(initial), UpdatedAt: time.Unix(1, 0), Nodes: []NodeState{{NodeID: "fast", Status: NewState(initial), UpdatedAt: time.Unix(1, 0)}}}
			after, changed, _ := before.Apply(StatusUpdate{NodeID: "fast", Event: model.StatusEvent{Status: model.RunStatusSucceeded, UpdatedAt: time.Unix(2, 0)}})
			if !changed || after.Nodes[0].Status.RunStatus() != model.RunStatusSucceeded {
				t.Fatal("fast node completion was lost")
			}
			after, changed, _ = after.Apply(StatusUpdate{Event: model.StatusEvent{Status: model.RunStatusSucceeded, UpdatedAt: time.Unix(3, 0)}})
			if !changed || !after.IsTerminal() {
				t.Fatal("run did not converge to terminal")
			}
			for _, node := range []string{"", "fast"} {
				_, changed, _ = after.Apply(StatusUpdate{NodeID: node, Event: model.StatusEvent{Status: model.RunStatusRunning, UpdatedAt: time.Unix(4, 0)}})
				if changed {
					t.Fatal("late Running regressed terminal state")
				}
			}
			if before.Nodes[0].Status.RunStatus() != initial {
				t.Fatal("previous snapshot mutated")
			}
		})
	}
}

func TestCompletionDoesNotOverrideCancellation(t *testing.T) {
	state := NewState(model.RunStatusCancelling)
	if state.Transition(NewState(model.RunStatusSucceeded)) {
		t.Fatal("success overrode cancellation")
	}
	if !state.Transition(NewState(model.RunStatusCancelled)) {
		t.Fatal("cancellation did not finish")
	}
}
