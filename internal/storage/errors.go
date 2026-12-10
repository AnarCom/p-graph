package storage

import "errors"

var (
	ErrNotFound            = errors.New("not found")
	ErrStorage             = errors.New("storage error")
	ErrStatusUpdateIgnored = errors.New("status update ignored during cancellation")
)
