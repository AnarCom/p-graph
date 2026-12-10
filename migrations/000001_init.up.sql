CREATE TYPE execution_status AS ENUM (
    'Created',
    'Pending',
    'Scheduled',
    'Running',
    'Succeeded',
    'Failed',
    'Error',
    'Cancelled',
    'Omitted',
    'Cancelling'
);

CREATE TABLE folders (
    id         UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
    parent_id  UUID        REFERENCES folders (id) ON DELETE CASCADE,
    name       TEXT        NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX idx_folders_parent_id ON folders (parent_id);

CREATE TABLE pipelines (
    id         UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
    folder_id  UUID        REFERENCES folders (id),
    name       TEXT        NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX idx_pipelines_folder_id ON pipelines (folder_id);

CREATE TABLE pipeline_revisions (
    pipeline_id UUID        NOT NULL REFERENCES pipelines (id) ON DELETE CASCADE,
    revision    INTEGER     NOT NULL CHECK (revision > 0),
    definition  JSONB       NOT NULL,
    created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),

    PRIMARY KEY (pipeline_id, revision)
);

CREATE TABLE pipeline_drafts (
    pipeline_id   UUID        PRIMARY KEY REFERENCES pipelines (id) ON DELETE CASCADE,
    base_revision INTEGER,
    definition    JSONB       NOT NULL,
    created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE catalog_versions (
    version     TEXT        PRIMARY KEY,
    released_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE node_types (
    type          TEXT        NOT NULL,
    version       INTEGER     NOT NULL CHECK (version > 0),
    title         TEXT        NOT NULL,
    description   TEXT        NOT NULL DEFAULT '',
    category      TEXT        NOT NULL,
    status        TEXT        NOT NULL DEFAULT 'active'
                  CHECK (status IN ('active', 'deprecated', 'disabled')),
    inputs        JSONB       NOT NULL,
    outputs       JSONB       NOT NULL,
    config_schema JSONB       NOT NULL,
    created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),

    PRIMARY KEY (type, version)
);

CREATE TABLE catalog_version_types (
    catalog_version   TEXT    NOT NULL REFERENCES catalog_versions (version) ON DELETE CASCADE,
    node_type         TEXT    NOT NULL,
    node_type_version INTEGER NOT NULL,

    PRIMARY KEY (catalog_version, node_type, node_type_version),
    FOREIGN KEY (node_type, node_type_version) REFERENCES node_types (type, version)
);

CREATE TABLE artifacts (
    id           UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
    folder_id    UUID        REFERENCES folders (id) ON DELETE CASCADE,
    filename     TEXT        NOT NULL,
    content_type TEXT        NOT NULL DEFAULT 'application/octet-stream',
    size_bytes   BIGINT      NOT NULL,
    s3_key       TEXT        NOT NULL UNIQUE,
    created_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE pipeline_revision_inputs (
    pipeline_id UUID        NOT NULL,
    revision    INTEGER     NOT NULL,
    input_name  TEXT        NOT NULL,
    artifact_id UUID        NOT NULL REFERENCES artifacts (id) ON DELETE CASCADE,
    updated_at  TIMESTAMPTZ NOT NULL DEFAULT now(),

    PRIMARY KEY (pipeline_id, revision, input_name),
    FOREIGN KEY (pipeline_id, revision)
        REFERENCES pipeline_revisions (pipeline_id, revision) ON DELETE CASCADE
);

CREATE TABLE node_contents (
    pipeline_id  UUID        NOT NULL REFERENCES pipelines (id) ON DELETE CASCADE,
    node_id      TEXT        NOT NULL,
    content_type TEXT        NOT NULL,
    s3_key       TEXT        NOT NULL,
    updated_at   TIMESTAMPTZ NOT NULL DEFAULT now(),

    PRIMARY KEY (pipeline_id, node_id)
);

CREATE TABLE runs (
    id            UUID             PRIMARY KEY DEFAULT gen_random_uuid(),
    pipeline_id   UUID             NOT NULL,
    revision      INTEGER          NOT NULL,
    workflow_name TEXT             UNIQUE,
    cancellation_claimed_at TIMESTAMPTZ,
    inputs        JSONB            NOT NULL DEFAULT '{}',
    status        execution_status NOT NULL DEFAULT 'Created',
    created_at    TIMESTAMPTZ      NOT NULL DEFAULT now(),
    updated_at    TIMESTAMPTZ      NOT NULL DEFAULT now(),
    started_at    TIMESTAMPTZ,
    finished_at   TIMESTAMPTZ,

    FOREIGN KEY (pipeline_id, revision)
        REFERENCES pipeline_revisions (pipeline_id, revision) ON DELETE CASCADE
);
CREATE INDEX idx_runs_pipeline_id ON runs (pipeline_id);
CREATE INDEX idx_runs_status_created ON runs (status) WHERE status = 'Created';

CREATE TABLE operations (
    id          UUID             PRIMARY KEY DEFAULT gen_random_uuid(),
    run_id      UUID             NOT NULL REFERENCES runs (id) ON DELETE CASCADE,
    node_id     TEXT             NOT NULL,
    status      execution_status NOT NULL DEFAULT 'Created',
    attempt     INTEGER          NOT NULL DEFAULT 1,
    exit_code   INTEGER,
    log_key     TEXT,
    artifacts   JSONB,
    runner_address TEXT,
    runner_port INTEGER,
    cancellation_claimed_at TIMESTAMPTZ,
    created_at  TIMESTAMPTZ      NOT NULL DEFAULT now(),
    updated_at  TIMESTAMPTZ      NOT NULL DEFAULT now(),
    started_at  TIMESTAMPTZ,
    finished_at TIMESTAMPTZ,

    UNIQUE (run_id, node_id)
);
CREATE INDEX idx_operations_run_id ON operations (run_id);
