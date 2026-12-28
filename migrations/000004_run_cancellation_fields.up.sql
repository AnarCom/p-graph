-- Also safe for databases already created from the updated initial migration
-- or upgraded locally before these versioned migrations were introduced.
BEGIN;
SET LOCAL lock_timeout = '5s';

ALTER TABLE runs ADD COLUMN IF NOT EXISTS cancellation_claimed_at TIMESTAMPTZ;
ALTER TABLE operations ADD COLUMN IF NOT EXISTS runner_address TEXT;
ALTER TABLE operations ADD COLUMN IF NOT EXISTS runner_port INTEGER;
ALTER TABLE operations ADD COLUMN IF NOT EXISTS cancellation_claimed_at TIMESTAMPTZ;

ALTER TABLE runs ALTER COLUMN status SET DEFAULT 'Created'::execution_status;
ALTER TABLE operations ALTER COLUMN status SET DEFAULT 'Created'::execution_status;
CREATE INDEX IF NOT EXISTS idx_runs_status_created ON runs (status) WHERE status = 'Created';
COMMIT;
