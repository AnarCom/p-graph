import "@typespec/http";
import "@typespec/openapi";
import "@typespec/openapi3";

import "./operations/pipeline.tsp";
import "./operations/artifact.tsp";
import "./operations/folder.tsp";
import "./operations/run.tsp";
import "./models/logs.tsp";

using TypeSpec.Http;
using TypeSpec.OpenAPI;

@service(#{
  title: "p-graph Apiserver API",
})
@server(
  "http://apiserver.local"
)
namespace apiserver {
  model HealthResponse {
    status: string;
  }

  @operationId("health")
  @tag("apiserver")
  @route("/health")
  @get
  op health(): HealthResponse;
}

@service(#{
  title: "p-graph Scheduler API",
})
@server(
  "http://scheduler.local"
)
namespace scheduler {
  model HealthResponse {
    status: string;
  }

  @operationId("health")
  @tag("scheduler")
  @route("/health")
  @get
  op health(): HealthResponse;
}
