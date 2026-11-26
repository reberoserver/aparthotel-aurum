-- AURUM v1.3.6 clean USD-only referral schema.
-- Migration 022 establishes the USD platform policy and performs only its
-- explicitly verified cents migration. This migration retires obsolete
-- mixed-currency review metadata and legacy RWF amount columns.
-- It intentionally does not rewrite currency labels or monetary values.
--
-- SAFETY NOTICE — CONTROLLED EXECUTION REQUIRED:
--   Direct manual execution of this SQL file is PROHIBITED. Always execute via
--   `node migrate.js --apply` (MysqlDatabase.runSchemaMigration), which runs full
--   record-level conflict detection, idempotent archival, and SHA-256 digest
--   certification in `archiveLegacyReferralEvidenceBeforeV24()`.
--   The SQL preflight guard below fails closed (ER_NO_SUCH_TABLE or ER_SUBQUERY_NO_1_ROW)
--   before any DROP COLUMN executes if `referral_legacy_history_archive` does not
--   exist, lacks `V24_ARCHIVE_COMPLETE`, contains `V24_ARCHIVE_INCOMPLETE`, or omits
--   any row from `referral_campaigns` or `referrals`.

SELECT (
  SELECT 'AURUM_V24_PREFLIGHT_OK'
  FROM DUAL
  WHERE EXISTS (
    SELECT 1
    FROM referral_legacy_history_archive
    WHERE source_table = '__ARCHIVE_STATE__'
      AND source_id = 'V24_ARCHIVE_COMPLETE'
  )
  AND NOT EXISTS (
    SELECT 1
    FROM referral_legacy_history_archive
    WHERE source_table = '__ARCHIVE_STATE__'
      AND source_id = 'V24_ARCHIVE_INCOMPLETE'
  )
  AND NOT EXISTS (
    SELECT 1
    FROM referral_campaigns rc
    WHERE NOT EXISTS (
      SELECT 1
      FROM referral_legacy_history_archive a
      WHERE a.source_table = 'referral_campaigns'
        AND a.source_id = CAST(rc.id AS CHAR)
    )
  )
  AND NOT EXISTS (
    SELECT 1
    FROM referrals r
    WHERE NOT EXISTS (
      SELECT 1
      FROM referral_legacy_history_archive a
      WHERE a.source_table = 'referrals'
        AND a.source_id = CAST(r.id AS CHAR)
    )
  )
  UNION ALL
  SELECT 'AURUM_V24_PREFLIGHT_BLOCKED_RUN_NODE_MIGRATE_APPLY_1'
  FROM DUAL
  WHERE NOT EXISTS (
    SELECT 1
    FROM referral_legacy_history_archive
    WHERE source_table = '__ARCHIVE_STATE__'
      AND source_id = 'V24_ARCHIVE_COMPLETE'
  )
  OR EXISTS (
    SELECT 1
    FROM referral_legacy_history_archive
    WHERE source_table = '__ARCHIVE_STATE__'
      AND source_id = 'V24_ARCHIVE_INCOMPLETE'
  )
  OR EXISTS (
    SELECT 1
    FROM referral_campaigns rc
    WHERE NOT EXISTS (
      SELECT 1
      FROM referral_legacy_history_archive a
      WHERE a.source_table = 'referral_campaigns'
        AND a.source_id = CAST(rc.id AS CHAR)
    )
  )
  OR EXISTS (
    SELECT 1
    FROM referrals r
    WHERE NOT EXISTS (
      SELECT 1
      FROM referral_legacy_history_archive a
      WHERE a.source_table = 'referrals'
        AND a.source_id = CAST(r.id AS CHAR)
    )
  )
  UNION ALL
  SELECT 'AURUM_V24_PREFLIGHT_BLOCKED_RUN_NODE_MIGRATE_APPLY_2'
  FROM DUAL
  WHERE NOT EXISTS (
    SELECT 1
    FROM referral_legacy_history_archive
    WHERE source_table = '__ARCHIVE_STATE__'
      AND source_id = 'V24_ARCHIVE_COMPLETE'
  )
  OR EXISTS (
    SELECT 1
    FROM referral_legacy_history_archive
    WHERE source_table = '__ARCHIVE_STATE__'
      AND source_id = 'V24_ARCHIVE_INCOMPLETE'
  )
  OR EXISTS (
    SELECT 1
    FROM referral_campaigns rc
    WHERE NOT EXISTS (
      SELECT 1
      FROM referral_legacy_history_archive a
      WHERE a.source_table = 'referral_campaigns'
        AND a.source_id = CAST(rc.id AS CHAR)
    )
  )
  OR EXISTS (
    SELECT 1
    FROM referrals r
    WHERE NOT EXISTS (
      SELECT 1
      FROM referral_legacy_history_archive a
      WHERE a.source_table = 'referrals'
        AND a.source_id = CAST(r.id AS CHAR)
    )
  )
) AS v24_archive_preflight_guard;

ALTER TABLE referral_campaigns
  DROP COLUMN IF EXISTS currency_review_status;

ALTER TABLE referral_campaigns
  DROP COLUMN IF EXISTS currency_review_notes;

ALTER TABLE referral_campaigns
  DROP COLUMN IF EXISTS bonus_amount_rwf;

ALTER TABLE referral_campaigns
  DROP COLUMN IF EXISTS min_qualifying_task_reward_rwf;

ALTER TABLE referrals
  DROP COLUMN IF EXISTS currency_review_status;

ALTER TABLE referrals
  DROP COLUMN IF EXISTS currency_review_notes;

ALTER TABLE referrals
  DROP COLUMN IF EXISTS bonus_amount_rwf;
