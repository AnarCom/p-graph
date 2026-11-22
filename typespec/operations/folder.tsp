import "@typespec/openapi";

import "../models/folder.tsp";

using TypeSpec.Http;
using TypeSpec.OpenAPI;

namespace apiserver {
  @error
  model FolderNotFound {
    @statusCode code: 404;
    message: string;
  }

  @error
  model InvalidFolderRequest {
    @statusCode code: 400;
    message: string;
  }

  @error
  model FolderInUse {
    @statusCode code: 409;
    message: string;
  }

  @operationId("createFolder")
  @tag("apiserver")
  @route("/folders")
  @post
  op createFolder(
    @body body: { name: string; parentId?: string; };
  ): Folder | InvalidFolderRequest;

  @operationId("listFolders")
  @tag("apiserver")
  @route("/folders")
  @get
  op listFolders(): Folder[];

  @operationId("updateFolder")
  @tag("apiserver")
  @route("/folders/{folderId}")
  @patch
  op updateFolder(
    @path folderId: string;
    @body body: { name?: string; parentId?: string | null; };
  ): Folder | FolderNotFound | InvalidFolderRequest;

  @operationId("deleteFolder")
  @tag("apiserver")
  @route("/folders/{folderId}")
  @delete
  op deleteFolder(
    @path folderId: string;
  ): void | FolderNotFound | FolderInUse;
}
