import "@typespec/openapi";

import "../models/node-catalog.tsp";
import "../models/pipeline.tsp";
import "../models/validation.tsp";

using TypeSpec.Http;
using TypeSpec.OpenAPI;

namespace apiserver {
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
  model NodeCodeNotFound {
    @statusCode code: 404;
    message: string;
  }

  @error
  model InvalidNodeCodeRequest {
    @statusCode code: 400;
    message: string;
  }

  /**
   * Загружает python-файл для узла типа builtin.python (multipart, только .py).
   */
  @operationId("uploadNodeCode")
  @summary("Загрузить код узла")
  @tag("Код узлов")
  @route("/pipelines/{pipelineId}/nodes/{nodeId}/code")
  @post
  op uploadNodeCode(
    @path pipelineId: string;
    @path nodeId: string;
    @header `content-type`: "multipart/form-data",
    @multipartBody body: { file: HttpPart<File>; },
  ): void | PipelineNotFound | InvalidNodeCodeRequest;

  /**
   * Отдаёт python-код узла файлом (text/x-python).
   */
  @operationId("getNodeCode")
  @summary("Скачать код узла")
  @tag("Код узлов")
  @route("/pipelines/{pipelineId}/nodes/{nodeId}/code")
  @get
  op getNodeCode(
    @path pipelineId: string;
    @path nodeId: string;
  ): {
    @statusCode code: 200;
    @body file: File<"text/x-python", string>;
  } | PipelineNotFound | NodeCodeNotFound;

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
  @tag("Пайплайны")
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
  @tag("Пайплайны")
  @route("/pipelines/{pipelineId}/draft")
  @put
  op saveDraft(
    @path pipelineId: string;
    @body draft: PipelineDraft;
  ): void | PipelineNotFound | DraftConflict;

  /**
   * Удаляет черновик и возвращает последнюю опубликованную ревизию.
   */
  @operationId("resetDraft")
  @summary("Сбросить черновик")
  @tag("Пайплайны")
  @route("/pipelines/{pipelineId}/draft")
  @delete
  op resetDraft(
    @path pipelineId: string;
  ): PipelineDraft | PipelineNotFound;

  /**
   * Фиксирует черновик как новую ревизию пайплайна.
   */
  @operationId("publishDraft")
  @summary("Опубликовать пайплайн")
  @tag("Пайплайны")
  @route("/pipelines/{pipelineId}/publish")
  @post
  op publishDraft(
    @path pipelineId: string;
  ): PublishedPipeline | PipelineNotFound | DraftNotFound;

  /**
   * Проверяет определение пайплайна (циклы, порты, связи) без сохранения.
   */
  @operationId("validateDraft")
  @summary("Валидировать граф")
  @tag("Пайплайны")
  @route("/pipelines/{pipelineId}/validate")
  @post
  op validateDraft(
    @path pipelineId: string;
    @body definition: PipelineDefinition;
  ): ValidationResult | PipelineNotFound;

  /**
   * Возвращает привязки входов ревизии к артефактам.
   */
  @operationId("getRevisionInputs")
  @summary("Входы ревизии")
  @tag("Пайплайны")
  @route("/pipelines/{pipelineId}/revisions/{revision}/inputs")
  @get
  op getRevisionInputs(
    @path pipelineId: string;
    @path revision: int32;
  ): RevisionInputs | PipelineNotFound;
}
