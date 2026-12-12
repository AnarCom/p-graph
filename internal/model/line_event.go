package model

import "time"

type LineEvent struct {
	Line      int32     `json:"line"`
	UpdatedAt time.Time `json:"updatedAt"`
}
