import "tsp-asyncapi";
import "../models/run.tsp";

using AsyncAPI;

@service(#{ title: "p-graph Apiserver WebSocket API" })
@info(#{
  version: "0.0.0",
  description: """
    Подключайтесь к хосту Apiserver по `ws` для HTTP или по `wss` для HTTPS.
    Сервер отправляет JSON в текстовых кадрах. Клиенту достаточно открыть соединение и принимать сообщения.
    Соединение поддерживается управляющими кадрами Ping и Pong. По достижении `websocket.max_connection_seconds`
    сервер закрывает соединение с кодом `1000`. При переподключении клиент получает свежий снимок.
    """,
})
@server("apiserver", #{
  host: "apiserver.local",
  protocol: "ws",
  description: "Локальная установка p-graph.",
})
namespace ApiserverWebSockets;

model RunPath {
  @doc("UUID запуска. Некорректный UUID даёт HTTP 400 до переключения протокола.")
  runId: string;
}

model NodeStatus {
  nodeId: string;
  status: apiserver.RunStatus;
  attempt: int32;

  @doc("Код завершения, если он известен.")
  exitCode?: int32;
}

@message("run_status")
@summary("Снимок статусов запуска")
@messageExample(#{
  payload: #{
    type: "run_status",
    status: "Running",
    updatedAt: "2026-12-02T10:15:03Z",
    nodes: #[
      #{ nodeId: "prepare", status: "Succeeded", attempt: 1, exitCode: 0 },
      #{ nodeId: "train", status: "Running", attempt: 2 },
    ],
  },
})
model RunStatusMessage {
  type: "run_status";
  status: apiserver.RunStatus;

  @doc("Время последнего изменения статуса запуска в UTC.")
  updatedAt: utcDateTime;

  nodes: NodeStatus[];
}

@message("error")
@summary("Ошибка потока статусов")
@doc("Сервер отправляет ошибку текстовым кадром и закрывает соединение с кодом `1000`.")
@messageExample(#{ payload: #{ type: "error", code: "run_not_found" } })
@messageExample(#{ payload: #{ type: "error", code: "internal_error" } })
model StatusErrorMessage {
  type: "error";

  @doc("`run_not_found` означает, что запуск отсутствует. `internal_error` означает ошибку потока.")
  code: "run_not_found" | "internal_error";
}

model NodeLine {
  nodeId: string;

  @doc("Текущий номер строки в коде узла.")
  line: int32;
}

@message("node_lines")
@summary("Снимок текущих строк выполнения")
@messageExample(#{ payload: #{ type: "node_lines", nodes: #[#{ nodeId: "train", line: 42 }] } })
model NodeLinesMessage {
  type: "node_lines";
  nodes: NodeLine[];
}

@channel("/api/v1/runs/{runId}/status", "runStatus")
@summary("Статусы запуска")
@websocketChannel(#{ method: "GET" })
interface RunStatusChannel {
  @send
  @summary("Отправить снимок статусов запуска и его узлов")
  @doc("""
    После подключения сервер отправляет текущий снимок, затем полный снимок при изменении статусов
    запуска или его узлов. Когда запуск и все его узлы достигают терминальных статусов,
    сервер отправляет итоговый снимок и закрывает соединение с кодом `1000`.
    """)
  sendRunStatus(...RunPath, message: RunStatusMessage | StatusErrorMessage): void;
}

@channel("/api/v1/runs/{runId}/lines", "nodeLines")
@summary("Текущие строки выполнения узлов")
@websocketChannel(#{ method: "GET" })
interface NodeLinesChannel {
  @send
  @summary("Отправить снимок текущих строк выполнения узлов")
  @doc("""
    После подключения сервер отправляет текущий снимок, затем полный снимок при изменении строки
    любого узла. В снимок входят только узлы с известным номером строки. Если таких узлов ещё нет,
    сервер отправляет пустой массив `nodes`. Завершение запуска само по себе не закрывает соединение.
    """)
  sendNodeLines(...RunPath, message: NodeLinesMessage): void;
}
