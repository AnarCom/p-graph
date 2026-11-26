import "@typespec/openapi";

import "../models/run.tsp";

using TypeSpec.Http;
using TypeSpec.OpenAPI;

namespace scheduler {
  @error
  model InvalidRunRequest {
    @statusCode code: 400;
    message: string;
  }

  /**
   * Создаёт argo-workflow по ревизии пайплайна и запускает его.
   */
  @operationId("runPipeline")
  @summary("Запустить пайплайн")
  @tag("Запуски")
  @route("/pipeline/run")
  @post
  op runPipeline(
    @body request: RunPipelineRequest;
  ): Run | InvalidRunRequest;
}
