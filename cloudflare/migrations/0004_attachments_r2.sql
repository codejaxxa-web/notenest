-- Move attachment bytes out of D1 and into R2.
--
-- Why: attachments were stored as base64 TEXT inside D1. Base64 inflates every
-- file by ~33%, D1 caps a single row near 2 MB, and the whole note payload had
-- to be downloaded and decoded just to open a note. R2 holds the bytes; D1
-- keeps only metadata plus the object key.
--
-- This migration is additive and reversible. Existing rows keep their
-- data_base64 and have r2_key NULL; the Worker reads whichever is present, so
-- nothing breaks while the backfill runs.

ALTER TABLE attachments ADD COLUMN r2_key TEXT;

CREATE INDEX IF NOT EXISTS idx_attachments_r2_key ON attachments(r2_key);
