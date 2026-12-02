package model

import "github.com/google/uuid"

type Operation struct {
	RunID  uuid.UUID
	NodeID string
	Status RunStatus
}
