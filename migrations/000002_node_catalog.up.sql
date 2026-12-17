INSERT INTO catalog_versions (version) VALUES ('0.1');

INSERT INTO node_types (type, version, title, description, category, status, inputs, outputs, config_schema) VALUES
(
    'builtin.file-input', 1,
    'Загруженный файл', 'Получить файловый артефакт из входов запуска', 'files', 'active',
    '[]'::jsonb,
    '[{"name": "file", "title": "Файл", "dataType": "artifact.file"}]'::jsonb,
    '{
        "$schema": "https://json-schema.org/draft/2020-12/schema",
        "type": "object",
        "properties": {
            "inputName": {"type": "string", "title": "Имя входа", "default": "sourceFile"}
        },
        "required": ["inputName"],
        "additionalProperties": false
    }'::jsonb
),
(
    'builtin.console-print', 1,
    'Вывести в консоль', 'Записать строку в журнал запуска', 'text', 'active',
    '[{"name": "text", "title": "Текст", "dataType": "text", "minConnections": 1, "maxConnections": 1}]'::jsonb,
    '[{"name": "done", "title": "Завершено", "dataType": "control"}]'::jsonb,
    '{
        "$schema": "https://json-schema.org/draft/2020-12/schema",
        "type": "object",
        "properties": {
            "prefix": {"type": "string", "title": "Префикс", "default": ""}
        },
        "additionalProperties": false
    }'::jsonb
),
(
    'builtin.python', 1,
    'Python-код', 'Выполнить произвольный python-скрипт', 'compute', 'active',
    '[]'::jsonb,
    '[]'::jsonb,
    '{
        "$schema": "https://json-schema.org/draft/2020-12/schema",
        "type": "object",
        "properties": {
            "pythonVersion": {
                "type": "string",
                "title": "Версия Python",
                "enum": ["3.12", "3.13", "3.14"],
                "default": "3.12"
            },
            "bound": {"type": "string", "title": "Тип нагрузки", "enum": ["cpu", "gpu"]},
            "cpu": {"type": "number", "title": "CPU (vCPU)"},
            "ram": {"type": "string", "title": "RAM"},
            "vram": {"type": "string", "title": "VRAM"},
            "diskSpace": {"type": "string", "title": "Временный диск"},
            "requirements": {
                "type": "array",
                "items": {"type": "string"},
                "title": "Зависимости Python",
                "default": []
            }
        },
        "additionalProperties": false
    }'::jsonb
),
(
    'builtin.value-input', 1,
    'Ввод значений', 'Передать одно значение или набор именованных полей', 'text', 'active',
    '[]'::jsonb,
    '[{"name": "value", "title": "Выход", "dataType": "text"}]'::jsonb,
    '{
        "$schema": "https://json-schema.org/draft/2020-12/schema",
        "type": "object",
        "properties": {
            "values": {"type": "array", "items": {"type": "object"}, "title": "Значения"}
        },
        "required": ["values"],
        "additionalProperties": false
    }'::jsonb
),
(
    'builtin.end', 1,
    'Конец', 'Собрать финальные артефакты запуска', 'output', 'active',
    '[]'::jsonb,
    '[]'::jsonb,
    '{
        "$schema": "https://json-schema.org/draft/2020-12/schema",
        "type": "object",
        "properties": {},
        "additionalProperties": false
    }'::jsonb
);

INSERT INTO catalog_version_types (catalog_version, node_type, node_type_version) VALUES
    ('0.1', 'builtin.file-input', 1),
    ('0.1', 'builtin.console-print', 1),
    ('0.1', 'builtin.python', 1),
    ('0.1', 'builtin.value-input', 1),
    ('0.1', 'builtin.end', 1);
