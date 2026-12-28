# Повторение и сравнение

Пакет хранит измеренную версию и сценарии. Для нового результата используйте отдельную рабочую директорию и пустые namespace. Не запускайте нагрузку против пользовательской БД. Настройки в `profile.json` — условия сравнения, а не рекомендуемая production-конфигурация.

## Пересчитать сохранённые данные без Kubernetes

Из корня репозитория, Python 3.9+ без дополнительных библиотек:

```bash
python3 benchmarks/baselines/2026-12-27-919b1b8/tools/summarize.py \
  benchmarks/baselines/2026-12-27-919b1b8/raw /tmp/pgraph-recalculated
python3 benchmarks/baselines/2026-12-27-919b1b8/tools/compare.py \
  benchmarks/baselines/2026-12-27-919b1b8/results /tmp/pgraph-new-results \
  --out /tmp/pgraph-comparison.json
```

Для проверки сопоставимости положите `profile.json` рядом с новой `summary.json` либо на уровень выше. Comparator показывает изменения p50/p95/p99, ресурсов и отдельные проверки ошибок/статусов/OOM/хэшей. Отрицательная разница latency означает ускорение только среди измеренных завершений. Предупреждения о разных профилях или отсутствующих фазах требуют разбора; инструмент не объявляет автоматическую «победу» новой версии.

Сводка использует линейную интерполяцию `(N-1)*p`. Для графов сохранены N, min/mean/max и факт незавершённого UI. Данные подготовки и smoke исключены. `http.csv` содержит и ошибки, чтобы не скрывать неуспешные попытки.

## Собрать тот же baseline

Требуется Docker context `colima`, kubectl context `colima`, Helm, Node/npm (исходный прогон: Node 24.22.1), Python 3.9+, доступ к registry. K3s должен иметь Argo CRD/RBAC, как исходный локальный кластер. Скрипт не устанавливает CRD и cluster-wide объекты. Namespace `pgraph-baseline-919b` и `workflow-baseline-919b` должны отсутствовать. Не затирайте одноимённый существующий стенд; исходный benchmark уже удалён.

Из корня репозитория:

```bash
BENCH_PACKAGE_DIR="$PWD/benchmarks/baselines/2026-12-27-919b1b8"
BENCH_RUN_DIR=$(mktemp -d /tmp/pgraph-repeat.XXXXXX)
cp "$BENCH_PACKAGE_DIR"/tools/*.py "$BENCH_RUN_DIR/"
cp "$BENCH_PACKAGE_DIR/profile.json" "$BENCH_RUN_DIR/"
cp "$BENCH_PACKAGE_DIR/manifest.json" "$BENCH_RUN_DIR/"
tar -xzf "$BENCH_PACKAGE_DIR/source.tar.gz" -C "$BENCH_RUN_DIR"
cd "$BENCH_RUN_DIR"
python3 -m venv venv
venv/bin/pip install -r "$BENCH_PACKAGE_DIR/tools/requirements.txt"
npm --prefix source/typespec ci
npx --prefix source/typespec --no-install tsp compile source/typespec
npx --prefix source/typespec --no-install tsp compile source/typespec/asyncapi
docker --context colima build -f source/Dockerfile.baseline -t pgraph-baseline:919b1b8 source
docker --context colima build -f source/deploy/docker/Dockerfile.runner.baseline \
  -t pgraph-python-runner:3.12 source/deploy/docker
venv/bin/python setup_cluster.py --apply-infra
kubectl --context colima -n pgraph-baseline-919b wait \
  --for=condition=Ready pod/postgres-0 pod/kafka pod/minio --timeout=180s
kubectl --context colima -n pgraph-baseline-919b exec postgres-0 -- \
  psql -U pgraph -d pgraph -c 'CREATE EXTENSION IF NOT EXISTS pg_stat_statements;'
venv/bin/python setup_cluster.py --apply
kubectl --context colima -n pgraph-baseline-919b wait \
  --for=condition=complete job/pgraph-migrations-1 --timeout=180s
kubectl --context colima -n pgraph-baseline-919b rollout status deployment/apiserver --timeout=180s
kubectl --context colima -n pgraph-baseline-919b rollout status deployment/scheduler --timeout=180s
```

Сборка делает TypeSpec → OpenAPI/AsyncAPI → oapi-codegen → четыре Go binary. Это необходимо: ignored generated API отсутствуют в git archive. Исходный сервер собран Go 1.26-alpine, CGO_ENABLED=0. В `source.tar.gz` уже есть четыре сгенерированных YAML и Dockerfile измерительного стенда; его скрипты не исправляют приложение. Зафиксированные digest/image ID лежат в `environment.json`; mutable tag может дать другой образ при новом pull — сравните версии до интерпретации результата.

`setup_cluster.py` создаёт случайные credentials только в `private/` с правами 0600, заменяет DNS на собственные namespace, использует emptyDir и явные ресурсные лимиты. В пакет `private/` не включается. Скрипт использует Helm release name `baseline919b`, поэтому migration job имеет suffix `-1`.

## Запустить измерения

В рабочей директории benchmark:

```bash
mkdir -p raw
kubectl --context colima -n pgraph-baseline-919b port-forward \
  --address 127.0.0.1 service/apiserver-service 18082:8080 >forward.log 2>&1 &
BENCH_FORWARD_PID=$!
venv/bin/python monitor.py >monitor.log 2>&1 &
BENCH_MONITOR_PID=$!
```

Дождитесь строки `Forwarding from 127.0.0.1:18082` в forward.log. Затем:

```bash
venv/bin/python benchmark.py --url http://127.0.0.1:18082/api/v1 --stage smoke
kubectl --context colima -n pgraph-baseline-919b exec postgres-0 -- \
  psql -U pgraph -d pgraph -c 'SELECT pg_stat_statements_reset();'
venv/bin/python benchmark.py --url http://127.0.0.1:18082/api/v1 --stage main
venv/bin/python benchmark.py --url http://127.0.0.1:18082/api/v1 --stage matched
venv/bin/python benchmark.py --url http://127.0.0.1:18082/api/v1 --stage io
```

`main`: API 10/50/100 rps по 15 s; short 12×1/s; long 6×1/s; mixed 18×2/s (short,long,short); chain4 3×1/s; wide4 3×1/s; CPU 4×1/s; burst 20 одновременно. `matched`: long 6×0,5/s, затем mixed 18×1,5/s — short 1/s и long 0,5/s.

`io`: проверка результатов разных графов, генерация 64 MiB, три одиночных скачивания, три группы по четыре скачивания, затем uploads. В измеренном baseline первая группа из четырёх вызвала OOM, port-forward завершился, io остановился на первом upload. Сохраните `kubectl get pods -o json`, события и `kubectl logs deployment/apiserver --previous` **до следующего рестарта**. Разделяйте первичный OOM и последующие транспортные ошибки.

Восстановление соединения и продолжение выполненного протокола:

```bash
kill "$BENCH_FORWARD_PID" 2>/dev/null || true
kubectl --context colima -n pgraph-baseline-919b rollout status deployment/apiserver --timeout=180s
kubectl --context colima -n pgraph-baseline-919b port-forward \
  --address 127.0.0.1 service/apiserver-service 18083:8080 >forward-recovery.log 2>&1 &
BENCH_FORWARD_PID=$!
```

После появления Forwarding:

```bash
venv/bin/python benchmark.py --url http://127.0.0.1:18083/api/v1 --stage uploads
venv/bin/python benchmark.py --url http://127.0.0.1:18083/api/v1 --stage faults
venv/bin/python benchmark.py --url http://127.0.0.1:18083/api/v1 --stage api_stress
```

Если улучшенная версия выдержала скачивания, `io` уже выполнит uploads; отдельная стадия `uploads` всё равно даёт именованные фазы upload_<size> для сравнения. Дополнительные первые uploads останутся фазой `uploads`; учитывайте отличие прогрева. Для строгого эксперимента без такого различия в следующем A/B прогоне разделите io/uploads одинаково в **обоих** вариантах и сохраните новый protocol ID.

`faults`: отмена run, отмена node (каждая N=1) и два намеренных RuntimeError. `api_stress`: 250/500/1000 rps по 10 s на заполненной истории. Нагрузка идёт через HTTP/WS только в собственный namespace. Каждый второй запуск имеет дополнительный line observer. Memory guard останавливает новые запуски при node available<384 MiB; он не защищает отдельный контейнер от его собственного лимита.

## Сохранение и завершение

Сохраните параметры фактического узла в initial-environment.json для capture.py, например:

```bash
python3 - <<'PY'
import json,subprocess,pathlib
x=json.loads(subprocess.check_output(['kubectl','--context','colima','get','nodes','-o','json']))
y={'nodes':[{'name':n['metadata']['name'],'capacity':n['status']['capacity'],'allocatable':n['status']['allocatable'],'nodeInfo':n['status']['nodeInfo']} for n in x['items']]}
pathlib.Path('initial-environment.json').write_text(json.dumps(y))
PY
venv/bin/python capture.py
touch STOP_MONITOR
wait "$BENCH_MONITOR_PID"
python3 summarize.py raw results
cp profile.json results/profile.json
kill "$BENCH_FORWARD_PID" 2>/dev/null || true
```

capture.py сохраняет clocks, runtime image ID, итоговые pod/workflow, логи и синтетическую БД; очищает собственные сгенерированные пароли в raw. Не публикуйте private/, kubeconfig, shell environment или посторонние docker inventories. Сожмите JSONL gzip; summarize.py читает gzip напрямую. После проверки сохранённых файлов удалите **только созданные для прогона namespace**.

## Сравнение с улучшенной версией

Сохранённые raw и source.tar.gz не перезаписывать. Экспортируйте новый commit в отдельный `source/`, повторите те же шаги codegen/build, используйте отдельный image tag (`PGRAPH_BASELINE_IMAGE` поддерживается setup_cluster.py), а runner соберите с nodeserver этой же версии. Обновите manifest с фактическим commit; переиспользуйте workload/protocol/resource profile. По умолчанию monitor/capture работают с указанными выше namespace; для другого имени согласованно поменяйте их константы и настройки setup.

Сделайте несколько независимых прогонов каждой версии в сопоставимых условиях. Проверьте source/image/version и профиль до сравнения. В первую очередь: доля принятых запусков, терминальные статусы всех узлов, корректность outputs, отсутствие OOM. Затем: latency, throughput, очередь, SQL и ресурсы. Сырые timestamps позволяют пересчитать другие метрики без повторного запуска.
