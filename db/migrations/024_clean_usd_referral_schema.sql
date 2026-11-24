-- AURUM v1.3.6 clean USD-only referral schema.
-- Migration 022 establishes the USD platform policy and performs only its
-- explicitly verified cents migration. This migration retires obsolete
-- mixed-currency review metadata and legacy RWF amount columns.
-- It intentionally does not rewrite currency labels or monetary values.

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
