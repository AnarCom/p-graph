import "@typespec/http";
import "@typespec/openapi";
import "@typespec/openapi3";

import "./operations/pipeline.tsp";
import "./operations/artifact.tsp";
import "./operations/folder.tsp";
import "./operations/run.tsp";
import "./operations/logs.tsp";
import "./operations/outputs.tsp";
import "./operations/scheduler.tsp";
import "./operations/nodeserver.tsp";

using TypeSpec.Http;
using TypeSpec.OpenAPI;

@service(#{
  title: "p-graph Apiserver API",
})
@server(
  "/api/v1"
)
namespace apiserver {
  model HealthResponse {
    status: string;
  }

  /**
   * Проверяет, что apiserver жив и отвечает.
   */
  @operationId("health")
  @summary("Проверка живости")
  @tag("Health")
  @route("/health")
  @get
  op health(): HealthResponse;
}

@service(#{
  title: "p-graph Scheduler API",
})
@server(
  "http://127.0.0.1:8081"
)
namespace scheduler {
  model HealthResponse {
    status: string;
  }

  /**
   * Проверяет, что scheduler жив и отвечает.
   */
  @operationId("health")
  @summary("Проверка живости")
  @tag("Health")
  @route("/health")
  @get
  op health(): HealthResponse;
}

@service(#{ title: "p-graph Node Server API" })
@server("http://127.0.0.1:8081")
namespace `nodeserver` {}
