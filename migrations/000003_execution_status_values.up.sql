-- Existing databases may still have the original seven execution statuses.
-- Commit enum additions before using them in defaults/indexes (migration 4).
ALTER TYPE execution_status ADD VALUE IF NOT EXISTS 'Created' BEFORE 'Pending';
ALTER TYPE execution_status ADD VALUE IF NOT EXISTS 'Omitted' AFTER 'Cancelled';
ALTER TYPE execution_status ADD VALUE IF NOT EXISTS 'Cancelling' AFTER 'Omitted';
