package pipelineSvc

import "errors"

var (
	ErrPipelineNotFound    = errors.New("pipeline not found")
	ErrRevisionNotFound    = errors.New("revision not found")
	ErrNodeCatalogNotFound = errors.New("node catalog not found")
	ErrDraftConflict       = errors.New("draft conflict")
	ErrDraftNotFound       = errors.New("draft not found")
	ErrInvalidNodeCode     = errors.New("invalid node code")
	ErrNodeCodeNotFound    = errors.New("node code not found")
)
