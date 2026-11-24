# AURUM Platform — cPanel CloudLinux Node.js 20 Deployment & Controlled Migration Guide (Through Migration 020)

## 1. Release Packages & Contents

### A. Main Production Application Bundle (`aurum-cpanel-release-v<VERSION>.zip`)

Every file listed below is included inside `aurum-cpanel-release-v<VERSION>.zip` (zero `src/`, `server.ts`, tests, devDependencies, `.env`, `backups/`, `releases/`, SQLite `.db` files, or `node_modules/`):

| Path in ZIP | Purpose |
| --- | --- |
| `app.js` | CommonJS Phusion Passenger / CloudLinux HTTP entry point (`Node.js 20.20.2+`). Registers local `node_modules` and CloudLinux `nodevenv` paths, defaults `NODE_ENV=production`, and loads `dist-server/server.cjs`. |
| `migrate.js` | Dedicated controlled database migration CLI (`--status`, `--dry-run`, `--apply`). Executes schema verification and migrations independently from web server startup. |
| `dist/` | Prebuilt Vite + React 19 production frontend bundle (`dist/index.html`, `dist/assets/*.js`, `dist/assets/*.css`, images). |
| `dist-server/server.cjs` | Bundled Express API + controlled migration CLI server compiled for Node 20 CommonJS (`MySQL/MariaDB` in production; zero static `vite`, `tsx`, `node:sqlite`, or native `argon2` C++ dependencies). |
| `db/mysql_migration.sql` | Stage 1 — Baseline InnoDB core schema DDL (`2026.03.01_v1`). |
| `db/migrations/002_phase1_external_clients_funding.sql` | Stage 2 — Phase 1 additive migration (`2026.03.15_v2_phase1_external_clients`). |
| `db/migrations/003_phase2_client_tasks_approval.sql` | Stage 3 — Phase 2 additive migration (`2026.03.22_v3_phase2_client_tasks`) targeting MariaDB 11.4.13+ / InnoDB. |
| `db/migrations/004_phase3_referral_programme.sql` | Stage 4 — Phase 3 additive migration (`2026.04.01_v4_phase3_referral_programme`). |
| `db/migrations/005_phase3_referral_completion.sql` | Stage 5 — Phase 3 completion additive migration (`2026.04.10_v5_phase3_referral_completion`). |
| `db/migrations/006_phase3_google_oauth.sql` | Stage 6 — Google OAuth 2.0 / OpenID Connect additive migration (`2026.04.20_v6_google_oauth`). |
| `db/migrations/007_wallet_financial_control.sql` | Stage 7 — Wallet & Financial Control additive migration (`2026.05.01_v7_wallet_financial_control`). |
| `db/migrations/008_wallet_withdrawal_settlement_control.sql` | Stage 8 — Withdrawal Settlement & Separation-of-Duties additive migration (`2026.05.10_v8_wallet_withdrawal_settlement`). |
| `db/migrations/009_fraud_status_compatibility.sql` | Stage 9 — Fraud Flag Status ENUM Compatibility additive migration (`2026.05.20_v9_fraud_status_compatibility`). |
| `db/migrations/010_purchase_referral_commissions.sql` | Stage 10 — 10% Immediate Purchase-Based Referral Commissions & `REVERSAL_PENDING` Ledger (`2026.06.01_v10_purchase_referral_commissions`). |
| `db/migrations/011_company_funding_workflow.sql` | Stage 11 — Company Funding Allocation & Authorization Workflow (`2026.06.15_v11_company_funding_workflow`). |
| `db/migrations/012_drc_localization_demo_marketplace.sql` | Stage 12 — DRC Kinshasa Localization & Isolated Demo Marketplace (`2026.06.20_v12_drc_localization_demo_marketplace`). |
| `db/migrations/013_drc_launch_demo_directory_ledger.sql` | Stage 13 — DRC Launch Demo Marketplace, Kinshasa Directory & Isolated Demo Ledger (`2026.06.25_v13_launch_demo_directory_ledger`). |
| `db/migrations/014_v122_security_rbac_directory_reconciliation.sql` | Stage 14 — Security Hardening, `ROLE_DEMO_ADMIN`, Password Rotation & Directory Evidence (`2026.07.05_v14_security_rbac_directory_reconciliation`). |
| `db/migrations/015_wallet_membership_checkout.sql` | Stage 15 — Currency-Safe `price_cdf` & Wallet-Funded Membership Checkout (`2026.07.15_v15_wallet_membership_checkout`). |
| `db/migrations/016_database_driven_rbac_and_audit.sql` | Stage 16 — Database-Driven RBAC, `user_permissions` Overrides & `admin_audit_logs` (`2026.07.25_v16_database_driven_rbac_and_audit`). |
| `db/migrations/017_user_language_and_bilingual_content.sql` | Stage 17 — Persistent `preferred_language` (`fr`/`en`/`ln`) & Bilingual Task/Plan/Notification Columns (`2026.11.19_v17_user_language_and_bilingual_content`). |
| `db/migrations/018_departments_and_departmental_rbac.sql` | Stage 18 — Organizational Departments (`departments`) & Departmental RBAC (`2026.11.20_v18_departments_and_departmental_rbac`). |
| `db/migrations/019_department_history_and_campaign_bilingual.sql` | Stage 19 — `department_assignment_history` Audit Trail & Bilingual Referral Campaigns (`2026.11.21_v19_department_history_and_campaign_bilingual`). |
| `db/migrations/020_user_management_password_reset_rbac_delegation.sql` | Stage 20 — User Lifecycle (`account_type`, `last_login_at`), `password_reset_tokens` & Granular RBAC Delegation (`2026.11.22_v20_user_management_password_reset_rbac_delegation`). |
| `db/MIGRATION_CHECKSUMS.sha256` | Authoritative SHA-256 checksum manifest for `001`–`020`. |
| `db/MIGRATION_README.txt` | Controlled migration guide & SQL checksum verification notes. |
| `db/verify_migrations_006_009_phpmyadmin.sql` | Read-only SQL verification helper for phpMyAdmin / MariaDB CLI. |
| `package.json` | CommonJS (`"type": "commonjs"`), Node `>=20.19.0`, production `start` (`NODE_ENV=production node app.js`), controlled migration scripts (`migrate:status`, `migrate:dry-run`, `migrate:up`), and production-only runtime `dependencies`. |
| `package-lock.json` | Synchronized npm lockfile (`lockfileVersion: 3`) matching `package.json` (`npm ci --omit=dev` compatible with Node.js `20.20.2`). |
| `release-metadata.json`, `RELEASE_MANIFEST.md`, `CHANGELOG.md` | Authoritative semantic version metadata, release manifest, and changelog. |
| `.env.example` | Reference template for required environment variables including `AUTO_MIGRATE_ON_STARTUP="false"` and `AURUM_ENV="production"` (never overwrite an existing production `.env`). |
| `DEPLOYMENT_CPANEL.md` | This deployment, controlled migration, verification, partial-DDL recovery, and rollback guide. |

### B. Standalone SQL Migration Package (`aurum-db-migrations-v<VERSION>.zip`)

A separate SQL-only archive is also packaged for DBA review and phpMyAdmin / staging execution containing:
- `db/mysql_migration.sql`
- `db/migrations/002_*.sql` through `020_*.sql`
- `db/verify_migrations_006_009_phpmyadmin.sql`
- `db/MIGRATION_CHECKSUMS.sha256` (authoritative SHA-256 manifest for `001`–`020`)
- `db/MIGRATION_README.txt`
- `RELEASE_MANIFEST.md` & `release-metadata.json`

Production runtime dependencies installed by `npm ci --omit=dev` (pure JS / WASM, zero C++ compilation):
- `cookie-parser` (`^1.4.7`)
- `dotenv` (`^17.2.3`)
- `express` (`^4.21.2`)
- `hash-wasm` (`^4.13.0`)
- `mysql2` (`^3.24.6`)

---

## 2. cPanel Setup Node.js App Startup Configuration

Configure the application in cPanel **Setup Node.js App** (CloudLinux Phusion Passenger) with these exact settings:

- **Node.js version:** `20.20.2`
- **Application mode:** `Production`
- **Application root:** `<your_app_root>` (for example, `aurum` resolving to `/home/<cpanel_user>/aurum`)
- **Application URL:** Your domain / subdomain (for example, `https://yourdomain.com`)
- **Application startup file:** `app.js`
- **Environment variables:** Provided via `.env` in `<your_app_root>/.env` (and/or cPanel environment variables)

How Passenger boots AURUM safely:
1. CloudLinux Phusion Passenger loads `app.js` using CommonJS (`"type": "commonjs"` in `package.json`).
2. `app.js` ensures `NODE_ENV=production` (if unset), prepends existing `<app_root>/node_modules` and CloudLinux `/home/<cpanel_user>/nodevenv/<app_root>/20/lib/node_modules` directories to `NODE_PATH` (`Module._initPaths()`), and executes `require('./dist-server/server.cjs')`.
3. `dist-server/server.cjs` loads `.env`, enforces fail-closed MySQL/MariaDB startup (`DATABASE_DRIVER=mysql` never falls back to SQLite in production), and executes **read-only schema verification (`verifyMigrationState()`)** by default (`AUTO_MIGRATE_ON_STARTUP` defaults to `false`).
4. **Unexpected migrations NEVER run automatically on production HTTP startup.** If migrations `006–009` are pending or a checksum mismatch exists, production startup refuses to boot and logs the exact pending versions until an operator runs `node migrate.js --apply` (unless `AUTO_MIGRATE_ON_STARTUP=true` is explicitly opted in).
5. Production security middleware in `dist-server/server.cjs` blocks HTTP access (`404 Not Found`) to `/.env`, `/app.js`, `/migrate.js`, `/package.json`, `/package-lock.json`, `/DEPLOYMENT_CPANEL.md`, `/db/*`, `/dist-server/*`, `/node_modules/*`, and `*.zip` / `*.sql`.

---

## 3. Required Environment Variable Names (Do Not Delete or Overwrite `.env` on Upgrade)

For a brand-new installation, copy `.env.example` to `.env` inside `<your_app_root>` and populate your environment-specific values. **For an existing AURUM installation, preserve your existing `.env` untouched.**

Required variable names:
- Runtime & URL: `NODE_ENV`, `PORT`, `APP_URL`, `AUTO_MIGRATE_ON_STARTUP` (`"false"` recommended in production)
- Database (MariaDB / MySQL): `DATABASE_DRIVER`, `MYSQL_HOST`, `MYSQL_PORT`, `MYSQL_DATABASE`, `MYSQL_USER`, `MYSQL_PASSWORD`, `MYSQL_POOL_SIZE`, `MYSQL_CONNECT_TIMEOUT_MS`
- Payment Gateway (PesaPal v3): `PESAPAL_ENV`, `PESAPAL_CONSUMER_KEY`, `PESAPAL_CONSUMER_SECRET`, `PESAPAL_IPN_ID`, `PESAPAL_CALLBACK_URL`, `DEFAULT_CURRENCY`
- Google OAuth 2.0 / OpenID Connect (Optional until enabled): `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `GOOGLE_REDIRECT_URI`
- Optional First-Run Empty Database Bootstrap Only: `ADMIN_INITIAL_EMAIL`, `ADMIN_INITIAL_PASSWORD`

---

## 4. Safe Controlled Upgrade Procedure (`V5` -> `006`–`009`)

> **CRITICAL SAFETY RULES**
> - **DO NOT** click **Destroy** or delete your existing cPanel Node.js application.
> - **DO NOT** delete your existing `.env` file or overwrite PesaPal configuration.
> - **DO NOT** drop tables, truncate tables, or reset the database.
> - **DO NOT** run unverified DDL directly against live `newsycpt_paid` without validating `006–009` on an isolated MariaDB 11.4.13 staging clone first.

### Step 1: Mandatory Backups First

1. **Back up the MariaDB database (with schema, triggers, routines, and consistent snapshot)** via SSH or phpMyAdmin Export:
   ```bash
   mysqldump --single-transaction --routines --triggers -u <db_user> -p <db_name> > ~/aurum_pre_release_$(date +%F_%H%M).sql
   ls -lh ~/aurum_pre_release_*.sql
   ```
   Verify the dump file is non-empty and ends cleanly before continuing.
2. **Back up the current application directory and `.env`** outside `<app_root>`:
   ```bash
   cp -a ~/aurum/.env ~/aurum_env_backup_$(date +%F_%H%M)
   tar -czf ~/aurum_app_backup_$(date +%F_%H%M).tar.gz -C ~ aurum
   ```

### Step 2: Stop the Application (Without Destroying It)

- Open cPanel **Setup Node.js App** and click **Stop** on the existing AURUM application.

### Step 3: Deploy Updated Release Files While Preserving `.env`

```bash
mkdir -p ~/aurum_release_stage
unzip -q ~/aurum-cpanel-release.zip -d ~/aurum_release_stage

rm -rf ~/aurum/dist ~/aurum/dist-server
cp -a ~/aurum_release_stage/dist ~/aurum/dist
cp -a ~/aurum_release_stage/dist-server ~/aurum/dist-server

mkdir -p ~/aurum/db
cp -a ~/aurum_release_stage/db/. ~/aurum/db/
cp -a ~/aurum_release_stage/app.js ~/aurum/app.js
cp -a ~/aurum_release_stage/migrate.js ~/aurum/migrate.js
cp -a ~/aurum_release_stage/package.json ~/aurum/package.json
cp -a ~/aurum_release_stage/package-lock.json ~/aurum/package-lock.json
cp -a ~/aurum_release_stage/.env.example ~/aurum/.env.example
cp -a ~/aurum_release_stage/DEPLOYMENT_CPANEL.md ~/aurum/DEPLOYMENT_CPANEL.md

rm -rf ~/aurum_release_stage
ls -la ~/aurum/.env
```

### Step 4: Install Production Dependencies on Node.js 20.20.2

```bash
source /home/<cpanel_user>/nodevenv/<app_root>/20/bin/activate
cd /home/<cpanel_user>/<app_root>
npm ci --omit=dev
node -v
node -e "console.log(require.resolve('express'), require.resolve('mysql2/promise'), require.resolve('hash-wasm'), require.resolve('cookie-parser'), require.resolve('dotenv'))"
```

### Step 5: Inspect & Execute Controlled Schema Migrations (`node migrate.js`)

AURUM separates schema migrations from HTTP boot using `migrate.js`:

1. **Inspect current `schema_migrations` state and SHA-256 checksums (read-only):**
   ```bash
   node migrate.js --status
   ```
   - Inspects `schema_migrations` (`V1–V5` vs `006–009`) without executing DDL.
   - Compares every recorded `checksum` in `schema_migrations` against the current `.sql` file's SHA-256 digest.
   - If **any** previously applied migration (`V1–V5`) has a checksum mismatch (exit code `2`), deployment **halts immediately** — investigate why `schema_migrations.checksum` differs on the live database before proceeding.

2. **Run dry-run preflight (read-only):**
   ```bash
   node migrate.js --dry-run
   ```
   - Validates all checksums and reports exact pending versions and SQL statement counts without altering the database.

3. **Apply pending migrations (`006–009`) inside your maintenance window:**
   ```bash
   node migrate.js --apply
   ```
   - Applies only unapplied migrations in strict order: `006` -> `007` -> `008` -> `009`.
   - Wraps each file with `SET FOREIGN_KEY_CHECKS = 0` and guarantees `SET FOREIGN_KEY_CHECKS = 1` in a `finally` block.
   - Inserts the version + SHA-256 checksum into `schema_migrations` **ONLY after every statement in that migration file succeeds**.
   - On any SQL error, halts immediately with a structured JSON `MigrationExecutionError` report and **never** records the failed version in `schema_migrations`.

*(Alternative for cPanel environments without SSH)*: Apply `006`, `007`, `008`, `009` in strict sequence via phpMyAdmin on a verified staging clone first, record the exact SHA-256 checksums from `db/MIGRATION_CHECKSUMS.sha256` only after all statements in each file complete cleanly, and run `db/verify_migrations_006_009_phpmyadmin.sql`.

| Order | Version in `schema_migrations` | SQL File | Scope |
| --- | --- | --- | --- |
| 1 | `2026.03.01_v1` | `db/mysql_migration.sql` | Baseline InnoDB core schema |
| 2 | `2026.03.15_v2_phase1_external_clients` | `db/migrations/002_phase1_external_clients_funding.sql` | Phase 1 client accounts & prepaid funding |
| 3 | `2026.03.22_v3_phase2_client_tasks` | `db/migrations/003_phase2_client_tasks_approval.sql` | Phase 2 client tasks & admin governance |
| 4 | `2026.04.01_v4_phase3_referral_programme` | `db/migrations/004_phase3_referral_programme.sql` | Phase 3 referral attribution & marketing budgets |
| 5 | `2026.04.10_v5_phase3_referral_completion` | `db/migrations/005_phase3_referral_completion.sql` | Referral completion & payout reference constraints |
| 6 | `2026.04.20_v6_google_oauth` | `db/migrations/006_phase3_google_oauth.sql` | Google OAuth (`google_sub`, `auth_provider`, `uq_users_google_sub`) |
| 7 | `2026.05.01_v7_wallet_financial_control` | `db/migrations/007_wallet_financial_control.sql` | Wallet freeze/promotional buckets, `wallet_transactions` widening, governance tables & permissions |
| 8 | `2026.05.10_v8_wallet_withdrawal_settlement` | `db/migrations/008_wallet_withdrawal_settlement_control.sql` | Withdrawal settlement proof, actor segregation, immutable `wallet_withdrawal_events` (`ON DELETE RESTRICT`), `perm_wallet_settle_verify` |
| 9 | `2026.05.20_v9_fraud_status_compatibility` | `db/migrations/009_fraud_status_compatibility.sql` | Extends `fraud_flags.status` ENUM with `'CLEARED'` & `'CONFIRMED_ABUSE'` |
| 10 | `2026.06.01_v10_purchase_referral_commissions` | `db/migrations/010_purchase_referral_commissions.sql` | 10% immediate purchase referral commissions & `REVERSAL_PENDING` resolution workflow |
| 11 | `2026.06.15_v11_company_funding_workflow` | `db/migrations/011_company_funding_workflow.sql` | Company Funding & Reserve Management lifecycle, RWF accounting buckets, `company_fund_transactions`, and `company_fund_events` |
| 12 | `2026.06.20_v12_drc_localization_demo_marketplace` | `db/migrations/012_drc_localization_demo_marketplace.sql` | DRC Kinshasa marketplace metadata (`location_city`, `work_mode`, `difficulty`, `is_demo`, `is_demo_enabled`), isolated demo tracking, and `DEMO_MARKETPLACE_ENABLED` system setting |
| 13 | `2026.06.25_v13_launch_demo_directory_ledger` | `db/migrations/013_drc_launch_demo_directory_ledger.sql` | DRC Launch population, Kinshasa business directory, and strictly isolated `demo_*` ledger tables |
| 14 | `2026.07.05_v14_security_rbac_directory_reconciliation` | `db/migrations/014_v122_security_rbac_directory_reconciliation.sql` | `ROLE_DEMO_ADMIN`, forced password rotation tracking, directory evidence governance, and `schema_migrations` width upgrade |
| 15 | `2026.07.15_v15_wallet_membership_checkout` | `db/migrations/015_wallet_membership_checkout.sql` | Explicit `price_cdf` package pricing, `WALLET` membership checkout method, and idempotency keys |
| 16 | `2026.07.25_v16_database_driven_rbac_and_audit` | `db/migrations/016_database_driven_rbac_and_audit.sql` | Database-driven RBAC roles/permissions, `user_permissions` ALLOW/DENY overrides, and `admin_audit_logs` |
| 17 | `2026.11.19_v17_user_language_and_bilingual_content` | `db/migrations/017_user_language_and_bilingual_content.sql` | User `preferred_language` (`fr`/`en`/`ln`) and bilingual FR/EN columns on tasks, categories, plans, and notifications |
| 18 | `2026.11.20_v18_departments_and_departmental_rbac` | `db/migrations/018_departments_and_departmental_rbac.sql` | 7 canonical organizational departments, `department_id`/`supervisor_user_id`, and departmental RBAC permissions |
| 19 | `2026.11.21_v19_department_history_and_campaign_bilingual` | `db/migrations/019_department_history_and_campaign_bilingual.sql` | `department_assignment_history` audit trail and bilingual referral campaigns |
| 20 | `2026.11.22_v20_user_management_password_reset_rbac_delegation` | `db/migrations/020_user_management_password_reset_rbac_delegation.sql` | `account_type`, `last_login_at`, `created_by`, `password_reset_tokens`, and granular RBAC delegation permissions |

### Step 6: Start the Application & Verify

Click **Start** (or **Restart**) in cPanel **Setup Node.js App** and inspect the startup log for:
```text
[AURUM] Starting Platform Server (Environment: PRODUCTION)...
[AURUM] Configured Database Driver: MYSQL
[AURUM-MYSQL] Connected successfully to MySQL/MariaDB on ...
[AURUM] Verifying MySQL/MariaDB Schema State (Read-Only Production Guard)...
[AURUM] Schema Verification Passed: 20/20 migrations verified (Version: 2026.11.22_v20_user_management_password_reset_rbac_delegation)
```

---

## 5. Verification Checklist After Upgrade

1. Run `db/verify_migrations_006_009_phpmyadmin.sql` inside phpMyAdmin SQL tab (read-only) and confirm the final readiness gate row reports:
   - `applied_versions_count_expected_9 = 9`
   - `new_wallet_tables_count_expected_5 = 5`
   - `users_oauth_cols_expected_2 = 2`
   - `fraud_enum_compat_expected_1 = 1`
   - `immutable_withdrawal_event_fks_expected_2 = 2`
2. Verify HTTP endpoints and static blocklist:
   ```bash
   curl -i https://yourdomain.com/api/health
   curl -I https://yourdomain.com/
   curl -I https://yourdomain.com/.env
   curl -I https://yourdomain.com/app.js
   curl -I https://yourdomain.com/migrate.js
   curl -I https://yourdomain.com/package.json
   curl -I https://yourdomain.com/db/mysql_migration.sql
   ```
   Expected: `/api/health` -> `200 OK` (`"databaseEngine":"mysql"`), `/` -> `200 OK`, all internal files -> `404 Not Found`.

---

## 6. Partial-Application Failure Recovery & Rollback Procedures

### A. Partial DDL Failure Recovery (CRITICAL MariaDB Behavior)

In MariaDB / MySQL, DDL statements (`CREATE TABLE`, `ALTER TABLE`, `CREATE INDEX`) trigger **implicit commits** and **cannot be rolled back** with `ROLLBACK`.

If `node migrate.js --apply` fails mid-migration (e.g., statement 3 of `008_wallet_withdrawal_settlement_control.sql`):
1. **Examine the JSON `MigrationExecutionError` stderr output**, which identifies:
   - `failedVersion`, `migrationFile`, `statementIndex` / `totalStatements`, `statementPreview`
   - `committedPriorStatementsCount` (statements `1..N-1` that implicitly committed)
   - `recordedInSchemaMigrations: false` (guaranteed NOT recorded)
   - `sqlError`, `sqlCode`, `sqlErrno`
2. **Keep the application stopped (`app.js` will refuse to boot until resolved).**
3. **Never manually insert a row into `schema_migrations` to bypass a partial failure.**
4. **Choose the clean recovery path:**
   - **Recommended for production safety:** Restore the Step 1 pre-upgrade `mysqldump` snapshot cleanly onto the database, resolve the root SQL/privilege/collation blocker identified in `MigrationExecutionError`, verify on staging, and re-run `node migrate.js --apply`.
   - **Alternative (idempotent continuation only if safe):** Because migrations `006`–`009` use `ADD COLUMN IF NOT EXISTS`, `ADD INDEX IF NOT EXISTS`, `CREATE TABLE IF NOT EXISTS`, and `INSERT IGNORE`, once the blocking condition is resolved (and verified via `SHOW COLUMNS` / `SHOW TABLES` / `INFORMATION_SCHEMA`), re-running `node migrate.js --apply` re-executes the failed file idempotently from statement 1 and records `schema_migrations` only after all statements succeed.

### B. Legacy `V1–V5` Checksum Drift Notice

If `node migrate.js --status` reports a checksum mismatch on an earlier baseline version (such as `2026.03.01_v1`) on an existing installation:
- **Do not ignore it.** Compare `SELECT version, name, applied_at, checksum FROM schema_migrations;` against `db/MIGRATION_CHECKSUMS.sha256` and inspect `INFORMATION_SCHEMA` to confirm the live schema matches the baseline before updating any checksum or applying `006–009`.

### C. Non-Destructive Application Rollback

1. **Stop** the Node.js application in cPanel **Setup Node.js App** (never run `DROP TABLE` or `ALTER TABLE ... DROP COLUMN`).
2. Restore previous app files while keeping `.env`:
   ```bash
   rm -rf ~/aurum/dist ~/aurum/dist-server
   tar -xzf ~/aurum_app_backup_<timestamp>.tar.gz -C ~
   cp -a ~/aurum_env_backup_<timestamp> ~/aurum/.env
   source /home/<cpanel_user>/nodevenv/<app_root>/20/bin/activate
   cd /home/<cpanel_user>/<app_root>
   npm ci --omit=dev
   ```
3. Only restore the pre-upgrade database dump (`mysql -u <db_user> -p <db_name> < ~/aurum_pre_release_<timestamp>.sql`) if reverting schema/data to pre-upgrade state is explicitly required.

---

## 7. Known Operational & Collation Prerequisites for `newsycpt_paid`

1. **InnoDB & `utf8mb4_unicode_ci` Foreign Key Alignment:** Migrations `007`, `008`, `010`, and `011` create new `InnoDB` tables with `utf8mb4_unicode_ci` referencing `users(id)`, `wallets(id)`, `tasks(id)`, and `company_funds(id)`. Confirm on staging that referenced PK columns are `VARCHAR(64)` `InnoDB` `utf8mb4_unicode_ci` before applying (otherwise MariaDB throws `errno 150 / 3780` incompatible FK column error).
2. **MariaDB 11.4.13 Dialect Requirement:** `ADD COLUMN IF NOT EXISTS` and `ADD INDEX IF NOT EXISTS` require MariaDB (`11.4.13-cll-lve` verified target), not Oracle MySQL 8.0. Migration `012` uses `ADD COLUMN IF NOT EXISTS` and `ADD INDEX IF NOT EXISTS` strictly matching MariaDB 11.4.
3. **Dual-Control Withdrawal & 3-Way Company Funding Separation of Duties:** `008` enables dual-control withdrawals (`2+` admins), and `011` enforces 3-way separation of duties (`creator/submitter !== verifier`, `approver !== creator/submitter/verifier`). Ensure at least **three** distinct active `ROLE_FINANCE_ADMIN` / `ROLE_SUPER_ADMIN` user accounts exist in production.
4. **DRC Payment Rail & Currency Honesty:** `Pesapal CDF`, `Vodacom M-Pesa DRC`, `Orange Money DRC`, and `Airtel Money DRC` remain flagged `PENDING_GATEWAY_APPROVAL` until direct merchant credentials are approved. Legacy `RWF` records are preserved separately without automatic currency conversion; DRC launch sample tasks operate in `CDF` (`FC`) under strict `is_demo = 1` isolation.
