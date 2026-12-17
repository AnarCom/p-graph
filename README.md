# p-graph

> Платформа для описания и выполнения вычислительных pipeline в виде ориентированного графа (DAG) с запуском операций на Kubernetes.

[![License: Apache 2.0](https://img.shields.io/badge/License-Apache_2.0-blue.svg)](LICENSE)
[![Go](https://img.shields.io/badge/Go-1.25-00ADD8?logo=go&logoColor=white)](https://go.dev)
[![React](https://img.shields.io/badge/React-TypeScript-61DAFB?logo=react&logoColor=white)](https://react.dev)
[![Kubernetes](https://img.shields.io/badge/Kubernetes-minikube-326CE5?logo=kubernetes&logoColor=white)](https://minikube.sigs.k8s.io)
[![PostgreSQL](https://img.shields.io/badge/PostgreSQL-16-4169E1?logo=postgresql&logoColor=white)](https://www.postgresql.org)
[![Kafka](https://img.shields.io/badge/Kafka-события_статусов-231F20?logo=apachekafka&logoColor=white)](https://kafka.apache.org)
[![MinIO](https://img.shields.io/badge/MinIO-S3%20артефакты-C72E49?logo=minio&logoColor=white)](https://min.io)

## Общая карта компонентов

```mermaid
flowchart LR
    Client["Client"]

    UI["Frontend"]

    subgraph K8s["Kubernetes (namespace pgraph)"]
        API["API Server<br/>• REST: pipelines, артефакты, папки, runs<br/>• WebSocket: статусы run'а и операций<br/>• консьюмер Kafka → in-memory view"]

        Sched["Scheduler<br/>• worker: claim Created-run'ов из БД<br/>• сборка Argo Workflow (DAG + hooks)<br/>• внутренний API: колбэки статусов"]

        Oper["Argo Workflows<br/>• топологическая сортировка<br/>• параллельный запуск операций<br/>• lifecycle-hooks → HTTP-колбэки<br/>• сохранение логов подов в S3"]

        subgraph WF["namespace workflow"]
            POD1["Pod — операция A"]
            POD2["Pod — операция B"]
            PODN["Pod — операция N"]
        end

        subgraph Data["Хранилища"]
            PG[("PostgreSQL<br/>пipelines, runs, операции,<br/>артефакты, папки")]
            KAFKA["Kafka<br/>• topic run-status<br/>(log compaction)"]
            S3[("S3 / MinIO<br/>бакеты: code, inputs,<br/>outputs, logs")]
        end
    end

    Client --> UI
    UI -- "REST" --> API
    UI <-. "WebSocket<br/>(статусы)" .-> API
    API -- "CRUD" --> PG
    API -- "чтение артефактов и логов" --> S3
    API -- "Argo API:<br/>метаданные workflow" --> Oper

    Sched -- "worker: опрос БД" --> PG
    Sched -- "submit workflow" --> Oper
    Oper -- "HTTP-колбэки статусов<br/>(hooks узлов и workflow)" --> Sched
    Sched -- "обновление статусов" --> PG
    Sched -- "статусы job и run" --> KAFKA
    KAFKA -- "статусы" --> API

    Oper -- "создание подов" --> WF
    Oper -- "запись логов подов" --> S3
    WF -- "чтение кода и входов,<br/>запись выходов" --> S3
```

## Структура репозитория

Монорепозиторий: Go-модуль в корне, инфраструктура — `deploy/`. Пустые каталоги каркаса содержат `.gitkeep` (git не трекает пустые директории) — файлы удаляются по мере появления кода.

```
p-graph/
├── cmd/                        # точки входа (по сервису на каталог)
│   ├── apiserver/              #   API Server: REST + WebSocket
│   ├── scheduler/              #   Scheduler: worker + внутренний API колбэков
│   └── migrator/               #   Migrator: применение миграций (Job)
├── internal/
│   ├── model/                  # доменные типы: Pipeline, Run, Operation, статусы
│   ├── api/                    # роутер, middleware, Swagger UI
│   │   ├── gen/                #   код, сгенерированный oapi-codegen (не править руками)
│   │   │   ├── apiserver/      #     контракт API Server
│   │   │   └── scheduler/      #     контракт внутреннего API Scheduler
│   │   ├── handler/            #   HTTP-хендлеры по доменам
│   │   │   └── ...             #     pipeline, artifact, folder, run, logs, outputs, status, scheduler
│   │   └── docs/               #   Swagger UI
│   ├── client/argo/            # клиент Argo Workflows API
│   ├── config/                 # загрузка конфигов сервисов
│   ├── kafka/                  # producer/consumer событий статусов (topic run-status)
│   ├── logging/                # настройка slog
│   ├── middleware/             # HTTP-мидлвари (логирование, CORS)
│   ├── migrator/               # применение миграций БД
│   ├── service/                # бизнес-логика: pipeline, run, artifact, folder,
│   │   └── ...                 #   logs, outputs, status (view + broadcaster), statusupdate
│   ├── storage/                # доступ к данным
│   │   └── ...                 #   postgres: pipeline, run, operation, artifact, folder; s3/minio
│   └── worker/                 # worker Scheduler: claim run'ов, сборка Argo Workflow
├── typespec/                   # TypeSpec-описание API (источник контракта)
├── api/                        # OpenAPI (apiserver + scheduler) + конфиги oapi-codegen
├── migrations/                 # SQL-миграции, схема БД меняется только через них
├── deploy/
│   ├── docker/                 # Dockerfile сервисов (один на Go-сервисы, SERVICE=arg)
│   └── helm/
│       └── pgraph/              # Helm-чарт
│           ├── configs/        #   конфиги сервисов (попадают в ConfigMap'ы)
│           └── templates/      #   манифесты: каталог = приложение
│               ├── postgres/   #     БД (statefulset, service, pvc)
│               ├── minio/      #     S3-хранилище (pod, service, ingress)
│               ├── kafka/      #     Kafka (pod, service)
│               ├── apiserver/  #     API Server (deployment, service, ingress)
│               ├── scheduler/  #     Scheduler (deployment, service)
│               ├── migrator/   #     Job применения миграций
│               ├── argo/       #     Argo Workflows (base, configmap, ingress)
│               ├── vault/      #     Vault dev + External Secrets Operator (secretstore, externalsecret, bootstrap)
│               └── workflow/   #     namespace workflow: SA, RBAC, artifacts
├── ui/                         # Frontend: React + React Flow
├── docs/                       # документация (runbook'и, формат графа, WebSocket)
├── go.mod                      # module github.com/AnarCom/p-graph
├── CLAUDE.md                   # соглашения проекта
├── LICENSE                     # Apache License 2.0
└── README.md
```

## Frontend

В `ui/` реализован редактор с HTTP API по умолчанию и локальным режимом `?mock=true`: React Flow, Material UI,
пользовательские Python-кубики с CodeMirror и декларацией окружения
(версия Python и зависимости), редактируемые порты, несколько
связей в один вход, return и просмотр демонстрационных логов. Черновик с кодом
и портами сохраняется в localStorage и экспортируется в JSON версии 0.2.

[Запуск frontend](docs/frontend-runbook.md) ·
[Возможности UI](ui/README.md) ·
[Контракт графа 0.2](docs/pipeline-backend-json-format.md).
Выполнение Python и реальные логи требуют будущей backend-интеграции.

## Локальный запуск (minikube)

Требуется: [minikube](https://minikube.sigs.k8s.io/docs/start/), `kubectl`, `helm`, драйвер docker.

```bash
# 1. Поднять кластер с ingress-контроллером (один раз)
minikube start --driver=docker
minikube addons enable ingress

# 2. Собрать образы и загрузить их в minikube (или make minikube-images-load)
docker build -f deploy/docker/go/Dockerfile --build-arg SERVICE=apiserver -t pgraph-apiserver:v1 .
minikube image load pgraph-apiserver:v1
docker build -f deploy/docker/go/Dockerfile --build-arg SERVICE=scheduler -t pgraph-scheduler:v1 .
minikube image load pgraph-scheduler:v1
docker build -f deploy/docker/go/Dockerfile --build-arg SERVICE=migrator -t pgraph-migrator:v1 .
minikube image load pgraph-migrator:v1

# 3. Установить External Secrets Operator (один раз, или make eso-install)
helm repo add external-secrets https://charts.external-secrets.io
helm install external-secrets external-secrets/external-secrets \
  -n external-secrets --create-namespace --set installCRDs=true

# 4. Установить chart (namespace pgraph и namespace workflow создаются автоматически)
helm install pgraph deploy/helm/pgraph -n pgraph --create-namespace

# 5. Проверить, что всё поднялось
kubectl get pods -n pgraph

# 5. Подключиться к PostgreSQL (порт кластера напрямую недоступен на macOS)
kubectl port-forward svc/postgres 5432:5432 -n pgraph
psql -h 127.0.0.1 -U pgraph -d pgraph

# 6. Для доступа к консоли minio
echo "127.0.0.1 minio.local" | sudo tee -a /etc/hosts > /dev/null # добавляем локальную DNS запись
sudo minikube tunnel
curl http://minio.local

# 7. Для доступа к argo
echo "127.0.0.1 argo.local" | sudo tee -a /etc/hosts > /dev/null
curl http://argo.local

# 8. Для доступа к swagger-ui
echo "127.0.0.1 apiserver.local" | sudo tee -a /etc/hosts > /dev/null
http://apiserver.local/docs

# 9. Для доступа к vault
echo "127.0.0.1 vault.local" | sudo tee -a /etc/hosts > /dev/null
curl http://vault.local
```

## Swagger UI

Ручное тестирование API без фронтенда: [apiserver.local/docs](http://apiserver.local/docs).

## Генерация API-контракта (TypeSpec → OpenAPI, AsyncAPI и Go)

Контракт HTTP API описывается в `typespec/main.tsp`, контракт WebSocket API — в `typespec/asyncapi/main.tsp`. Вносите правки в TypeSpec и запускайте `make spec-gen`, чтобы обновить три OpenAPI-спецификации и `api/asyncapi-apiserver.yaml`. Для совместимости с парсерами `make spec-gen` публикует WebSocket-контракт в формате AsyncAPI 3.0.0. Он доступен в разделе [WebSocket на странице документации](http://apiserver.local/docs#websocket) и по адресу [`/asyncapi-apiserver.yaml`](http://apiserver.local/asyncapi-apiserver.yaml).

`make api` также генерирует Go-код из OpenAPI-спецификаций в `internal/api/gen/`.

## Жизненный цикл запуска pipeline

```mermaid
sequenceDiagram
    participant UI as Frontend
    participant API as API Server
    participant DB as PostgreSQL
    participant Sched as Scheduler
    participant ARGO as Argo Workflows
    participant K as Kafka
    participant S3 as MinIO

    UI->>API: POST /pipelines/{id}/run (входы)
    API->>DB: создать run (Created)

    loop worker: опрос БД
        Sched->>DB: claim Created-run'ов → Scheduled
        Sched->>K: событие run → Scheduled
    end
    Sched->>DB: резолв входов, создать операции (Scheduled)
    Sched->>Sched: собрать Argo Workflow (DAG, S3-артефакты, hooks)
    Sched->>ARGO: submit workflow
    Sched->>DB: привязать имя workflow к run'у

    ARGO->>ARGO: топологическая сортировка, параллельный запуск
    ARGO->>S3: поды: чтение кода и входов, запись выходов, логи подов

    ARGO-->>Sched: HTTP-колбэк: статус узла / run'а (lifecycle hooks)
    Sched->>DB: обновить статус
    Sched->>K: событие node / run

    K-->>API: консьюмер событий
    API-->>UI: WebSocket: снимок + обновления статусов

    UI->>API: GET логи операции
    API->>ARGO: метаданные workflow (артефакт main-logs)
    API->>S3: прочитать лог
    API-->>UI: логи
```

## Машина состояний

Единая модель статусов run'а и операций: `Created, Pending, Scheduled, Running, Succeeded, Failed, Error, Cancelled`.

```mermaid
stateDiagram-v2
    [*] --> Created: run создан (API)
    Created --> Scheduled: worker забрал run
    Scheduled --> Failed: ошибка планирования
    Scheduled --> Pending: Argo принял workflow
    Pending --> Running: операции запущены
    Running --> Succeeded: exit code = 0
    Running --> Failed: exit code ≠ 0
    Running --> Error: инфраструктурная ошибка
    Succeeded --> [*]
    Failed --> [*]
    Error --> [*]
```

Семантика:

- **Автоматических retry нет.** Ошибка пользовательского кода (exit code ≠ 0) → операция сразу `Failed`, исполнение графа останавливается. Повторить можно только новым запуском pipeline.
- Инфраструктурные сбои платформы (рестарт API Server / Scheduler) статусов не меняют: источник правды — PostgreSQL, состояние workflow живёт в Argo, in-memory view API Server'а восстанавливается снимком из БД и догоняется по Kafka-топику.
- Kubernetes не делает скрытых ретраев: под на операцию один, повторная попытка — только новый запуск.

## License

Проект распространяется под лицензией [Apache License 2.0](LICENSE).

### Ресурсы Python-задач

В `config` ноды `builtin.python` можно указать необязательные requests:

```json
{
  "pythonVersion": "3.12",
  "requirements": [],
  "bound": "cpu",
  "cpu": 0.5,
  "ram": "256Mi",
  "vram": "0",
  "diskSpace": "1Gi"
}
```

`cpu` задаётся в vCPU с точностью до 0.001; `ram`, `vram` и `diskSpace` — строками Kubernetes Quantity.
CPU, RAM и диск должны быть положительными; VRAM допускает ноль. `bound` принимает `cpu` или `gpu`.
Пропущенные поля не подставляются, `null` отклоняется.

Apiserver проверяет каждый указанный ресурс по потолку одной задачи из секции `python_node_resources`
(`cpu`, `ram`, `vram`, `disk_space`). В Helm значения задаются через `apiserver.pythonNodeResources`.
Вторая секция `user_compute_resources` задаёт бюджет всех вычислений одного пользователя
(Helm: `apiserver.userComputeResources`). При старте apiserver проверяется цепочка
`request задачи <= python_node_resources <= user_compute_resources` для каждого ресурса.
Обе секции обязательны; значения не определяются автоматически из кластера.
Сумма ресурсов активных задач пользователя пока не учитывается.
Проверка выполняется при сохранении, валидации, публикации и запуске ревизии.

При создании Argo Workflow `cpu`, `ram` и `diskSpace` передаются соответственно в
`container.resources.requests.cpu`, `memory` и `ephemeral-storage` основного контейнера задачи.
`bound` и `vram` пока только сохраняются и проверяются, GPU этим не выделяется.
Limits и общий бюджет workflow не задаются: requests используются для размещения и не ограничивают
максимальное фактическое потребление.
