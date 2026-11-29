package pipelineSvc

import "errors"

var (
	ErrPipelineNotFound    = errors.New("pipeline not found")
	ErrRevisionNotFound    = errors.New("revision not found")
	ErrNodeCatalogNotFound = errors.New("node catalog not found")
	ErrDraftConflict       = errors.New("draft conflict")
	ErrDraftNotFound       = errors.New("draft not found")
	ErrInvalidNodeContent  = errors.New("invalid node content")
	ErrNodeContentNotFound = errors.New("node content not found")
	ErrFolderNotFound      = errors.New("folder not found")
	ErrInvalidPipeline     = errors.New("invalid pipeline")
)
