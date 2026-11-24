# AURUM Platform

Structured Digital Work & Audited Settlements — Kinshasa, Democratic Republic of the Congo (USD Operational Currency; Historical CDF / RWF Records Preserved Read-Only).

Editable React/Vite frontend and Express/TypeScript backend for AURUM. This archive is a cleaned development source package, not a production deployment artifact.

## Market & Localization (Kinshasa Launch)
- **Primary Market:** Democratic Republic of the Congo (`CD`, Launch City: `Kinshasa`, `+243`, `Africa/Kinshasa`).
- **Operational Currency Policy:** **USD (`$`, integer cents)** is the sole operational currency for memberships, task budgets, rewards, commissions, wallet balances, deposits, withdrawals, treasury, and financial reports. Historical `CDF` (`FC`) and `RWF` records remain preserved read-only for audit without silent conversion or rewriting.
- **Languages:** Trilingual runtime UI in **French (`fr`, default)**, **Lingala (`ln`)**, and **English (`en`)**.
- **Demo Experience Removed:** Demo marketplace, demo seeding, and `ROLE_DEMO_ADMIN` are permanently disabled (`DEMO_MARKETPLACE_ENABLED = 'false'`, `ENABLE_DEMO_SWITCHER = 'false'`).
- **Payment Rail Honesty:** `Pesapal v3 USD` distinguishes sandbox (`SANDBOX`) from live mode (`PRODUCTION`); live USD production settlement remains unverified until a genuine live transaction completes. DRC Mobile Money USD channels (`Vodacom M-Pesa DRC`, `Orange Money DRC`, `Airtel Money DRC`) remain `PENDING_GATEWAY_APPROVAL`, while authorized manual USD treasury payouts operate via dual-control approval queues.

## Requirements
- Node.js 20.20.x (or compatible Node 20 release)
- npm
- MariaDB 11.4 for isolated integration testing; do not point development at production

## Setup
1. Copy `.env.example` to `.env` only for a local environment.
2. Use disposable local/test credentials and a separate test database. Never copy production secrets.
3. Install dependencies: `npm install`
4. Start development server: `npm run dev`
5. Run the isolated automated test suite: `npm test`
6. Build production frontend & server bundle: `npm run build`
7. Start production server (requires `MYSQL_*` / `DATABASE_DRIVER=mysql` in `.env`): `npm start`

The backend supports SQLite for local isolated development/testing and MariaDB 11.4 / MySQL 8 in production. Review `server.ts`, `src/server/dbMysql.ts`, and `db/migrations/` (001 through `021_usd_only_and_remove_demo.sql`) before deploying. Do not run migrations against production during development.

## Safety
- `.env`, database files, backups, admin bootstrap credentials, and deployment archives are intentionally excluded.
- Do not commit secrets, live database exports, payment credentials, or personal data.

