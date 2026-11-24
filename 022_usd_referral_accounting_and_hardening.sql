-- ============================================================================
-- AURUM Migration 022: USD-Only Referral Accounting & Demo Hardening
-- Target: MariaDB 11.4+ / MySQL 8.0+ (InnoDB, utf8mb4_unicode_ci)
--
-- AURUM is still in development and has processed no genuine customer
-- financial activity. This migration establishes the USD operating policy.
-- It DOES NOT infer denomination from old columns, convert amounts, or zero
-- legacy *_rwf values. Explicit USD-cent configuration is required before a
-- non-default campaign can be activated.
-- ============================================================================

SET NAMES utf8mb4;
SET time_zone = '+00:00';

-- 1. Add currency and explicit integer USD-cent fields.
ALTER TABLE referral_campaigns
  ADD COLUMN IF NOT EXISTS currency VARCHAR(32) NULL DEFAULT NULL AFTER is_active,
  ADD COLUMN IF NOT EXISTS bonus_amount_usd_cents BIGINT NULL AFTER currency,
  ADD COLUMN IF NOT EXISTS min_qualifying_task_reward_usd_cents BIGINT NULL AFTER bonus_amount_usd_cents,
  ADD COLUMN IF NOT EXISTS currency_review_status VARCHAR(32) NULL DEFAULT NULL AFTER min_qualifying_task_reward_usd_cents,
  ADD COLUMN IF NOT EXISTS currency_review_notes TEXT NULL AFTER currency_review_status;

-- 2. Ensure the canonical USD campaign exists. These are explicit configuration
-- values (200 cents bonus, 100 cents qualifying floor), not converted values.
INSERT IGNORE INTO referral_campaigns (
  id, code, name, name_fr, name_en, description, description_fr, description_en,
  is_active, currency, bonus_amount_usd_cents, min_qualifying_task_reward_usd_cents,
  currency_review_status, currency_review_notes,
  bonus_amount_rwf, min_qualifying_task_reward_rwf,
  min_qualifying_tasks, max_total_bonuses, max_bonuses_per_referrer,
  require_verified_referrer, require_referred_verified
) VALUES (
  'ref_camp_usd_default',
  'AURUM_ONE_LEVEL_USD',
  'AURUM One-Level Referral Programme (USD)',
  'Programme de parrainage AURUM (1 niveau — USD)',
  'AURUM One-Level Referral Programme (USD)',
  'Fixed promotional marketing bonus ($2.00 USD) awarded once after a referred member completes a qualifying QA-approved task.',
  'Bonus marketing promotionnel fixe (2,00 $ USD) attribué après qu’un filleul a accompli une mission qualifiante approuvée par l’assurance qualité.',
  'Fixed promotional marketing bonus ($2.00 USD) awarded once after a referred member completes a qualifying QA-approved task.',
  1, 'USD', 200, 100, 'VERIFIED',
  'Canonical USD campaign: 200 USD cents bonus / 100 USD cents qualifying floor',
  0, 0, 1, NULL, 25, 1, 0
);

-- Preserve existing explicit USD-cent configuration; fill only missing canonical
-- configuration with the documented defaults. Never read legacy *_rwf fields.
UPDATE referral_campaigns
SET currency = 'USD',
    bonus_amount_usd_cents = COALESCE(bonus_amount_usd_cents, 200),
    min_qualifying_task_reward_usd_cents = COALESCE(min_qualifying_task_reward_usd_cents, 100),
    currency_review_status = 'VERIFIED',
    currency_review_notes = COALESCE(currency_review_notes, 'Canonical USD campaign configuration')
WHERE id = 'ref_camp_usd_default' OR code = 'AURUM_ONE_LEVEL_USD';

-- 3. All development campaigns use USD. Campaigns without explicit cent values
-- are disabled until configured; their legacy amount columns remain untouched.
UPDATE referral_campaigns
SET currency = 'USD',
    currency_review_status = CASE
      WHEN bonus_amount_usd_cents IS NOT NULL AND min_qualifying_task_reward_usd_cents IS NOT NULL THEN 'VERIFIED'
      ELSE 'REQUIRES_CONFIGURATION'
    END,
    currency_review_notes = CASE
      WHEN bonus_amount_usd_cents IS NOT NULL AND min_qualifying_task_reward_usd_cents IS NOT NULL
        THEN COALESCE(currency_review_notes, 'USD campaign configuration verified')
      ELSE 'Set explicit USD-cent bonus and qualifying minimum before activation; legacy amount fields were not converted'
    END,
    is_active = CASE
      WHEN (id = 'ref_camp_usd_default' OR code = 'AURUM_ONE_LEVEL_USD') THEN is_active
      WHEN bonus_amount_usd_cents IS NULL OR min_qualifying_task_reward_usd_cents IS NULL THEN 0
      ELSE is_active
    END;

-- 4. Add USD-cent and review fields to referrals.
ALTER TABLE referrals
  ADD COLUMN IF NOT EXISTS currency VARCHAR(32) NULL DEFAULT NULL AFTER qualifying_tasks_completed,
  ADD COLUMN IF NOT EXISTS bonus_amount_usd_cents BIGINT NULL AFTER currency,
  ADD COLUMN IF NOT EXISTS currency_review_status VARCHAR(32) NULL DEFAULT NULL AFTER bonus_amount_usd_cents,
  ADD COLUMN IF NOT EXISTS currency_review_notes TEXT NULL AFTER currency_review_status;

-- Referral currency follows the platform's USD-only policy. Do not infer it
-- from tasks, deposits, reward approvals, marketing transactions, or commissions.
-- Do not populate, convert, or zero bonus amount fields in this migration.
UPDATE referrals
SET currency = 'USD',
    currency_review_status = CASE
      WHEN bonus_amount_usd_cents IS NOT NULL THEN 'VERIFIED'
      ELSE 'REQUIRES_CONFIGURATION'
    END,
    currency_review_notes = CASE
      WHEN bonus_amount_usd_cents IS NOT NULL
        THEN COALESCE(currency_review_notes, 'USD referral currency set by platform policy')
      ELSE 'Set explicit referral bonus_amount_usd_cents; legacy bonus_amount_rwf was not converted'
    END;

-- All existing rows have now been assigned the USD policy before NOT NULL defaults.
ALTER TABLE referral_campaigns
  MODIFY COLUMN currency VARCHAR(32) NOT NULL DEFAULT 'USD';
ALTER TABLE referrals
  MODIFY COLUMN currency VARCHAR(32) NOT NULL DEFAULT 'USD';

-- Enforce USD-only values at the database layer as well as in application services.
SET @aurum_ref_campaign_usd_check_exists = (
  SELECT COUNT(*) FROM information_schema.TABLE_CONSTRAINTS
  WHERE CONSTRAINT_SCHEMA = DATABASE()
    AND TABLE_NAME = 'referral_campaigns'
    AND CONSTRAINT_NAME = 'chk_ref_campaigns_usd_only'
    AND CONSTRAINT_TYPE = 'CHECK'
);
SET @aurum_ref_campaign_usd_check_sql = IF(
  @aurum_ref_campaign_usd_check_exists = 0,
  'ALTER TABLE referral_campaigns ADD CONSTRAINT chk_ref_campaigns_usd_only CHECK (currency = ''USD'')',
  'SELECT 1'
);
PREPARE aurum_ref_campaign_usd_check_stmt FROM @aurum_ref_campaign_usd_check_sql;
EXECUTE aurum_ref_campaign_usd_check_stmt;
DEALLOCATE PREPARE aurum_ref_campaign_usd_check_stmt;

SET @aurum_referral_usd_check_exists = (
  SELECT COUNT(*) FROM information_schema.TABLE_CONSTRAINTS
  WHERE CONSTRAINT_SCHEMA = DATABASE()
    AND TABLE_NAME = 'referrals'
    AND CONSTRAINT_NAME = 'chk_referrals_usd_only'
    AND CONSTRAINT_TYPE = 'CHECK'
);
SET @aurum_referral_usd_check_sql = IF(
  @aurum_referral_usd_check_exists = 0,
  'ALTER TABLE referrals ADD CONSTRAINT chk_referrals_usd_only CHECK (currency = ''USD'')',
  'SELECT 1'
);
PREPARE aurum_referral_usd_check_stmt FROM @aurum_referral_usd_check_sql;
EXECUTE aurum_referral_usd_check_stmt;
DEALLOCATE PREPARE aurum_referral_usd_check_stmt;

CREATE INDEX IF NOT EXISTS idx_ref_campaigns_curr_active ON referral_campaigns(currency, is_active);
CREATE INDEX IF NOT EXISTS idx_referrals_curr_status ON referrals(currency, status);

-- 5. Idempotent demo deactivation and guardrail reinforcement.
UPDATE system_settings
SET setting_value = 'false'
WHERE setting_key IN ('DEMO_MARKETPLACE_ENABLED', 'ENABLE_DEMO_SWITCHER')
  AND COALESCE(setting_value, '') <> 'false';

UPDATE roles
SET is_active = 0
WHERE id = 'ROLE_DEMO_ADMIN' AND COALESCE(is_active, 1) <> 0;

UPDATE permissions
SET is_active = 0
WHERE (id = 'perm_demo_sandbox' OR code = 'demo:sandbox_manage' OR permission_code = 'demo:sandbox_manage')
  AND COALESCE(is_active, 1) <> 0;

UPDATE user_roles
SET is_active = 0,
    reason = COALESCE(NULLIF(TRIM(reason), ''), 'Demo sandbox role permanently removed')
WHERE role_id = 'ROLE_DEMO_ADMIN' AND COALESCE(is_active, 1) <> 0;

UPDATE users
SET status = 'DEACTIVATED'
WHERE COALESCE(is_demo, 0) = 1
  AND deleted_at IS NULL
  AND COALESCE(status, '') <> 'DEACTIVATED';

UPDATE login_sessions
SET is_revoked = 1
WHERE COALESCE(is_revoked, 0) = 0
  AND user_id IN (SELECT id FROM users WHERE COALESCE(is_demo, 0) = 1);

UPDATE tasks
SET status = 'CANCELLED', is_demo_enabled = 0
WHERE COALESCE(is_demo, 0) = 1
  AND (COALESCE(status, '') <> 'CANCELLED' OR COALESCE(is_demo_enabled, 0) <> 0);

UPDATE business_directory
SET verification_status = 'ARCHIVED'
WHERE (COALESCE(is_demo, 0) = 1 OR record_type = 'DEMO_BUSINESS')
  AND COALESCE(verification_status, '') <> 'ARCHIVED';

-- 6. Register schema migration V22.
INSERT IGNORE INTO schema_migrations (version, name)
VALUES ('2026.11.24_v22_usd_referral_accounting_and_hardening', 'v22_usd_referral_accounting_and_hardening');
