package model

import "time"

type StatusEvent struct {
	Status    RunStatus `json:"status"`
	UpdatedAt time.Time `json:"updatedAt"`
}
