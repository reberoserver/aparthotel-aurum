AURUM Platform — Controlled Database Migration Guide (V1–V20)
Target Engine: MariaDB 11.4.13-cll-lve / InnoDB (utf8mb4_unicode_ci)

1. Included Migration Chain (Ordered V1 -> V20)
   - V1  (2026.03.01_v1):                                                      db/mysql_migration.sql
   - V2  (2026.03.15_v2_phase1_external_clients):                              db/migrations/002_phase1_external_clients_funding.sql
   - V3  (2026.03.22_v3_phase2_client_tasks):                                  db/migrations/003_phase2_client_tasks_approval.sql
   - V4  (2026.04.01_v4_phase3_referral_programme):                            db/migrations/004_phase3_referral_programme.sql
   - V5  (2026.04.10_v5_phase3_referral_completion):                           db/migrations/005_phase3_referral_completion.sql
   - V6  (2026.04.20_v6_google_oauth):                                         db/migrations/006_phase3_google_oauth.sql
   - V7  (2026.05.01_v7_wallet_financial_control):                             db/migrations/007_wallet_financial_control.sql
   - V8  (2026.05.10_v8_wallet_withdrawal_settlement):                         db/migrations/008_wallet_withdrawal_settlement_control.sql
   - V9  (2026.05.20_v9_fraud_status_compatibility):                           db/migrations/009_fraud_status_compatibility.sql
   - V10 (2026.06.01_v10_purchase_referral_commissions):                       db/migrations/010_purchase_referral_commissions.sql
   - V11 (2026.06.15_v11_company_funding_workflow):                            db/migrations/011_company_funding_workflow.sql
   - V12 (2026.06.20_v12_drc_localization_demo_marketplace):                   db/migrations/012_drc_localization_demo_marketplace.sql
   - V13 (2026.06.25_v13_launch_demo_directory_ledger):                        db/migrations/013_drc_launch_demo_directory_ledger.sql
   - V14 (2026.07.05_v14_security_rbac_directory_reconciliation):              db/migrations/014_v122_security_rbac_directory_reconciliation.sql
   - V15 (2026.07.15_v15_wallet_membership_checkout):                          db/migrations/015_wallet_membership_checkout.sql
   - V16 (2026.07.25_v16_database_driven_rbac_and_audit):                      db/migrations/016_database_driven_rbac_and_audit.sql
   - V17 (2026.11.19_v17_user_language_and_bilingual_content):                 db/migrations/017_user_language_and_bilingual_content.sql
   - V18 (2026.11.20_v18_departments_and_departmental_rbac):                   db/migrations/018_departments_and_departmental_rbac.sql
   - V19 (2026.11.21_v19_department_history_and_campaign_bilingual):           db/migrations/019_department_history_and_campaign_bilingual.sql
   - V20 (2026.11.22_v20_user_management_password_reset_rbac_delegation):      db/migrations/020_user_management_password_reset_rbac_delegation.sql

2. Integrity Verification
   Run inside the extracted application/DB directory:
     sha256sum -c db/MIGRATION_CHECKSUMS.sha256

3. Controlled Execution Commands (Staging / Production Maintenance Window)
   Always inspect state before applying:
     node migrate.js --status
     node migrate.js --dry-run

   Only after staging validation and a verified database backup:
     mysqldump --single-transaction --routines --triggers -u <user> -p <db> > pre_migrate_backup.sql
     node migrate.js --apply
     node migrate.js --status

4. Compatibility & Safety Notes
   - Never rewrite or modify previously applied V1-V15 SQL files.
   - Migrations 012 through 020 are strictly additive (ADD COLUMN IF NOT EXISTS, CREATE TABLE IF NOT EXISTS,
     ADD INDEX IF NOT EXISTS, INSERT IGNORE) and preserve all existing balances, legacy RWF ledgers, and prior records.
   - Migration 014 seeds ROLE_DEMO_ADMIN (perm_demo_sandbox), strips elevated roles from is_demo = 1 users,
     adds password rotation tracking (must_rotate_password, password_rotated_at), adds business directory
     verification evidence fields, and reclassifies verified public institutions (VERIFIED_PUBLIC_INSTITUTION).
   - Migration 015 adds currency-safe price_cdf pricing and WALLET-funded membership checkout ledger linkage.
   - Migration 016 introduces database-driven RBAC (roles/permissions extensions, user_permissions ALLOW/DENY
     overrides, and admin_audit_logs) with least-privilege default mappings.
   - Migrations 017-019 add persistent user preferred_language (fr/en/ln), bilingual FR/EN task & campaign
     content columns, 7 canonical departments, and department_assignment_history audit tracking.
   - Migration 020 adds account_type, last_login_at, created_by, password_reset_tokens (SHA-256 hashed),
     and granular account creation & scoped role-delegation permissions.
   - Demo sample tasks, demo accounts (is_demo = 1), and the isolated demo financial ledger (demo_*) never
     modify real wallets, company_funds, client_funding_accounts, or payout_batches.
   - Requires MariaDB 11.4+ (IF NOT EXISTS on ALTER TABLE is MariaDB dialect).
