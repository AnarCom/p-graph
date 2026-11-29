import "@typespec/openapi";

import "../models/artifact.tsp";

using TypeSpec.Http;
using TypeSpec.OpenAPI;

namespace apiserver {
  @error
  model ArtifactNotFound {
    @statusCode code: 404;
    message: string;
  }

  @error
  model InvalidArtifactRequest {
    @statusCode code: 400;
    message: string;
  }

  /**
   * Загружает файл в S3 и создаёт запись артефакта (multipart).
   */
  @operationId("uploadArtifact")
  @summary("Загрузить артефакт")
  @tag("Артефакты")
  @route("/artifacts")
  @post
  op uploadArtifact(
    @header `content-type`: "multipart/form-data",
    @query folderId?: string,
    @multipartBody body: { file: HttpPart<File>; },
  ): Artifact | InvalidArtifactRequest;

  /**
   * Возвращает артефакты указанной папки; без параметра — только корневые.
   */
  @operationId("listArtifacts")
  @summary("Список артефактов")
  @tag("Артефакты")
  @route("/artifacts")
  @get
  op listArtifacts(
    @query folderId?: string;
  ): Artifact[] | InvalidArtifactRequest;

  /**
   * Переносит артефакт в другую папку или в корень.
   */
  @operationId("moveArtifact")
  @summary("Переместить артефакт")
  @tag("Артефакты")
  @route("/artifacts/{artifactId}")
  @patch
  op moveArtifact(
    @path artifactId: string;
    @body body: { folderId: string | null; };
  ): Artifact | ArtifactNotFound | InvalidArtifactRequest;

  /**
   * Возвращает метаданные артефакта.
   */
  @operationId("getArtifact")
  @summary("Получить артефакт")
  @tag("Артефакты")
  @route("/artifacts/{artifactId}")
  @get
  op getArtifact(
    @path artifactId: string;
  ): Artifact | ArtifactNotFound;

  /**
   * Отдаёт файл артефакта из хранилища.
   */
  @operationId("downloadArtifact")
  @summary("Скачать артефакт")
  @tag("Артефакты")
  @route("/artifacts/{artifactId}/content")
  @get
  op downloadArtifact(
    @path artifactId: string;
  ): {
    @statusCode code: 200;
    @header `content-type`: "application/octet-stream";
    @body content: string;
  } | ArtifactNotFound;

  /**
   * Удаляет артефакт и файл из хранилища.
   */
  @operationId("deleteArtifact")
  @summary("Удалить артефакт")
  @tag("Артефакты")
  @route("/artifacts/{artifactId}")
  @delete
  op deleteArtifact(
    @path artifactId: string;
  ): void | ArtifactNotFound;
}
