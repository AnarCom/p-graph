import "@typespec/openapi";

import "../models/output.tsp";
import "./logs.tsp";

using TypeSpec.Http;
using TypeSpec.OpenAPI;

namespace apiserver {
  @error
  model OutputNotFound {
    @statusCode code: 404;
    message: string;
  }

  /**
   * Отдаёт финальные артефакты рана — входы end-узла пайплайна.
   */
  @operationId("getRunOutputs")
  @summary("Результаты рана")
  @tag("Результаты")
  @route("/runs/{runId}/outputs")
  @get
  op getRunOutputs(@path runId: string): RunOutputs | RunNotFound;

  /**
   * Отдаёт содержимое финального артефакта рана файлом.
   */
  @operationId("downloadRunOutput")
  @summary("Скачать результат рана")
  @tag("Результаты")
  @route("/runs/{runId}/outputs/{port}")
  @get
  op downloadRunOutput(@path runId: string; @path port: string): {
    @statusCode code: 200;
    @header `content-type`: "application/octet-stream";
    @body content: string;
  } | RunNotFound | OutputNotFound;
}
