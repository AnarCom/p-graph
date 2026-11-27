import "@typespec/openapi";

using TypeSpec.Http;
using TypeSpec.OpenAPI;

namespace apiserver {
  @error
  model RunNotFound {
    @statusCode code: 404;
    message: string;
  }

  @error
  model NodeLogsNotFound {
    @statusCode code: 404;
    message: string;
  }

  /**
   * Отдаёт заархивированные argo логи контейнера узла рана файлом (text/plain).
   */
  @operationId("getNodeLogs")
  @summary("Логи узла рана")
  @tag("Логи")
  @route("/runs/{runId}/nodes/{nodeId}/logs")
  @get
  op getNodeLogs(
    @path runId: string;
    @path nodeId: string;
  ): {
    @statusCode code: 200;
    @header `content-type`: "text/plain";
    @body content: string;
  } | RunNotFound | NodeLogsNotFound;
}
