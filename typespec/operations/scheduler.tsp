import "@typespec/openapi";
import "../models/scheduler.tsp";

using TypeSpec.Http;
using TypeSpec.OpenAPI;

namespace scheduler {
  model RunnerRegistrationError {
    @statusCode code: 500;
  }

  model RunnerAlreadyCancelling is AcceptedResponse;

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

  /** Текущая исполняемая строка кода узла (трейсер python-раннера). */
  @operationId("updateNodeLine")
  @summary("Текущая строка узла")
  @tag("Internal callbacks")
  @route("/internal/runs/{runId}/nodes/{nodeId}/line")
  @post
  op updateNodeLine(
    @path runId: string;
    @path nodeId: string;
    @body request: NodeLineRequest;
  ): CallbackResponse;

  @operationId("registerRunner")
  @summary("Зарегистрировать runner")
  @tag("Internal callbacks")
  @route("/internal/runners/register")
  @post
  op registerRunner(@body request: RunnerRegistration):
    NoContentResponse | RunnerAlreadyCancelling | BadRequestResponse | ConflictResponse | RunnerRegistrationError;

  @operationId("unregisterRunner")
  @summary("Снять регистрацию runner")
  @tag("Internal callbacks")
  @route("/internal/runners/unregister")
  @post
  op unregisterRunner(@body request: RunnerRegistration):
    NoContentResponse | BadRequestResponse | RunnerRegistrationError;

}
