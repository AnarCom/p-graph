import "@typespec/openapi";

import "../models/node-catalog.tsp";
import "../models/pipeline.tsp";
import "../models/validation.tsp";

using TypeSpec.Http;
using TypeSpec.OpenAPI;

namespace apiserver {
  /** Возвращает пайплайны указанной папки; без параметра — только корневые. */
  @operationId("listPipelines")
  @summary("Список пайплайнов")
  @tag("Пайплайны")
  @route("/pipelines")
  @get
  op listPipelines(
    @query folderId?: string;
  ): Pipeline[] | InvalidPipelineRequest;

  @error
  model InvalidPipelineRequest {
    @statusCode code: 400;
    message: string;
  }

  /** Создаёт пайплайн в указанной папке. */
  @operationId("createPipeline")
  @summary("Создать пайплайн")
  @tag("Пайплайны")
  @route("/pipelines")
  @post
  op createPipeline(
    @body body: { folderId?: string; name: string; };
  ): { @statusCode code: 201; @body pipeline: Pipeline; } | FolderNotFound | InvalidPipelineRequest;

  /** Удаляет пайплайн и связанные с ним данные. */
  @operationId("deletePipeline")
  @summary("Удалить пайплайн")
  @tag("Пайплайны")
  @route("/pipelines/{pipelineId}")
  @delete
  op deletePipeline(@path pipelineId: string): { @statusCode code: 204; } | PipelineNotFound;

  @error
  model NodeCatalogNotFound {
    @statusCode code: 404;
    message: string;
  }

  @error
  model PipelineNotFound {
    @statusCode code: 404;
    message: string;
  }

  @error
  model RevisionNotFound {
    @statusCode code: 404;
    message: string;
  }

  @error
  model DraftNotFound {
    @statusCode code: 404;
    message: string;
  }

  @error
  model DraftConflict {
    @statusCode code: 409;
    message: string;
  }

  @error
  model NodeContentNotFound {
    @statusCode code: 404;
    message: string;
  }

  @error
  model InvalidNodeContentRequest {
    @statusCode code: 400;
    message: string;
  }

  @error
  model InvalidDraft {
    @statusCode code: 400;
    message: string;
    issues: ValidationIssue[];
  }

  /**
   * Загружает контент узла (.py для builtin.python, .txt для текстового значения builtin.value-input).
   */
  @operationId("uploadNodeContent")
  @summary("Загрузить контент узла")
  @tag("Контент узлов")
  @route("/pipelines/{pipelineId}/nodes/{nodeId}/content")
  @post
  op uploadNodeContent(
    @path pipelineId: string;
    @path nodeId: string;
    @header `content-type`: "multipart/form-data",
    @multipartBody body: { file: HttpPart<File>; },
  ): void | PipelineNotFound | InvalidNodeContentRequest;

  /**
   * Отдаёт контент узла файлом.
   */
  @operationId("getNodeContent")
  @summary("Скачать контент узла")
  @tag("Контент узлов")
  @route("/pipelines/{pipelineId}/nodes/{nodeId}/content")
  @get
  op getNodeContent(
    @path pipelineId: string;
    @path nodeId: string;
  ): {
    @statusCode code: 200;
    @header `content-type`: "application/octet-stream";
    @body content: string;
  } | PipelineNotFound | NodeContentNotFound;

  /**
   * Возвращает типы узлов указанной (или последней) версии каталога.
   */
  @operationId("getNodeCatalog")
  @summary("Каталог типов узлов")
  @tag("Каталог узлов")
  @route("/node-catalog")
  @get
  op getNodeCatalog(
    @query version?: string;
  ): NodeCatalog | NodeCatalogNotFound;

  /**
   * Возвращает текущий черновик пайплайна.
   */
  @operationId("getDraft")
  @summary("Получить черновик")
  @tag("Черновики")
  @route("/pipelines/{pipelineId}/draft")
  @get
  op getDraft(
    @path pipelineId: string;
  ): PipelineDraft | PipelineNotFound;

  /**
   * Сохраняет определение графа как черновик; конфликтует, если базовая ревизия устарела.
   */
  @operationId("saveDraft")
  @summary("Сохранить черновик")
  @tag("Черновики")
  @route("/pipelines/{pipelineId}/draft")
  @put
  op saveDraft(
    @path pipelineId: string;
    @body draft: PipelineDraft;
  ): void | PipelineNotFound | DraftConflict | InvalidDraft;

  /**
   * Удаляет черновик и возвращает последнюю опубликованную ревизию.
   */
  @operationId("resetDraft")
  @summary("Сбросить черновик")
  @tag("Черновики")
  @route("/pipelines/{pipelineId}/draft")
  @delete
  op resetDraft(
    @path pipelineId: string;
  ): PipelineDraft | PipelineNotFound;

  /**
   * Фиксирует черновик как новую ревизию пайплайна.
   */
  @operationId("publishDraft")
  @summary("Опубликовать черновик")
  @tag("Черновики")
  @route("/pipelines/{pipelineId}/draft/publish")
  @post
  op publishDraft(
    @path pipelineId: string;
  ): PublishedPipeline | PipelineNotFound | DraftNotFound;

  /**
   * Проверяет сохранённый черновик пайплайна.
   */
  @operationId("validateDraft")
  @summary("Валидировать черновик")
  @tag("Черновики")
  @route("/pipelines/{pipelineId}/draft/validate")
  @post
  op validateDraft(
    @path pipelineId: string;
  ): ValidationResult | PipelineNotFound | DraftNotFound;

  /**
   * Возвращает номера ревизий пайплайна.
   */
  @operationId("listRevisions")
  @summary("Список ревизий")
	@tag("Ревизии")
  @route("/pipelines/{pipelineId}/revisions")
  @get
  op listRevisions(
    @path pipelineId: string;
  ): Revisions | PipelineNotFound;

  /**
   * Возвращает последнюю опубликованную ревизию пайплайна.
   */
  @operationId("getLatestRevision")
  @summary("Последняя ревизия")
	@tag("Ревизии")
  @route("/pipelines/{pipelineId}/revisions/latest")
  @get
  op getLatestRevision(
    @path pipelineId: string;
  ): Revision | PipelineNotFound | RevisionNotFound;

  /**
   * Возвращает ревизию пайплайна по номеру.
   */
  @operationId("getRevision")
  @summary("Ревизия пайплайна")
	@tag("Ревизии")
  @route("/pipelines/{pipelineId}/revisions/{revision}")
  @get
  op getRevision(
    @path pipelineId: string;
    @path revision: int32;
  ): Revision | PipelineNotFound | RevisionNotFound;

  /**
   * Удаляет ревизию пайплайна вместе с её ранами.
   */
  @operationId("deleteRevision")
  @summary("Удалить ревизию")
	@tag("Ревизии")
  @route("/pipelines/{pipelineId}/revisions/{revision}")
  @delete
  op deleteRevision(
    @path pipelineId: string;
    @path revision: int32;
  ): void | PipelineNotFound | RevisionNotFound;
}
