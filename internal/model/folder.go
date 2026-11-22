package model

import "time"

type Folder struct {
	FolderID  string
	ParentID  *string
	Name      string
	CreatedAt time.Time
}
