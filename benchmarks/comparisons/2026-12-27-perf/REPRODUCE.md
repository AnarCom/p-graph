# Повторение A/B

## Пересчитать сохранённые данные

Из корня репозитория, Python 3.9+ без внешних библиотек:

```bash
PACKAGE="$PWD/benchmarks/comparisons/2026-12-27-perf"
RECALC=$(mktemp -d /tmp/pgraph-recalc.XXXXXX)
for ARM in original improved; do
  python3 "$PACKAGE/tools/summarize.py" "$PACKAGE/$ARM/raw" "$RECALC/$ARM"
  PYTHONDONTWRITEBYTECODE=1 python3 "$PACKAGE/tools/derive.py" \
    "$PACKAGE/$ARM" --out "$RECALC/$ARM/derived.json"
  cp "$PACKAGE/profile.json" "$RECALC/$ARM/profile.json"
done
python3 "$PACKAGE/tools/compare.py" "$RECALC/original" "$RECALC/improved" \
  --out "$RECALC/comparison.json"
```

`summarize.py` и `compare.py` совпадают с использованными в измерении. `derive.py` добавляет точный счётчик POST и задержку публикаций. Сводка пересчитана из упакованных `.gz` и проверена на равенство исходной, в `validation/checks.json` сохранён результат.

## Повторить нагрузку на Colima

Нужны Docker context `colima`, Kubernetes context `colima` с Argo CRD, Helm, Python, одинаковый прогретый `pgraph-python-runner:3.12` и инфраструктурные образы. Идентификаторы всех измеренных образов находятся в `original/environment.json` и `improved/environment.json`. Mutable tags при новом pull могут дать другой образ. Перед сравнением проверьте версии и размеры VM по `profile.json`.

Оба варианта выполняются **последовательно**. Не запускайте build, race-тесты и второй стенд одновременно с измерением. Порты и namespace ниже должны быть свободны; данные внутри них одноразовые. `setup_cluster.py` не трогает namespace пользовательского `pgraph`, пропускает cluster-wide RBAC, CRD, Ingress и PVC. Для выбранных namespace используются emptyDir и случайные credentials в `private/` с правами 0600.

Подготовка общего рабочего каталога, из корня репозитория:

```bash
PACKAGE="$PWD/benchmarks/comparisons/2026-12-27-perf"
BASELINE="$PWD/benchmarks/baselines/2026-12-27-919b1b8"
export PGRAPH_AB_ROOT=$(mktemp -d /tmp/pgraph-ab-repeat.XXXXXX)
python3 -m venv "$PGRAPH_AB_ROOT/venv"
"$PGRAPH_AB_ROOT/venv/bin/pip" install -r "$BASELINE/tools/requirements.txt"

for ARM in original improved; do
  mkdir -p "$PGRAPH_AB_ROOT/$ARM"
  tar -xzf "$BASELINE/source.tar.gz" -C "$PGRAPH_AB_ROOT/$ARM"
  cp "$PACKAGE/tools/benchmark.py" "$PACKAGE/tools/ab_load.py" \
     "$PACKAGE/tools/summarize.py" "$PGRAPH_AB_ROOT/$ARM/"
  cp "$PACKAGE/$ARM/tools/"*.py "$PGRAPH_AB_ROOT/$ARM/"
  cp "$PACKAGE/$ARM/manifest.json" "$PACKAGE/profile.json" "$PGRAPH_AB_ROOT/$ARM/"
done

# Overlay the exact improved application sources; retain the generated API YAML
# and isolated build context from the baseline (the API specification is unchanged).
git archive a3dad1a go.mod go.sum internal cmd migrations test \
  | tar -xf - -C "$PGRAPH_AB_ROOT/improved/source"
cp "$PACKAGE/tools/Dockerfile.reproduce" "$PGRAPH_AB_ROOT/improved/source/Dockerfile.baseline"

docker --context colima build -f "$PGRAPH_AB_ROOT/original/source/Dockerfile.baseline" \
  -t pgraph-ab-repeat:original "$PGRAPH_AB_ROOT/original/source"
docker --context colima build -f "$PGRAPH_AB_ROOT/improved/source/Dockerfile.baseline" \
  -t pgraph-ab-repeat:improved "$PGRAPH_AB_ROOT/improved/source"
```

`Dockerfile.reproduce` — единый рецепт эквивалентной сборки итогового кода. Измеренный образ `pgraph-perf:verified` собирался из проверенного build image после двух commits; image IDs и application commit сохранены в evidence. При повторении получатся новые image IDs. API YAML из baseline можно использовать потому, что TypeSpec и API в этом пакете не менялись.

Следующий блок выполнить сначала с `ARM=original`, после сохранения результатов и удаления его стенда — с `ARM=improved`:

```bash
ARM=original
export PGRAPH_BASELINE_NAMESPACE="pgraph-ab-$ARM"
export PGRAPH_BASELINE_WORKFLOW_NAMESPACE="workflow-ab-$ARM"
export PGRAPH_BASELINE_IMAGE="pgraph-ab-repeat:$ARM"

# Expected: no resources. Stop if either namespace already exists.
kubectl --context colima get namespaces "$PGRAPH_BASELINE_NAMESPACE" \
  "$PGRAPH_BASELINE_WORKFLOW_NAMESPACE" --ignore-not-found

"$PGRAPH_AB_ROOT/venv/bin/python" "$PGRAPH_AB_ROOT/$ARM/setup_cluster.py" --apply-infra
kubectl --context colima -n "$PGRAPH_BASELINE_NAMESPACE" \
  rollout status statefulset/postgres --timeout=180s
kubectl --context colima -n "$PGRAPH_BASELINE_NAMESPACE" exec postgres-0 -- \
  psql -U pgraph -d pgraph -c 'CREATE EXTENSION IF NOT EXISTS pg_stat_statements;'
"$PGRAPH_AB_ROOT/venv/bin/python" "$PGRAPH_AB_ROOT/$ARM/setup_cluster.py" --apply
kubectl --context colima -n "$PGRAPH_BASELINE_NAMESPACE" \
  wait --for=condition=complete job/pgraph-migrations-1 --timeout=180s
kubectl --context colima -n "$PGRAPH_BASELINE_NAMESPACE" \
  rollout status deployment/apiserver --timeout=180s
kubectl --context colima -n "$PGRAPH_BASELINE_NAMESPACE" \
  rollout status deployment/scheduler --timeout=180s
"$PGRAPH_AB_ROOT/venv/bin/python" "$PACKAGE/tools/run_arm.py" "$ARM"

# Only after capture succeeded, and only the disposable namespaces just created:
kubectl --context colima delete namespace "$PGRAPH_BASELINE_NAMESPACE" \
  "$PGRAPH_BASELINE_WORKFLOW_NAMESPACE"
```

`run_arm.py` запускает свой port-forward на 127.0.0.1:18084 и монитор, делает smoke warmup, сбрасывает pg_stat_statements, выполняет неизменённый `ab_load.py`, сохраняет диагностику, останавливает свои процессы и строит сводку. Упакованный wrapper отличается от выполненного только переносимым путём к рабочему каталогу/Python и защитой от повторной записи поверх существующего raw; исходный wrapper сохранён в `validation/run_arm.executed.py`. Namespace в monitor/capture фиксированы для каждой стороны. Не переименовывайте их только в setup без соответствующей замены в этих скриптах.

Нагрузочный harness включает в себя управляемые ошибки, отмены и потенциальный OOM тестового API. Граница теста — свои namespace; его нельзя направлять на пользовательскую БД. Не публикуйте `private/`. Перед упаковкой raw скрипт capture удаляет сгенерированные credentials из логов.

## Проверки приложения

Финальные команды фактически выполнены на `pgraph-perf-verified-build:a3dad1a`, где находятся итоговые исходники, generated Go API и toolchain Go 1.26 с GCC:

```bash
go test -race -count=1 ./internal/... ./test/storage
```

Для storage suite задан `PGRAPH_TEST_DATABASE_URL` отдельного PostgreSQL 16, без него тесты будут skipped. Suite создаёт и удаляет собственную schema. Сквозной тест собран как `go test -c ./test/integration`; выполнен с `PGRAPH_API_BASE_URL` собственного improved API и `-test.v`, уже после завершения измерения. Его лог находится в `validation/e2e.log`. Docker-контейнер тестовой БД и оба namespace удалены; исходный проект остался Ready.
