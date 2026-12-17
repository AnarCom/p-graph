INSERT INTO folders (id, name)
VALUES ('10000000-0000-4000-8000-000000000000', 'Демо')
ON CONFLICT (id) DO NOTHING;

INSERT INTO pipelines (id, folder_id, name)
VALUES ('20000000-0000-4000-8000-000000000000', '10000000-0000-4000-8000-000000000000', 'Печать файла')
ON CONFLICT (id) DO NOTHING;

INSERT INTO pipeline_revisions (pipeline_id, revision, definition)
VALUES (
    '20000000-0000-4000-8000-000000000000',
    1,
    '{
        "schemaVersion": "0.1",
        "nodeCatalogVersion": "0.1",
        "inputs": {
            "sourceFile": {"type": "artifact.file", "title": "Исходный файл", "required": true}
        },
        "nodes": [
            {
                "id": "input-file",
                "type": "builtin.file-input",
                "typeVersion": 1,
                "title": "Загруженный файл",
                "config": {"inputName": "sourceFile"},
                "ui": {"position": {"x": 80, "y": 180}}
            },
            {
                "id": "input-text",
                "type": "builtin.value-input",
                "typeVersion": 1,
                "title": "Ввод значений",
                "config": {"values": [
                    {"name": "text", "title": "Текст", "dataType": "text", "value": ""},
                    {"name": "uppercase", "title": "Верхний регистр", "dataType": "boolean", "value": "true"}
                ]},
                "ui": {"position": {"x": 80, "y": 20}}
            },
            {
                "id": "python-transform",
                "type": "builtin.python",
                "typeVersion": 1,
                "title": "Python-обработка",
                "config": {"bound": "cpu", "cpu": 0.5, "ram": "256Mi", "diskSpace": "1Gi"},
                "inputs": [
                    {"name": "file", "title": "Файл", "dataType": "artifact.file"},
                    {"name": "settings", "title": "Значения", "dataType": "multipart"}
                ],
                "outputs": [{"name": "result", "title": "Результат", "dataType": "artifact.file"}],
                "ui": {"position": {"x": 380, "y": 60}}
            },
            {
                "id": "python-transform-2",
                "type": "builtin.python",
                "typeVersion": 1,
                "title": "Python-обработка 2",
                "config": {"bound": "cpu", "cpu": 0.5, "ram": "256Mi", "diskSpace": "1Gi"},
                "inputs": [
                    {"name": "file", "title": "Файл", "dataType": "artifact.file"}
                ],
                "outputs": [{"name": "result", "title": "Результат", "dataType": "artifact.file"}],
                "ui": {"position": {"x": 680, "y": 60}}
            },
            {
                "id": "print-text",
                "type": "builtin.console-print",
                "typeVersion": 1,
                "title": "Вывести в консоль",
                "config": {"prefix": ""},
                "ui": {"position": {"x": 680, "y": 180}}
            },
            {
                "id": "end",
                "type": "builtin.end",
                "typeVersion": 1,
                "title": "Конец",
                "config": {},
                "inputs": [{"name": "result", "title": "Результат", "dataType": "artifact.file"}],
                "ui": {"position": {"x": 980, "y": 60}}
            }
        ],
        "edges": [
            {"id": "edge-input-print", "source": {"nodeId": "input-file", "port": "file"}, "target": {"nodeId": "print-text", "port": "text"}},
            {"id": "edge-input-python", "source": {"nodeId": "input-file", "port": "file"}, "target": {"nodeId": "python-transform", "port": "file"}},
            {"id": "edge-values-python", "source": {"nodeId": "input-text", "port": "value"}, "target": {"nodeId": "python-transform", "port": "settings"}},
            {"id": "edge-python-python-2", "source": {"nodeId": "python-transform", "port": "result"}, "target": {"nodeId": "python-transform-2", "port": "file"}},
            {"id": "edge-python-2-end", "source": {"nodeId": "python-transform-2", "port": "result"}, "target": {"nodeId": "end", "port": "result"}}
        ],
        "ui": {"viewport": {"x": 0, "y": 0, "zoom": 0.82}}
    }'::jsonb
)
ON CONFLICT (pipeline_id, revision) DO NOTHING;
