# AURUM Platform — Release Manifest (v1.3.1)

- **Release Version:** `v1.3.1`
- **Previous Version:** `v1.3.0`
- **Release Date:** `2026-11-19`
- **Latest Schema Migration:** `2026.11.22_v20_user_management_password_reset_rbac_delegation`
- **Build Status:** PASSED (`vite build` + `esbuild --platform=node --target=node20 --format=cjs`)
- **Lint Status:** PASSED (`tsc --noEmit`)
- **Test Results:** PARTIAL (215/216 passed, 0 failed, 1 NOT EXECUTED)

## Summary of Changes
AURUM RC 1.3.1: Dedicated User Management module, RBAC security hardening, admin-initiated password reset, Remember Me sessions, and redesigned AuthModal.

## Core Runtime & Modified Source Areas
- Authoritative versioning & metadata: `package.json`, `package-lock.json`, `src/version.ts`, `release-metadata.json`, `CHANGELOG.md`
- DRC Market Config & Trilingual i18n (FR / EN / LN): `src/config/market.ts`, `src/i18n/LanguageContext.tsx`, `src/i18n/translations.ts`, `src/i18n/locales/*.ts`, `src/server/i18n.ts`
- Server, RBAC, Departments & User Lifecycle: `server.ts`, `src/server/routes.ts`, `src/server/rbacService.ts`, `src/server/rbacCatalog.ts`, `src/server/demoMarketplaceService.ts`, `src/server/demoPopulationService.ts`, `src/server/businessDirectoryService.ts`, `src/server/seedDemoCli.ts`, `src/server/companyFundingService.ts`, `src/server/walletService.ts`, `src/server/db.ts`, `src/server/dbMysql.ts`, `src/server/seed.ts`, `src/server/tests.ts`, `src/server/rbacTests.ts`, `src/server/bilingualTests.ts`
- Frontend, Dynamic Sidebar & RBAC Governance: `src/App.tsx`, `src/api.ts`, `src/types.ts`, `src/hooks/usePermissions.ts`, `src/components/rbac/PermissionGate.tsx`, `src/components/AdminSidebarConfig.ts`, `src/components/AdminRolesPermissionsTab.tsx`, `src/components/AdminDashboard.tsx`, `src/components/AuthModal.tsx`, `src/components/Navbar.tsx`, `src/components/PublicLanding.tsx`, `src/components/BusinessDirectorySection.tsx`, `src/components/MemberDashboard.tsx`, `src/components/ClientDashboard.tsx`, `src/components/AdminDemoTasksTab.tsx`, `src/components/AdminDirectoryTab.tsx`, `src/components/AdminWalletsTab.tsx`
- Database Migrations & Docs: `db/migrations/011_*.sql` through `db/migrations/020_*.sql`, `db/MIGRATION_CHECKSUMS.sha256`, `db/MIGRATION_README.txt`, `DEPLOYMENT_CPANEL.md`, `DEMO_STAGING_CREDENTIALS.md`

## Release Packages & Checksums
| Package Filename | Size | SHA-256 Checksum |
| --- | --- | --- |
| `aurum-cpanel-release-v1.3.1.zip` | Computed upon archive packaging | See `releases/v1.3.1/CHECKSUMS.sha256` |
| `aurum-development-complete-v1.3.1.zip` | Computed upon archive packaging | See `releases/v1.3.1/CHECKSUMS.sha256` |
| `aurum-db-migrations-v1.3.1.zip` | Computed upon archive packaging | See `releases/v1.3.1/CHECKSUMS.sha256` |

## Database Migration Checksums (V1–V20)
| SQL File | SHA-256 Checksum |
| --- | --- |
| `db/mysql_migration.sql` | `2ccfb5532c5cc9b202f17d2058282fa3ae117b62f12362c9e512b639667a3bd2` |
| `db/migrations/002_phase1_external_clients_funding.sql` | `72e3f15d0b372c5fc714569ea3c02df8f0a2189c602a692371f0e5569e2ba21d` |
| `db/migrations/003_phase2_client_tasks_approval.sql` | `ce1a1e3301a2e85823abd294e88ad080ee3ccf40bbed03f3ca8ee5c549d64fa6` |
| `db/migrations/004_phase3_referral_programme.sql` | `3aff1940c3cf3b984bbe2589a6d7800fdc622d3f6b514cea647f24cd55442c89` |
| `db/migrations/005_phase3_referral_completion.sql` | `642e159033724db502da93dbaf30ee96564235c27951802dafa5a470b10905c8` |
| `db/migrations/006_phase3_google_oauth.sql` | `10125d21dbd8a1e79d5e796ceedf909bea12225297488df4b54bb2bac7df4323` |
| `db/migrations/007_wallet_financial_control.sql` | `1c4cd71f865773a4089056ac89c2d70928255ed6e651846e57904315c1ab019b` |
| `db/migrations/008_wallet_withdrawal_settlement_control.sql` | `01bd04cbb800bcce82a14f31347051954a2e535396c0fac647e97fe46e64642b` |
| `db/migrations/009_fraud_status_compatibility.sql` | `3d369e19b60f4b651a78002385ca51e6c1b2e5b8fef232bf7496fa3de299af0f` |
| `db/migrations/010_purchase_referral_commissions.sql` | `437dc08ba8c2e9dc8a367f96926b058f41ad35e829c92ada15799f80e89b478e` |
| `db/migrations/011_company_funding_workflow.sql` | `13e3f243518db7a6e34f1ab1d3c824ff85269939e33e74bafcc562504ffe7838` |
| `db/migrations/012_drc_localization_demo_marketplace.sql` | `641d1bed9a4b75e18cfc630175093a74c99c1f54e791b8b7dbbdbf27bd823353` |
| `db/migrations/013_drc_launch_demo_directory_ledger.sql` | `21c38ed7a2440eed909bf0f2506af12388b31e714354f8803dfd4b1bf1f70d5f` |
| `db/migrations/014_v122_security_rbac_directory_reconciliation.sql` | `c5f63bd4c0f74b3c21f2f8ae6fedd50ee8794a846815edd05e19cb528be42e41` |
| `db/migrations/015_wallet_membership_checkout.sql` | `ff5c1c6b5c7af24f290a9bcb0934e2c7097aa468acaf4bbf5f8e8fc31d976227` |
| `db/migrations/016_database_driven_rbac_and_audit.sql` | `d140d27ca65ff796e1c07ab2f5e6ea6b655a366f3c3c21cdc8fdf26b79437036` |
| `db/migrations/017_user_language_and_bilingual_content.sql` | `cad914ba3f510f5e7c98f1b58f7db23091df0e707f98faf08b5055b89d46d2d6` |
| `db/migrations/018_departments_and_departmental_rbac.sql` | `c85106c5923c9be7e9ae8d35e4e27751dfa1e7e1eb8e45ed2476c65505258b5a` |
| `db/migrations/019_department_history_and_campaign_bilingual.sql` | `4255e360618a34700707b4ca678ceb9733d7bf16dce251020e3e330db108016d` |
| `db/migrations/020_user_management_password_reset_rbac_delegation.sql` | `47dc287e20db0f964c888ab79352e671a07b9dee3e28e89b14983b6021c6ea9b` |

## Deployment Instructions (Staging / Authorized Production Window)
1. Back up the MariaDB database (`mysqldump --single-transaction --routines --triggers`) and preserve existing `.env`.
2. Stop the Node.js application in cPanel **Setup Node.js App** without deleting it.
3. Extract `aurum-cpanel-release-v1.3.1.zip` and copy `dist/`, `dist-server/`, `db/`, `app.js`, `migrate.js`, `package.json`, `package-lock.json`, `DEPLOYMENT_CPANEL.md`, `release-metadata.json`, `RELEASE_MANIFEST.md`, and `CHANGELOG.md`.
4. Activate Node.js 20 virtualenv and run `npm ci --omit=dev`.
5. Run `node migrate.js --status` and `node migrate.js --dry-run` (read-only), then `node migrate.js --apply` during the maintenance window.
6. Start the Node.js application and verify `/api/health` returns `"version":"1.3.1"`.

## Rollback Instructions
1. Stop the Node.js application in cPanel.
2. Restore the previous release archive from `releases/v1.3.0/` (or pre-release backup tarball) while keeping `.env` intact.
3. Run `npm ci --omit=dev` and restore the pre-upgrade database backup only if reverting schema/data changes is explicitly required.
4. Restart the application in cPanel.

## Known Limitations & Operational Prerequisites
- Live MariaDB 11.4 migration V1–V20 execution requires `AURUM_MARIADB_TEST_HOST` in the test runner; DDL constructs, plan order, and SHA-256 checksums across all 20 files are verified by `TEST-164` and `TEST-165`. Production deployment still requires an authorized maintenance window and verified pre-migration backup.
- Destructive demo resets fail closed unless all 8 environment, allowlist, token, configured production-server identity, and independently provisioned `AURUM_DB_ENVIRONMENT_MARKER=STAGING` checks pass.
- Company Funding 3-way separation of duties requires at least **3 distinct active** `ROLE_FINANCE_ADMIN` / `ROLE_SUPER_ADMIN` accounts in production.
