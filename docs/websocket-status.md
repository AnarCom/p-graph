# WebSocket статуса запуска

Подключение: `GET /api/v1/runs/{runId}/status`. WebSocket работает в pull-режиме: клиент отправляет любое сообщение, сервер отвечает текстовым WebSocket-фреймом с JSON-снимком текущего состояния. Клиент разбирает текст через `JSON.parse`. Ping/pong обслуживает соединение и не запрашивает новый снимок.

Успешный ответ имеет вид:

```json
{
  "type": "run_status",
  "status": "Running",
  "updatedAt": "2026-12-02T10:15:03Z",
  "nodes": [
    { "nodeId": "prepare", "status": "Succeeded", "attempt": 1 },
    { "nodeId": "train", "status": "Running", "attempt": 2 }
  ]
}
```

Отсутствующий запуск возвращает текстовый JSON-фрейм `{"type":"error","code":"run_not_found"}`. Снимок содержит состояние запуска и его операции, включая `exitCode`, если он известен. REST OpenAPI не описывает WebSocket-протокол.
