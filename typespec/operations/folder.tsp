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

  /**
   * Создаёт папку для организации пайплайнов и артефактов.
   */
  @operationId("createFolder")
  @summary("Создать папку")
  @tag("Папки")
  @route("/folders")
  @post
  op createFolder(
    @body body: { name: string; parentId?: string; };
  ): Folder | InvalidFolderRequest;

  /**
   * Возвращает папки указанного родителя; без параметра — только корневые.
   */
  @operationId("listFolders")
  @summary("Список папок")
  @tag("Папки")
  @route("/folders")
  @get
  op listFolders(
    @query parentId?: string;
  ): Folder[] | InvalidFolderRequest;

  /**
   * Переименовывает папку или переносит её в другую папку (или в корень).
   */
  @operationId("updateFolder")
  @summary("Обновить папку")
  @tag("Папки")
  @route("/folders/{folderId}")
  @patch
  op updateFolder(
    @path folderId: string;
    @body body: { name?: string; parentId?: string | null; };
  ): Folder | FolderNotFound | InvalidFolderRequest;

  /**
   * Удаляет пустую папку; папку с пайплайнами удалить нельзя.
   */
  @operationId("deleteFolder")
  @summary("Удалить папку")
  @tag("Папки")
  @route("/folders/{folderId}")
  @delete
  op deleteFolder(
    @path folderId: string;
  ): void | FolderNotFound | FolderInUse;
}
