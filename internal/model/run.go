package model

import (
	"time"

	"github.com/google/uuid"
)

type RunStatus string

const (
	RunStatusCreated   RunStatus = "Created"
	RunStatusPending   RunStatus = "Pending"
	RunStatusScheduled RunStatus = "Scheduled"
	RunStatusRunning   RunStatus = "Running"
	RunStatusSucceeded RunStatus = "Succeeded"
	RunStatusFailed    RunStatus = "Failed"
	RunStatusError     RunStatus = "Error"
	RunStatusCancelled RunStatus = "Cancelled"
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
