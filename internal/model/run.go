package model

import (
	"time"

	"github.com/google/uuid"
)

type RunStatus string

func (s RunStatus) IsTerminal() bool {
	switch s {
	case RunStatusSucceeded, RunStatusFailed, RunStatusError, RunStatusCancelled, RunStatusOmitted:
		return true
	default:
		return false
	}
}

const (
	RunStatusCreated    RunStatus = "Created"
	RunStatusPending    RunStatus = "Pending"
	RunStatusScheduled  RunStatus = "Scheduled"
	RunStatusRunning    RunStatus = "Running"
	RunStatusSucceeded  RunStatus = "Succeeded"
	RunStatusFailed     RunStatus = "Failed"
	RunStatusError      RunStatus = "Error"
	RunStatusCancelled  RunStatus = "Cancelled"
	RunStatusOmitted    RunStatus = "Omitted"
	RunStatusCancelling RunStatus = "Cancelling"
)

type Run struct {
	RunID      string
	PipelineID string
	Revision   int32
	Status     RunStatus
}

type PendingRun struct {
	RunID      uuid.UUID
	PipelineID uuid.UUID
	Revision   int32
	Inputs     map[string]string
}

type RunRow struct {
	RunID        uuid.UUID
	PipelineID   uuid.UUID
	Revision     int32
	Inputs       map[string]string
	WorkflowName string
	Status       RunStatus
}

type CancellingRun struct {
	RunID        uuid.UUID
	WorkflowName string
}
type CancellingOperation struct {
	RunID         uuid.UUID
	NodeID        string
	WorkflowName  string
	RunnerAddress string
	RunnerPort    int
}

type RunSnapshot struct {
	RunID      uuid.UUID
	Status     RunStatus
	UpdatedAt  time.Time
	Operations []Operation
}

type RunListItem struct {
	Run
	CreatedAt time.Time
}
