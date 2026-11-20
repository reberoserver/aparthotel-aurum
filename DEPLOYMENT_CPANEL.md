# AURUM Platform — cPanel Node.js 20 Deployment Guide

## Package Contents
- `app.js` — Phusion Passenger CommonJS entry point (Node.js 20.20.2+ compatible)
- `dist/` — Prebuilt Vite + React 19 production frontend (HTML, CSS, JS, bundled images)
- `dist-server/server.cjs` — Bundled Express API server compiled for Node 20 CommonJS (MySQL-only in production; zero `vite` or `node:sqlite` runtime dependency)
- `db/mysql_migration.sql` — MySQL 8.0+ / InnoDB schema DDL
- `package.json` & `package-lock.json` — Minimal production-only runtime dependencies (`argon2`, `cookie-parser`, `dotenv`, `express`, `mysql2`)
- `.env.example` — Template for required production environment variables

## 1. MySQL 8 Database Setup
1. In cPanel **MySQL Databases**, create a MySQL 8 database (e.g. `cpaneluser_aurum`) and database user with `ALL PRIVILEGES`.
2. Optional pre-import: You may import `db/mysql_migration.sql` via phpMyAdmin, OR allow `server.cjs` to run the versioned schema migration automatically on first startup (`schema_migrations`).

## 2. Node.js App Setup (Setup Node.js App / Passenger)
1. Upload and extract `aurum-cpanel-release.zip` into your application root directory (e.g. `/home/<cpanel_user>/aurum`).
2. In cPanel **Setup Node.js App**:
   - **Node.js version:** `20.20.2` (any Node 20.x+)
   - **Application mode:** `Production`
   - **Application root:** `aurum`
   - **Application URL:** your domain (e.g. `https://aurum.yourdomain.com`)
   - **Application startup file:** `app.js`
3. Create `.env` in your application root by copying `.env.example` and filling in real values:
   - `NODE_ENV=production`
   - `APP_URL=https://aurum.yourdomain.com`
   - `DATABASE_DRIVER=mysql`
   - `MYSQL_HOST=127.0.0.1` (or your cPanel MySQL host)
   - `MYSQL_PORT=3306`
   - `MYSQL_DATABASE=<your_mysql_db>`
   - `MYSQL_USER=<your_mysql_user>`
   - `MYSQL_PASSWORD=<your_mysql_password>`
   - `PESAPAL_ENV=SANDBOX` or `PRODUCTION`
   - `PESAPAL_CONSUMER_KEY=<pesapal_consumer_key>`
   - `PESAPAL_CONSUMER_SECRET=<pesapal_consumer_secret>`
   - `PESAPAL_IPN_ID=<registered_pesapal_ipn_id>`
   - Optional override: `PESAPAL_CALLBACK_URL=https://aurum.yourdomain.com/api/payments/pesapal/callback`
   - Initial admin bootstrap on empty DB (recommended for first run): `ADMIN_INITIAL_EMAIL` and `ADMIN_INITIAL_PASSWORD`
4. Click **Run NPM Install** in cPanel (installs only the 5 runtime dependencies into Passenger's virtualenv) and then **Restart** the application.

## 3. Pesapal Card Checkout & Callback Setup
- Subscription payments use **Card via Pesapal** (`paymentMethod = 'CARD'`).
- Callback URL registered with Pesapal orders defaults to `${APP_URL}/api/payments/pesapal/callback` (unless `PESAPAL_CALLBACK_URL` is explicitly set).
- IPN webhook endpoint: `${APP_URL}/api/webhooks/pesapal` (`GET` / `POST`).
- Subscriptions remain `PENDING` until Pesapal's authoritative `GetTransactionStatus` endpoint confirms `COMPLETED`.

## 4. Verification After Startup
- Visit `https://aurum.yourdomain.com/` (loads compiled UI & bundled images).
- Visit `https://aurum.yourdomain.com/api/health` (confirms `status: "ok"` and live MySQL connection).
- Confirm `https://aurum.yourdomain.com/.env` and `https://aurum.yourdomain.com/package.json` return `404`.
