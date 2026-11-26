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

  @operationId("uploadNodeCode")
  @tag("apiserver")
  @route("/pipelines/{pipelineId}/nodes/{nodeId}/code")
  @post
  op uploadNodeCode(
    @path pipelineId: string;
    @path nodeId: string;
    @header `content-type`: "multipart/form-data",
    @multipartBody body: { file: HttpPart<File>; },
  ): void | PipelineNotFound | InvalidNodeCodeRequest;

  @operationId("getNodeCode")
  @tag("apiserver")
  @route("/pipelines/{pipelineId}/nodes/{nodeId}/code")
  @get
  op getNodeCode(
    @path pipelineId: string;
    @path nodeId: string;
  ): {
    @statusCode code: 200;
    @body file: File<"text/x-python", string>;
  } | PipelineNotFound | NodeCodeNotFound;

  @operationId("getNodeCatalog")
  @tag("apiserver")
  @route("/node-catalog")
  @get
  op getNodeCatalog(
    @query version?: string;
  ): NodeCatalog | NodeCatalogNotFound;

  @operationId("getDraft")
  @tag("apiserver")
  @route("/pipelines/{pipelineId}/draft")
  @get
  op getDraft(
    @path pipelineId: string;
  ): PipelineDraft | PipelineNotFound;

  @operationId("saveDraft")
  @tag("apiserver")
  @route("/pipelines/{pipelineId}/draft")
  @put
  op saveDraft(
    @path pipelineId: string;
    @body draft: PipelineDraft;
  ): void | PipelineNotFound | DraftConflict;

  @operationId("resetDraft")
  @tag("apiserver")
  @route("/pipelines/{pipelineId}/draft")
  @delete
  op resetDraft(
    @path pipelineId: string;
  ): PipelineDraft | PipelineNotFound;

  @operationId("publishDraft")
  @tag("apiserver")
  @route("/pipelines/{pipelineId}/publish")
  @post
  op publishDraft(
    @path pipelineId: string;
  ): PublishedPipeline | PipelineNotFound | DraftNotFound;

  @operationId("validateDraft")
  @tag("apiserver")
  @route("/pipelines/{pipelineId}/validate")
  @post
  op validateDraft(
    @path pipelineId: string;
    @body definition: PipelineDefinition;
  ): ValidationResult | PipelineNotFound;

  @operationId("getRevisionInputs")
  @tag("apiserver")
  @route("/pipelines/{pipelineId}/revisions/{revision}/inputs")
  @get
  op getRevisionInputs(
    @path pipelineId: string;
    @path revision: int32;
  ): RevisionInputs | PipelineNotFound;
}
