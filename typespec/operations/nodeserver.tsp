import "@typespec/http";
import "@typespec/openapi";

using TypeSpec.Http;
using TypeSpec.OpenAPI;

namespace `nodeserver` {
  @operationId("cancel")
  @summary("Отменить выполнение ноды")
  @route("/cancel")
  @post
  op cancel(): AcceptedResponse | {
    @statusCode statusCode: 409;
    @header contentType: "text/plain";
    @body message: string;
  };
}
