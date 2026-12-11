package statusSvc

import "github.com/AnarCom/p-graph/internal/model"

type State struct {
	status model.RunStatus
}

func NewState(status model.RunStatus) State {
	return State{status: status}
}

func (s State) RunStatus() model.RunStatus {
	return s.status
}

func (s State) IsTerminal() bool {
	switch s.status {
	case model.RunStatusSucceeded, model.RunStatusFailed, model.RunStatusError,
		model.RunStatusOmitted, model.RunStatusCancelled:
		return true
	default:
		return false
	}
}

var stateTransitions = map[model.RunStatus]map[model.RunStatus]struct{}{
	model.RunStatusCreated: transitions(
		model.RunStatusPending, model.RunStatusScheduled, model.RunStatusRunning,
		model.RunStatusCancelling, model.RunStatusFailed, model.RunStatusError, model.RunStatusCancelled,
	),
	model.RunStatusPending: transitions(
		model.RunStatusScheduled, model.RunStatusRunning, model.RunStatusCancelling,
		model.RunStatusFailed, model.RunStatusError, model.RunStatusOmitted, model.RunStatusCancelled,
	),
	model.RunStatusScheduled: transitions(
		model.RunStatusPending, model.RunStatusRunning, model.RunStatusCancelling,
		model.RunStatusFailed, model.RunStatusError, model.RunStatusOmitted, model.RunStatusCancelled,
	),
	model.RunStatusRunning: transitions(
		model.RunStatusCancelling, model.RunStatusSucceeded, model.RunStatusFailed,
		model.RunStatusError, model.RunStatusOmitted, model.RunStatusCancelled,
	),
	model.RunStatusCancelling: transitions(model.RunStatusCancelled),
}

func transitions(statuses ...model.RunStatus) map[model.RunStatus]struct{} {
	result := make(map[model.RunStatus]struct{}, len(statuses))
	for _, status := range statuses {
		result[status] = struct{}{}
	}
	return result
}

func (s State) CanTransition(next State) bool {
	if s.status == next.status {
		return true
	}
	_, ok := stateTransitions[s.status][next.status]
	return ok
}

func (s *State) Transition(next State) bool {
	if !s.CanTransition(next) {
		return false
	}
	s.status = next.status
	return true
}
