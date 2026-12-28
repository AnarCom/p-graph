# Fresh A/B: main против perf/backend-baseline-improvements

Оригинал: main `919b1b8fbbd6596b71611b0870cf45a116f34fb0`, после `git pull --ff-only origin main` (already up to date).
Доработка: `a3dad1a` (основные изменения `122a876` + обработка оборванного ответа) — отдельная локальная ветка `perf/backend-baseline-improvements`.

Включены четыре связанные доработки:

- Атомарная замена последних inputs ревизии с `FOR NO KEY UPDATE`; этот режим совместим с FK KEY SHARE от вставки runs. Каждый run сохраняет независимый snapshot. API и запоминание последних inputs сохранены; выделение defaults в отдельный API в этот commit не входит.
- Разрешено успешное завершение без наблюдённых Created→Pending→Running промежуточных событий. БД не перезаписывает конечный статус поздними или дублированными callbacks; отмена сохраняет приоритет.
- Скачивание raw/tar.gz потоком с закрытием S3 reader при EOF, ошибке и отключении клиента. Клиент получает прежний octet-stream.
- Kafka status producer использует BatchTimeout=10 ms при прежнем синхронном RequiredAcks=All. Line producer не менялся.

Continuous scheduler, leases/outbox, изменение Argo hooks, immutable code revisions, TTL телеметрии и warm runner требуют отдельных итераций. Они не включены в измеряемый эффект этой ветки.

Каждый вариант запускается последовательно на собственной пустой БД в отдельных namespace, на той же Colima VM (6 CPU, ~7,74 GiB). Исходный пользовательский проект остаётся запущенным. Во время нагрузки не выполняются build/race-тесты и не запущен второй A/B-стенд. Docker image IDs и параметры узла сохраняются отдельно для каждой стороны.

Ресурсные бюджеты соответствуют исходному baseline: API 1 CPU/512 MiB, scheduler 1 CPU/256 MiB, PostgreSQL 1 CPU/768 MiB, Kafka 1 CPU/1024 MiB (heap 512), MinIO 1 CPU/512 MiB, Argo server/controller по 1 CPU/256 MiB. Argo 3.4.6, PostgreSQL 16, Kafka 3.9/one partition; worker poll5s/batch10/concurrency4. Python runner остаётся тем же прогретым образом, без requirements. Новый протокол называется `pgraph-fresh-ab-v1`.

Обе стороны выполняют один и тот же `tools/ab_load.py`, используя сохранённый baseline `benchmark.py`:

1. Один smoke warmup; затем pg_stat_statements reset.
2. API read 100 и 1000 rps, по 10 s, четыре одинаковых endpoint.
3. Short 12×1/s, long 6×0,5/s, mixed 18×1,5/s (short,long,short), chain4 3×1/s, wide4 3×1/s, CPU+tracer 4×1/s.
4. Burst: 20 одновременных POST одной revision. Считаются все попытки, а не только успешные.
5. Cancel run, cancel node и два намеренных RuntimeError.
6. Проверка outputs разных графов по SHA-256; uploads 1/16/64 MiB по три раза.
7. Один запуск с output 64 MiB, три одиночных скачивания и ровно одна группа из четырёх одновременных скачиваний. Этот тест последний: в случае OOM остальные серии не портятся отказом port-forward.

Для всех графов действует одинаковый grace20s после терминального run на ожидание терминальных узлов; обычный предел наблюдения120s. У cancellation сохранён исходный timeout150s. Поэтому chain4 failure не превращается в «успешную latency120s». Скорость считается отдельно от полноты статусов.

Это новый сопоставимый протокол, а не побитовое повторение исходного большого baseline: начальные read ступени, порядок I/O и количество параллельных downloads отличаются. Старый baseline неизменён; основной вывод строится на свежей паре original/improved. В burst число принятых запусков может отличаться — latency этих фаз нельзя сравнивать как одинаковую фактическую нагрузку.

Сэмплы ресурсов5s, SQL2/15s, Kafka30s; короткие пики могут быть пропущены. OOM подтверждается Kubernetes lastState/restart, не максимумом sampled RAM. Один A/B-проход и небольшие N графов не дают production SLO или доверительных интервалов. Протокол сохраняет исходные synthetic workloads; long — sleep20, не CPU saturation.
