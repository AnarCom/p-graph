import "@typespec/openapi";

import "../models/run.tsp";

using TypeSpec.Http;
using TypeSpec.OpenAPI;

namespace apiserver {
  @error
  model InvalidRunRequest {
    @statusCode code: 400;
    message: string;
  }

  /**
   * Сохраняет запуск ревизии пайплайна со статусом Created; выполнит его воркер scheduler'а.
   */
  @operationId("runPipeline")
  @summary("Запустить пайплайн")
  @tag("Пайплайны")
  @route("/pipelines/{pipelineId}/run")
  @post
  op runPipeline(
    @path pipelineId: string;
    @body request: RunPipelineRequest;
  ): Run | InvalidRunRequest;

  @operationId("listPipelineRuns")
  @summary("Список запусков пайплайна")
  @tag("Пайплайны")
  @route("/pipelines/{pipelineId}/runs")
  @get
  op listPipelineRuns(@path pipelineId: string): PipelineRun[];

  @operationId("cancelRun")
  @summary("Остановить запуск")
  @tag("Пайплайны")
  @route("/runs/{runId}/cancel")
  @post
  op cancelRun(@path runId: string): CancellationResponse;

  @operationId("cancelNode")
  @summary("Остановить задачу запуска")
  @tag("Пайплайны")
  @route("/runs/{runId}/nodes/{nodeId}/cancel")
  @post
  op cancelNode(@path runId: string, @path nodeId: string): CancellationResponse;
}
