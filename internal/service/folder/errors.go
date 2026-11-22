package folderSvc

import "errors"

var (
	ErrFolderNotFound = errors.New("folder not found")
	ErrInvalidFolder  = errors.New("invalid folder")
	ErrFolderInUse    = errors.New("folder in use")
)
