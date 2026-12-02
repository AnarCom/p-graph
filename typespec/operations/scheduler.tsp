import "@typespec/openapi";
import "../models/scheduler.tsp";

using TypeSpec.Http;
using TypeSpec.OpenAPI;

namespace scheduler {
  /** Получает состояние узла из Argo lifecycle hook. */
  @operationId("updateNodeStatus")
  @summary("Обновить статус узла")
  @tag("Internal callbacks")
  @route("/internal/runs/{runId}/nodes/{nodeId}/status")
  @post
  op updateNodeStatus(
    @path runId: string;
    @path nodeId: string;
    @body request: CallbackStatusRequest;
  ): CallbackResponse;

  /** Получает состояние run из Argo lifecycle hook. */
  @operationId("updateRunStatus")
  @summary("Обновить статус run")
  @tag("Internal callbacks")
  @route("/internal/runs/{runId}/status")
  @post
  op updateRunStatus(
    @path runId: string;
    @body request: CallbackStatusRequest;
  ): CallbackResponse;
}
