package folderHandler

import (
	gen "github.com/AnarCom/p-graph/internal/api/gen/apiserver"
	"github.com/AnarCom/p-graph/internal/model"
)

func folderToGen(f model.Folder) gen.Folder {
	return gen.Folder{
		FolderId:  f.FolderID,
		ParentId:  f.ParentID,
		Name:      f.Name,
		CreatedAt: f.CreatedAt,
	}
}
