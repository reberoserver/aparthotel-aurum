/**
 * AURUM v1.3.6 — Phase 3 Disposable MariaDB 11.4.13 Migration 025 & Hardening Verifier
 *
 * SAFETY POLICY (FAIL CLOSED):
 *   - Requires explicit `--confirm-disposable` CLI flag.
 *   - Requires non-empty AURUM_MARIADB_TEST_HOST / PORT / USER / PASSWORD (or MARIADB_TEST_*).
 *   - Rejects `newsycpt_paid`, `newsycpt_paidstaged`, `*prod*`, `*staging*`, `*live*`,
 *     privileged DB users (`root`, `admin`, `newsycpt*`), and unapproved remote hosts.
 *   - Verifies `SELECT VERSION()` reports MariaDB 11.4.x before creating disposable schemas.
 *   - Never touches production or staging schemas; drops its own timestamped schemas in `finally`.
 *
 * Usage:
 *   AURUM_MARIADB_TEST_HOST=127.0.0.1 AURUM_MARIADB_TEST_PORT=3306 \
 *   AURUM_MARIADB_TEST_USER=aurum_test_runner AURUM_MARIADB_TEST_PASSWORD=... \
 *   npx tsx scripts/verifyMariadb025Hardening.ts --confirm-disposable
 */

import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { pathToFileURL } from 'node:url';
import mysql from 'mysql2/promise';
import { MysqlDatabase, MigrationExecutionError } from '../src/server/dbMysql.ts';
import {
  getDatabaseClient,
  setDatabaseClient,
  generateId,
  hashPassword,
  toSqlDateTime,
  verifyWalletLedgerInvariants,
} from '../src/server/db.ts';
import { applyWalletTransactionInTrx } from '../src/server/walletService.ts';
import { claimOrVerifyIdempotencyKeyInTrx } from '../src/server/idempotency.ts';

const ALLOWED_HOSTS = new Set(['127.0.0.1', 'localhost', '::1']);
const FORBIDDEN_HOST_PATTERN = /(aparthotel|cpanel|prod|production|live|staging|newsycpt|\*)/i;
const FORBIDDEN_USER_PATTERN = /^(root|admin|master|mysql|mariadb)$|newsycpt|prod|production|live|staging/i;
const FORBIDDEN_DB_NAMES = new Set([
  'newsycpt_paid',
  'newsycpt_paidstaged',
  'aurum_production',
  'aurum_prod',
  'production',
  'staging',
  'aurum_staging',
  'aurum_live',
]);
const FORBIDDEN_DB_PATTERN = /(newsycpt_paid|paidstaged|prod|production|staging|live)/i;

export class MariaDbDisposableConfigError extends Error {
  public readonly exitCode: number;
  constructor(message: string, exitCode: number) {
    super(message);
    this.name = 'MariaDbDisposableConfigError';
    this.exitCode = exitCode;
  }
}

export function isExactMariaDb11413Version(versionString: string): boolean {
  const s = String(versionString || '').trim();
  return /mariadb/i.test(s) && /(?:^|[^\d])11\.4\.13(?:[^\d]|$)/.test(s);
}

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) {
    throw new Error(`[MARIADB-025-ASSERT-FAILED] ${message}`);
  }
}

function sanitizeMessage(err: unknown, secret: string): string {
  const raw = err instanceof Error ? err.message : String(err);
  return secret ? raw.split(secret).join('[REDACTED]') : raw;
}

export function validateDisposableMariaDbConfig(
  argv: string[],
  env: Record<string, string | undefined> = process.env
): { host: string; port: number; user: string; password: string } {
  if (!argv.includes('--confirm-disposable')) {
    throw new MariaDbDisposableConfigError(
      '[MARIADB-025-BLOCKED] Refusing to run without --confirm-disposable flag.',
      2
    );
  }

  const aurumEnv = String(env.AURUM_ENV || '').trim().toLowerCase();
  const nodeEnv = String(env.NODE_ENV || '').trim().toLowerCase();
  if (aurumEnv === 'production' || aurumEnv === 'staging' || nodeEnv === 'production' || nodeEnv === 'staging') {
    throw new MariaDbDisposableConfigError(
      `[MARIADB-025-ABORT] Refusing protected runtime environment (AURUM_ENV=${aurumEnv || 'unset'}, NODE_ENV=${nodeEnv || 'unset'}).`,
      3
    );
  }

  const host = String(env.AURUM_MARIADB_TEST_HOST || env.MARIADB_TEST_HOST || '').trim();
  const rawPort = String(env.AURUM_MARIADB_TEST_PORT || env.MARIADB_TEST_PORT || '3306').trim();
  const user = String(env.AURUM_MARIADB_TEST_USER || env.MARIADB_TEST_USER || '').trim();
  const password = String(env.AURUM_MARIADB_TEST_PASSWORD ?? env.MARIADB_TEST_PASSWORD ?? '');

  if (!host || !user || !password) {
    throw new MariaDbDisposableConfigError(
      '[MARIADB-025-BLOCKED] Missing disposable MariaDB test credentials (set AURUM_MARIADB_TEST_HOST, AURUM_MARIADB_TEST_PORT, AURUM_MARIADB_TEST_USER, AURUM_MARIADB_TEST_PASSWORD).',
      2
    );
  }

  const port = Number.parseInt(rawPort, 10);
  if (!Number.isSafeInteger(port) || port < 1 || port > 65535 || String(port) !== rawPort) {
    throw new MariaDbDisposableConfigError(`[MARIADB-025-BLOCKED] Invalid port '${rawPort}'.`, 2);
  }

  const allowedHosts = new Set(ALLOWED_HOSTS);
  const extraHosts = String(env.AURUM_MARIADB_TEST_ALLOWED_HOSTS || env.MARIADB_TEST_ALLOWED_HOSTS || '').trim();
  if (extraHosts) {
    for (const h of extraHosts.split(',').map((s) => s.trim()).filter(Boolean)) {
      if (FORBIDDEN_HOST_PATTERN.test(h)) {
        throw new MariaDbDisposableConfigError(`[MARIADB-025-ABORT] Rejected unsafe host '${h}'.`, 3);
      }
      allowedHosts.add(h);
    }
  }

  if (FORBIDDEN_HOST_PATTERN.test(host) || !allowedHosts.has(host)) {
    throw new MariaDbDisposableConfigError(`[MARIADB-025-ABORT] Refusing unapproved host '${host}'.`, 3);
  }

  if (FORBIDDEN_USER_PATTERN.test(user)) {
    throw new MariaDbDisposableConfigError(`[MARIADB-025-ABORT] Refusing privileged or restricted DB user '${user}'.`, 3);
  }

  for (const envKey of ['MYSQL_DATABASE', 'AURUM_MARIADB_TEST_DATABASE', 'MARIADB_TEST_DATABASE']) {
    const dbVal = String(env[envKey] || '').trim().toLowerCase();
    if (!dbVal) continue;
    if (FORBIDDEN_DB_NAMES.has(dbVal) || FORBIDDEN_DB_PATTERN.test(dbVal)) {
      throw new MariaDbDisposableConfigError(
        `[MARIADB-025-ABORT] Refusing shell environment targeting restricted schema '${dbVal}' via ${envKey}.`,
        3
      );
    }
  }

  return { host, port, user, password };
}

function buildTestEnv(cfg: { host: string; port: number; user: string; password: string }, database: string) {
  return {
    AURUM_ENV: 'test',
    NODE_ENV: 'test',
    DATABASE_DRIVER: 'mysql',
    MYSQL_HOST: cfg.host,
    MYSQL_PORT: String(cfg.port),
    MYSQL_USER: cfg.user,
    MYSQL_PASSWORD: cfg.password,
    MYSQL_DATABASE: database,
    MYSQL_POOL_SIZE: '6',
    MYSQL_CONNECT_TIMEOUT_MS: '8000',
  };
}

function splitSqlStatements(sqlContent: string): string[] {
  const cleaned = sqlContent
    .split(/\r?\n/)
    .filter((line) => !line.trimStart().startsWith('--'))
    .join('\n');
  return cleaned
    .split(/;\s*(?:\r?\n|$)/)
    .map((s) => s.trim())
    .filter((s) => s.length > 5);
}

async function applyMigrationsUpToOrder(
  pool: mysql.Pool,
  runner: MysqlDatabase,
  maxOrder: number
) {
  const plan = runner.getMigrationPlan().filter((s) => s.order <= maxOrder);
  const conn = await pool.getConnection();
  try {
    await conn.query(`
      CREATE TABLE IF NOT EXISTS schema_migrations (
        version VARCHAR(100) PRIMARY KEY,
        name VARCHAR(150) NOT NULL,
        applied_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        checksum VARCHAR(64)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
    `);
    await conn.query('SET FOREIGN_KEY_CHECKS = 0');
    for (const step of plan) {
      const fullPath = path.resolve(process.cwd(), ...step.relativeParts);
      const rawSql = fs.readFileSync(fullPath, 'utf8');
      const sha = crypto.createHash('sha256').update(rawSql, 'utf8').digest('hex').toLowerCase();
      for (const stmt of splitSqlStatements(rawSql)) {
        await conn.query(stmt);
      }
      await conn.query(
        'INSERT IGNORE INTO schema_migrations (version, name, checksum) VALUES (?, ?, ?)',
        [step.version, step.name, sha]
      );
      await conn.query(
        "UPDATE schema_migrations SET checksum = ? WHERE version = ? AND (checksum IS NULL OR checksum = '')",
        [sha, step.version]
      );
    }
  } finally {
    await conn.query('SET FOREIGN_KEY_CHECKS = 1').catch(() => {});
    conn.release();
  }
}

async function verifyMigration025Schema(pool: mysql.Pool, dbName: string) {
  const [tblRows]: any = await pool.query(
    `SELECT TABLE_NAME FROM information_schema.TABLES
     WHERE TABLE_SCHEMA = ? AND TABLE_NAME = 'financial_idempotency_keys'`,
    [dbName]
  );
  assert(tblRows.length === 1, 'Missing financial_idempotency_keys table after migration 025');

  const expectedHashTables = [
    'wallet_transactions',
    'wallet_withdrawal_requests',
    'wallet_deposit_requests',
    'wallet_adjustment_requests',
    'membership_payments',
    'client_funding_transactions',
    'company_fund_transactions',
    'referral_marketing_transactions',
  ];

  const [hashCols]: any = await pool.query(
    `SELECT TABLE_NAME, COLUMN_NAME, COLUMN_TYPE
     FROM information_schema.COLUMNS
     WHERE TABLE_SCHEMA = ? AND COLUMN_NAME = 'idempotency_payload_hash'`,
    [dbName]
  );
  const hashTableSet = new Set(hashCols.map((r: any) => String(r.TABLE_NAME)));
  for (const tbl of expectedHashTables) {
    assert(hashTableSet.has(tbl), `Missing idempotency_payload_hash column on ${tbl}`);
  }

  const [wdrCols]: any = await pool.query(
    `SELECT COLUMN_NAME, COLUMN_TYPE, CHARACTER_MAXIMUM_LENGTH, IS_NULLABLE, COLUMN_DEFAULT
     FROM information_schema.COLUMNS
     WHERE TABLE_SCHEMA = ? AND TABLE_NAME = 'wallet_withdrawal_requests'`,
    [dbName]
  );
  const wdrColMap = new Map<string, any>(wdrCols.map((c: any) => [String(c.COLUMN_NAME), c]));
  const statusCol = wdrColMap.get('status');
  const statusMaxLen = Number(statusCol?.CHARACTER_MAXIMUM_LENGTH || 0);
  assert(
    statusMaxLen >= 48,
    `wallet_withdrawal_requests.status length (${statusMaxLen}) is too narrow; expected VARCHAR(48) (>= 48)`
  );
  const expectedReversalCols = [
    'reversal_status',
    'reversal_submitted_by',
    'reversal_submitted_at',
    'reversal_verified_by',
    'reversal_verified_at',
    'reversal_verification_notes',
    'reversal_evidence_reference',
    'reversal_evidence_source',
    'reversal_evidence_file_path',
    'reversal_evidence_original_name',
    'reversal_evidence_mime_type',
    'reversal_evidence_size_bytes',
    'reversal_evidence_sha256',
    'reversal_reconciled_by',
    'reversal_reconciled_at',
    'reversal_reconciliation_notes',
  ];
  for (const col of expectedReversalCols) {
    assert(wdrColMap.has(col), `Missing migration 025 column wallet_withdrawal_requests.${col}`);
  }

  const [idxRows]: any = await pool.query(
    `SELECT DISTINCT INDEX_NAME
     FROM information_schema.STATISTICS
     WHERE TABLE_SCHEMA = ? AND TABLE_NAME = 'wallet_withdrawal_requests'`,
    [dbName]
  );
  const idxNames = new Set(idxRows.map((r: any) => String(r.INDEX_NAME)));
  assert(idxNames.has('idx_wwdr_reversal_status'), 'Missing index idx_wwdr_reversal_status');
  assert(idxNames.has('idx_wwdr_reversal_ext_ref'), 'Missing index idx_wwdr_reversal_ext_ref');

  const [wweCols]: any = await pool.query(
    `SELECT COLUMN_NAME, COLUMN_TYPE, CHARACTER_MAXIMUM_LENGTH
     FROM information_schema.COLUMNS
     WHERE TABLE_SCHEMA = ? AND TABLE_NAME = 'wallet_withdrawal_events'
       AND COLUMN_NAME IN ('action', 'from_status', 'to_status')`,
    [dbName]
  );
  const wweColMap = new Map<string, any>(wweCols.map((c: any) => [String(c.COLUMN_NAME), c]));
  for (const colName of ['action', 'from_status', 'to_status']) {
    const colInfo = wweColMap.get(colName);
    const colMaxLen = Number(colInfo?.CHARACTER_MAXIMUM_LENGTH || 0);
    assert(
      colMaxLen >= 48,
      `wallet_withdrawal_events.${colName} length (${colMaxLen}) is too narrow; expected >= 48`
    );
  }

  return { wdrStatusCol: statusCol };
}

function loadManifestChecksums(): Map<string, string> {
  const manifestPath = path.resolve(process.cwd(), 'db', 'MIGRATION_CHECKSUMS.sha256');
  const map = new Map<string, string>();
  for (const line of fs.readFileSync(manifestPath, 'utf8').split(/\r?\n/).map((l) => l.trim()).filter(Boolean)) {
    const m = /^([a-f0-9]{64})\s+(.+)$/i.exec(line);
    assert(m, `Malformed manifest line: ${line}`);
    map.set(m[2].trim(), m[1].toLowerCase());
  }
  return map;
}

function verifyAllMigrationChecksums(
  items: Array<{ version: string; file: string; checksumStatus: string; currentChecksum: string | null }>,
  manifest: Map<string, string>,
  contextLabel: string
) {
  assert(items.length === 25, `${contextLabel}: expected 25 migration items, got ${items.length}`);
  for (const item of items) {
    assert(
      item.checksumStatus === 'MATCH',
      `${contextLabel}: checksum status mismatch for ${item.version}: ${item.checksumStatus}`
    );
    assert(
      manifest.get(item.file) === item.currentChecksum,
      `${contextLabel}: manifest SHA-256 mismatch for ${item.file} (manifest=${manifest.get(item.file)}, actual=${item.currentChecksum})`
    );
  }
}

export async function verifyMariadb025Hardening(
  argv: string[] = process.argv.slice(2),
  env: Record<string, string | undefined> = process.env
): Promise<Record<string, unknown>> {
  const cfg = validateDisposableMariaDbConfig(argv, env);
  const ts = Date.now();
  const dbFresh = `aurum_p3_fresh_${ts}`;
  const dbUpgrade = `aurum_p3_upgrade_${ts}`;
  const dbInterrupt = `aurum_p3_interrupt_${ts}`;
  const createdDatabases: string[] = [];
  const disposablePattern = /^aurum_p3_(fresh|upgrade|interrupt)_\d+$/;

  const adminConn = await mysql.createConnection({
    host: cfg.host,
    port: cfg.port,
    user: cfg.user,
    password: cfg.password,
    connectTimeout: 8000,
  });

  const prevDbClient = getDatabaseClient();
  const report: Record<string, unknown> = {
    overallStatus: 'FAILED',
    targetMigration: '2026.11.25_v25_wallet_hardening_idempotency_and_reversal_proof',
    migrationOrderVerified: 25,
    cleanupVerified: false,
    startedAt: new Date().toISOString(),
    createdDatabases: [] as string[],
    droppedDatabases: [] as string[],
    findings: [] as string[],
  };

  try {
    const [verRows]: any = await adminConn.query('SELECT VERSION() AS ver');
    const serverVersion = String(verRows?.[0]?.ver || '').trim();
    assert(
      isExactMariaDb11413Version(serverVersion),
      `Expected MariaDB 11.4.13 server, got '${serverVersion}'`
    );
    report.serverVersion = serverVersion;

    const manifest = loadManifestChecksums();

    for (const name of [dbFresh, dbUpgrade, dbInterrupt]) {
      assert(disposablePattern.test(name), `Refusing non-disposable database name '${name}'`);
      createdDatabases.push(name);
      (report.createdDatabases as string[]).push(name);
      await adminConn.query(`CREATE DATABASE \`${name}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`);
    }

    // ------------------------------------------------------------------------
    // TEST A & D & E & F ON FRESH DATABASE
    // ------------------------------------------------------------------------
    const freshRunner = new MysqlDatabase(undefined, { env: buildTestEnv(cfg, dbFresh) });
    try {
      await freshRunner.connect();
      const freshApply = await freshRunner.runSchemaMigration({ dryRun: false });
      assert(freshApply.success && freshApply.appliedVersions.length === 25, `Expected 25 applied migrations, got ${freshApply.appliedVersions.length}`);
      assert(freshApply.appliedVersions[24] === '2026.11.25_v25_wallet_hardening_idempotency_and_reversal_proof', 'Migration 025 not at step 25');

      verifyAllMigrationChecksums(freshApply.verification.items, manifest, 'TestA_FreshInstall');

      const freshPool = freshRunner.getPool()!;
      const freshSchemaInfo = await verifyMigration025Schema(freshPool, dbFresh);
      report.testA_freshInstall = {
        status: 'PASSED',
        appliedCount: freshApply.appliedVersions.length,
        statementsExecuted: freshApply.statementsExecuted,
        wdrStatusColumnType: freshSchemaInfo.wdrStatusCol?.COLUMN_TYPE,
        checksumVerified: true,
      };

      // TEST D: Repeated run & checksum mismatch halt
      const repeatRun = await freshRunner.runSchemaMigration({ dryRun: false });
      assert(repeatRun.alreadyApplied && repeatRun.appliedVersions.length === 0 && repeatRun.statementsExecuted === 0, 'Repeat migration run should be a no-op');

      const v25Ver = '2026.11.25_v25_wallet_hardening_idempotency_and_reversal_proof';
      const [origRow]: any = await freshPool.query('SELECT checksum FROM schema_migrations WHERE version = ?', [v25Ver]);
      const origSha = String(origRow?.[0]?.checksum || '');
      await freshPool.query('UPDATE schema_migrations SET checksum = ? WHERE version = ?', ['0'.repeat(64), v25Ver]);

      let mismatchHalted = false;
      try {
        await freshRunner.runSchemaMigration({ dryRun: false });
      } catch (err: any) {
        if (String(err?.message || '').includes('AURUM-MIGRATION-HALT')) {
          mismatchHalted = true;
        } else {
          throw err;
        }
      }
      await freshPool.query('UPDATE schema_migrations SET checksum = ? WHERE version = ?', [origSha, v25Ver]);
      assert(mismatchHalted, 'Expected AURUM-MIGRATION-HALT when schema_migrations checksum differs');
      report.testD_repeatedAndChecksum = { status: 'PASSED', repeatNoOp: true, mismatchHalted: true };

      // TEST E & F: MariaDB strict-mode behavior, concurrent FOR UPDATE locking, rollback & invariants
      const adapter = freshRunner.getAdapter()!;
      setDatabaseClient(adapter);
      const pwdHash = await hashPassword('Phase3Mariadb#2026!');
      const u1 = generateId('usr_p3a');
      const w1 = generateId('wal_p3a');
      const nowSql = toSqlDateTime();

      await adapter.execute(`INSERT IGNORE INTO roles (id, name, description) VALUES ('ROLE_MEMBER', 'Member', 'Member')`);
      await adapter.execute(
        `INSERT INTO users (id, email, phone_number, password_hash, status) VALUES (?, ?, ?, ?, 'ACTIVE')`,
        [u1, `p3a_${ts}@aurum.test`, `+24381${String(ts).slice(-7)}`, pwdHash]
      );
      await adapter.execute(`INSERT INTO user_profiles (user_id, first_name, last_name, country_code) VALUES (?, 'Phase', 'Three', 'CD')`, [u1]);
      await adapter.execute(`INSERT INTO user_roles (user_id, role_id) VALUES (?, 'ROLE_MEMBER')`, [u1]);
      await adapter.execute(`INSERT INTO wallets (id, user_id, currency, status) VALUES (?, ?, 'USD', 'ACTIVE')`, [w1, u1]);

      // Seed 2000 USD cents ($20.00), then execute 5 concurrent debits of 500 cents ($5.00): strictly 4 succeed, 1 fails, final = 0
      await adapter.transaction((trx) =>
        applyWalletTransactionInTrx(trx, {
          userId: u1,
          transactionType: 'MANUAL_DEPOSIT_CREDIT',
          transactionCategory: 'EXTERNAL_FUNDING',
          direction: 'CREDIT',
          amount: 2000,
          currency: 'USD',
          referenceType: 'P3_SEED',
          referenceId: `seed_${ts}`,
          fundingSourceType: 'BANK_TRANSFER_USD',
          actorId: u1,
          description: 'Phase 3 MariaDB seed credit',
          idempotencyKey: `P3-SEED-${ts}`,
        })
      );

      const concurrentResults = await Promise.allSettled(
        Array.from({ length: 5 }, (_, idx) =>
          adapter.transaction((trx) =>
            applyWalletTransactionInTrx(trx, {
              userId: u1,
              transactionType: 'MANUAL_DEBIT',
              transactionCategory: 'ADMIN_ADJUSTMENT',
              direction: 'DEBIT',
              amount: 500,
              currency: 'USD',
              referenceType: 'P3_CONC',
              referenceId: `conc_${idx}_${ts}`,
              fundingSourceType: 'ADMIN_CONTROL',
              actorId: u1,
              description: `Concurrent debit ${idx}`,
              idempotencyKey: `P3-CONC-${idx}-${ts}`,
            })
          )
        )
      );
      const fulfilled = concurrentResults.filter((r) => r.status === 'fulfilled').length;
      const rejected = concurrentResults.filter((r) => r.status === 'rejected').length;
      assert(fulfilled === 4 && rejected === 1, `Expected 4 fulfilled and 1 rejected concurrent debit, got ${fulfilled}/${rejected}`);

      // Concurrent identical idempotency replay -> strictly 1 ledger row
      const dupKey = `P3-IDEM-RACE-${ts}`;
      await Promise.all([
        adapter.transaction((trx) =>
          applyWalletTransactionInTrx(trx, {
            userId: u1,
            transactionType: 'REFUND_CREDIT',
            transactionCategory: 'REFUND',
            direction: 'CREDIT',
            amount: 1500,
            currency: 'USD',
            referenceType: 'P3_RACE',
            referenceId: `race_${ts}`,
            fundingSourceType: 'AURUM_REFUND_POOL',
            actorId: u1,
            description: 'Concurrent identical credit',
            idempotencyKey: dupKey,
          })
        ),
        adapter.transaction((trx) =>
          applyWalletTransactionInTrx(trx, {
            userId: u1,
            transactionType: 'REFUND_CREDIT',
            transactionCategory: 'REFUND',
            direction: 'CREDIT',
            amount: 1500,
            currency: 'USD',
            referenceType: 'P3_RACE',
            referenceId: `race_${ts}`,
            fundingSourceType: 'AURUM_REFUND_POOL',
            actorId: u1,
            description: 'Concurrent identical credit',
            idempotencyKey: dupKey,
          })
        ),
      ]);
      const raceTxRows = await adapter.queryAll<any>('SELECT id FROM wallet_transactions WHERE idempotency_key = ?', [dupKey]);
      assert(raceTxRows.length === 1, `Expected strictly 1 ledger entry for concurrent idempotent replay, got ${raceTxRows.length}`);

      // Rollback atomicity check: failure mid-transaction rolls back both wallet mutation and financial_idempotency_keys row
      const rbKey = `P3-ROLLBACK-${ts}`;
      let rolledBack = false;
      try {
        await adapter.transaction(async (trx) => {
          await claimOrVerifyIdempotencyKeyInTrx(trx, {
            idempotencyKey: rbKey,
            ownerId: u1,
            operationType: 'MANUAL_DEBIT',
            amount: 300,
            currency: 'USD',
            referenceType: 'P3_RB',
            referenceId: 'rb_1',
            payloadHash: 'a'.repeat(64),
            createdAt: nowSql,
          });
          await trx.execute('UPDATE wallets SET available_balance = available_balance - 300 WHERE id = ?', [w1]);
          throw new Error('INTENTIONAL_PHASE3_ROLLBACK_TEST');
        });
      } catch (e: any) {
        if (String(e?.message || '').includes('INTENTIONAL_PHASE3_ROLLBACK_TEST')) {
          rolledBack = true;
        } else {
          throw e;
        }
      }
      const rbKeyRow = await adapter.queryOne<any>('SELECT * FROM financial_idempotency_keys WHERE idempotency_key = ?', [rbKey]);
      assert(rolledBack && !rbKeyRow, 'Expected rollback to remove uncommitted financial_idempotency_keys row');

      // Explicit MariaDB 11.4.13 strict-mode check for wallet_withdrawal_requests.status and REVERSAL_RECONCILIATION_REQUIRED (32 chars)
      // Must fail hard on errno 1406 (ER_DATA_TOO_LONG), truncation, or any unexpected SQL error.
      const sqlModeRow = await adapter.queryOne<any>('SELECT @@SESSION.sql_mode AS sql_mode');
      let sessionSqlMode = String(sqlModeRow?.sql_mode || '');
      if (!/STRICT_(TRANS|ALL)_TABLES/i.test(sessionSqlMode)) {
        const strictMode = sessionSqlMode ? `${sessionSqlMode},STRICT_TRANS_TABLES` : 'STRICT_TRANS_TABLES';
        await adapter.execute(`SET SESSION sql_mode = ?`, [strictMode]);
        const verifiedModeRow = await adapter.queryOne<any>('SELECT @@SESSION.sql_mode AS sql_mode');
        sessionSqlMode = String(verifiedModeRow?.sql_mode || '');
      }
      assert(
        /STRICT_(TRANS|ALL)_TABLES/i.test(sessionSqlMode),
        `Expected MariaDB strict SQL mode to be active, got '${sessionSqlMode}'`
      );

      const wdrId = generateId('wdr_p3');
      await adapter.execute(
        `INSERT INTO wallet_withdrawal_requests (
           id, request_reference, wallet_id, user_id, amount, currency, destination_phone, payout_method, status, idempotency_key
         ) VALUES (?, ?, ?, ?, 1500, 'USD', '+243810000999', 'MANUAL_TREASURY_USD', 'COMPLETED', ?)`,
        [wdrId, `WDR-P3-${ts}`, w1, u1, `P3-WDR-${ts}`]
      );

      // Do NOT catch or swallow SQL errors here: overflow (errno 1406) or any SQL error must fail the verifier.
      await adapter.execute(
        `UPDATE wallet_withdrawal_requests SET status = 'REVERSAL_RECONCILIATION_REQUIRED', reversal_status = 'RECONCILIATION_REQUIRED' WHERE id = ?`,
        [wdrId]
      );
      const updatedWdr = await adapter.queryOne<any>(
        'SELECT status, reversal_status FROM wallet_withdrawal_requests WHERE id = ?',
        [wdrId]
      );
      assert(
        updatedWdr?.status === 'REVERSAL_RECONCILIATION_REQUIRED' &&
          updatedWdr?.reversal_status === 'RECONCILIATION_REQUIRED',
        `Expected exact non-truncated REVERSAL_RECONCILIATION_REQUIRED readback, got ${JSON.stringify(updatedWdr)}`
      );

      const wdrEventId = generateId('wwe_p3');
      await adapter.execute(
        `INSERT INTO wallet_withdrawal_events (id, withdrawal_id, user_id, action, from_status, to_status, actor_id, notes)
         VALUES (?, ?, ?, 'FLAG_REVERSAL_RECONCILIATION', 'COMPLETED', 'REVERSAL_RECONCILIATION_REQUIRED', ?, 'Strict mode status test')`,
        [wdrEventId, wdrId, u1, u1]
      );

      // Restore COMPLETED before invariant check
      await adapter.execute(
        `UPDATE wallet_withdrawal_requests SET status = 'COMPLETED', reversal_status = 'NONE' WHERE id = ?`,
        [wdrId]
      );

      const recon = await verifyWalletLedgerInvariants(u1);
      assert(recon.isBalanced && recon.availableBalance === 1500, `Ledger reconciliation failed: ${JSON.stringify(recon)}`);

      report.testE_mariadbBehavior = {
        status: 'PASSED',
        strictSqlMode: sessionSqlMode,
        concurrentForUpdate: '4/5 debits succeeded, 1 rejected',
        reversalReconciliationStatusSupported: true,
        wdrStatusColumnType: freshSchemaInfo.wdrStatusCol?.COLUMN_TYPE,
      };
      report.testF_dataIntegrity = {
        status: 'PASSED',
        duplicateRaceLedgerRows: raceTxRows.length,
        rollbackCleanedIdempotencyRow: !rbKeyRow,
        walletInvariantBalanced: recon.isBalanced,
        availableBalanceCents: recon.availableBalance,
      };
    } finally {
      setDatabaseClient(prevDbClient);
      await freshRunner.close().catch(() => {});
    }

    // ------------------------------------------------------------------------
    // TEST B: EXISTING-SCHEMA UPGRADE (V1..V24 -> 025) WITH RECORD PRESERVATION
    // ------------------------------------------------------------------------
    const upgradeRunner = new MysqlDatabase(undefined, { env: buildTestEnv(cfg, dbUpgrade) });
    try {
      await upgradeRunner.connect();
      const upgPool = upgradeRunner.getPool()!;
      const upgAdapter = upgradeRunner.getAdapter()!;
      await applyMigrationsUpToOrder(upgPool, upgradeRunner, 24);

      const preStatus = await upgradeRunner.verifyMigrationState();
      assert(
        preStatus.appliedCount === 24 &&
          preStatus.pendingVersions.length === 1 &&
          preStatus.pendingVersions[0] === '2026.11.25_v25_wallet_hardening_idempotency_and_reversal_proof',
        `Expected only migration 025 pending on V24 schema, got ${JSON.stringify(preStatus.pendingVersions)}`
      );

      // Seed existing wallet + multiple ledger rows + completed withdrawal prior to 025
      const pwdHash = await hashPassword('Phase3Upgrade#2026!');
      const u2 = generateId('usr_p3u');
      const w2 = generateId('wal_p3u');
      const tx2 = generateId('wtx_p3u');
      const tx2Debit = generateId('wtx_p3ud');
      const wdr2 = generateId('wdr_p3u');
      await upgAdapter.execute(`INSERT IGNORE INTO roles (id, name, description) VALUES ('ROLE_MEMBER', 'Member', 'Member')`);
      await upgAdapter.execute(
        `INSERT INTO users (id, email, phone_number, password_hash, status) VALUES (?, ?, ?, ?, 'ACTIVE')`,
        [u2, `p3u_${ts}@aurum.test`, `+24382${String(ts).slice(-7)}`, pwdHash]
      );
      await upgAdapter.execute(`INSERT INTO user_profiles (user_id, first_name, last_name, country_code) VALUES (?, 'Upgrade', 'Member', 'CD')`, [u2]);
      await upgAdapter.execute(`INSERT INTO user_roles (user_id, role_id) VALUES (?, 'ROLE_MEMBER')`, [u2]);
      await upgAdapter.execute(
        `INSERT INTO wallets (id, user_id, currency, available_balance, pending_balance, total_paid_earnings, status) VALUES (?, ?, 'USD', 4200, 300, 1000, 'ACTIVE')`,
        [w2, u2]
      );
      await upgAdapter.execute(
        `INSERT INTO wallet_transactions (id, transaction_reference, wallet_id, user_id, transaction_type, transaction_category, direction, amount, currency, status, balance_before, balance_after, reference_type, reference_id, funding_source_type, is_withdrawable, description, idempotency_key)
         VALUES (?, ?, ?, ?, 'TASK_EARNING_APPROVED', 'TASK_REWARD', 'CREDIT', 5200, 'USD', 'COMPLETED', 0, 5200, 'TASK_SUBMISSION', 'sub_pre25', 'COMPANY_TASK_BUDGET', 1, 'Pre-025 reward', ?)`,
        [tx2, `WTX-PRE25-${ts}`, w2, u2, `PRE25-KEY-${ts}`]
      );
      await upgAdapter.execute(
        `INSERT INTO wallet_transactions (id, transaction_reference, wallet_id, user_id, transaction_type, transaction_category, direction, amount, currency, status, balance_before, balance_after, reference_type, reference_id, funding_source_type, is_withdrawable, description, idempotency_key)
         VALUES (?, ?, ?, ?, 'PAYOUT_DISBURSED', 'WITHDRAWAL', 'DEBIT', 1000, 'USD', 'COMPLETED', 5200, 4200, 'WITHDRAWAL', ?, 'WALLET_SETTLEMENT', 1, 'Pre-025 payout', ?)`,
        [tx2Debit, `WTX-PRE25D-${ts}`, w2, u2, wdr2, `PRE25-DEB-${ts}`]
      );
      await upgAdapter.execute(
        `INSERT INTO wallet_withdrawal_requests (id, request_reference, wallet_id, user_id, amount, currency, destination_phone, payout_method, status, idempotency_key)
         VALUES (?, ?, ?, ?, 1000, 'USD', '+243820000111', 'MANUAL_TREASURY_USD', 'COMPLETED', ?)`,
        [wdr2, `WDR-PRE25-${ts}`, w2, u2, `PRE25-WDR-${ts}`]
      );

      const apply025 = await upgradeRunner.runSchemaMigration({ dryRun: false });
      assert(
        apply025.success &&
          apply025.appliedVersions.length === 1 &&
          apply025.appliedVersions[0] === '2026.11.25_v25_wallet_hardening_idempotency_and_reversal_proof',
        `Expected only 025 applied on V24 schema, got ${JSON.stringify(apply025.appliedVersions)}`
      );
      verifyAllMigrationChecksums(apply025.verification.items, manifest, 'TestB_UpgradeFromV24');
      await verifyMigration025Schema(upgPool, dbUpgrade);

      const walletAfter = await upgAdapter.queryOne<any>(
        'SELECT available_balance, pending_balance, total_paid_earnings FROM wallets WHERE id = ?',
        [w2]
      );
      const txRowsAfter = await upgAdapter.queryAll<any>(
        'SELECT id, direction, amount, balance_before, balance_after, idempotency_key, idempotency_payload_hash FROM wallet_transactions WHERE wallet_id = ? ORDER BY id',
        [w2]
      );
      const wdrAfter = await upgAdapter.queryOne<any>('SELECT status, reversal_status, amount FROM wallet_withdrawal_requests WHERE id = ?', [wdr2]);
      assert(
        Number(walletAfter?.available_balance) === 4200 &&
          Number(walletAfter?.pending_balance) === 300 &&
          Number(walletAfter?.total_paid_earnings) === 1000,
        `Wallet balances altered by 025 upgrade: ${JSON.stringify(walletAfter)}`
      );
      assert(txRowsAfter.length === 2, `Expected 2 historical ledger rows preserved, got ${txRowsAfter.length}`);
      const crAfter = txRowsAfter.find((r) => r.id === tx2);
      const drAfter = txRowsAfter.find((r) => r.id === tx2Debit);
      assert(
        Number(crAfter?.amount) === 5200 &&
          Number(crAfter?.balance_before) === 0 &&
          Number(crAfter?.balance_after) === 5200 &&
          crAfter?.idempotency_key === `PRE25-KEY-${ts}` &&
          crAfter?.idempotency_payload_hash === null,
        `Pre-025 credit record unexpectedly modified: ${JSON.stringify(crAfter)}`
      );
      assert(
        Number(drAfter?.amount) === 1000 &&
          Number(drAfter?.balance_before) === 5200 &&
          Number(drAfter?.balance_after) === 4200 &&
          drAfter?.idempotency_key === `PRE25-DEB-${ts}` &&
          drAfter?.idempotency_payload_hash === null,
        `Pre-025 debit record unexpectedly modified: ${JSON.stringify(drAfter)}`
      );
      assert(
        wdrAfter?.status === 'COMPLETED' && wdrAfter?.reversal_status === 'NONE' && Number(wdrAfter?.amount) === 1000,
        `Unexpected post-025 withdrawal state: ${JSON.stringify(wdrAfter)}`
      );

      report.testB_existingUpgrade = {
        status: 'PASSED',
        pre025RecordsPreserved: true,
        preservedWalletCount: 1,
        preservedTransactionCount: txRowsAfter.length,
        checksumVerified: true,
      };
    } finally {
      await upgradeRunner.close().catch(() => {});
    }

    // ------------------------------------------------------------------------
    // TEST C: INTERRUPTED MIGRATION 025 & RECOVERY
    // ------------------------------------------------------------------------
    const interruptRunner = new MysqlDatabase(undefined, { env: buildTestEnv(cfg, dbInterrupt) });
    try {
      await interruptRunner.connect();
      const rawPool = interruptRunner.getPool()!;
      await applyMigrationsUpToOrder(rawPool, interruptRunner, 24);

      let interruptedOnce = false;
      const wrappedPool: any = {
        query: (...args: any[]) => (rawPool as any).query(...args),
        execute: (...args: any[]) => (rawPool as any).execute(...args),
        end: () => rawPool.end(),
        getConnection: async () => {
          const realConn = await rawPool.getConnection();
          return {
            release: () => realConn.release(),
            execute: (...args: any[]) => (realConn as any).execute(...args),
            query: async (sql: string, params?: any[]) => {
              if (!interruptedOnce && sql.includes('ALTER TABLE wallet_adjustment_requests')) {
                interruptedOnce = true;
                const err: any = new Error('Simulated mid-025 connection interruption before wallet_adjustment_requests');
                err.code = 'PROTOCOL_CONNECTION_LOST';
                err.errno = 2013;
                throw err;
              }
              return (realConn as any).query(sql, params);
            },
          };
        },
      };

      const failRunner = new MysqlDatabase(undefined, { env: buildTestEnv(cfg, dbInterrupt) });
      failRunner.attachPoolForTesting(wrappedPool);

      let caughtInterruption: MigrationExecutionError | null = null;
      try {
        await failRunner.runSchemaMigration({ dryRun: false });
      } catch (err: any) {
        if (err instanceof MigrationExecutionError) {
          caughtInterruption = err;
        } else {
          throw err;
        }
      }
      assert(caughtInterruption && !caughtInterruption.details.recordedInSchemaMigrations, 'Interrupted 025 must throw MigrationExecutionError without recording in schema_migrations');

      const midState = await interruptRunner.verifyMigrationState();
      assert(midState.partialMigrations.length === 1 && midState.partialMigrations[0].status === 'FAILED', 'Expected FAILED partialMigrations entry after interruption');
      assert(midState.pendingVersions.includes('2026.11.25_v25_wallet_hardening_idempotency_and_reversal_proof'), '025 must remain pending after interruption');

      let blockedWithoutFlag = false;
      try {
        await interruptRunner.runSchemaMigration({ dryRun: false, allowPartialResume: false });
      } catch (err: any) {
        if (String(err?.message || '').includes('Partial/failed migration run detected')) {
          blockedWithoutFlag = true;
        } else {
          throw err;
        }
      }
      assert(blockedWithoutFlag, 'Runner must halt without --resume-partial when partial run exists');

      const recovered = await interruptRunner.runSchemaMigration({ dryRun: false, allowPartialResume: true });
      assert(
        recovered.success &&
          recovered.verification.isUpToDate &&
          recovered.verification.partialMigrations.length === 0 &&
          recovered.appliedVersions.includes('2026.11.25_v25_wallet_hardening_idempotency_and_reversal_proof'),
        `Partial resume recovery failed: ${JSON.stringify(recovered)}`
      );
      verifyAllMigrationChecksums(recovered.verification.items, manifest, 'TestC_InterruptedRecovery');
      await verifyMigration025Schema(rawPool, dbInterrupt);

      report.testC_interruptedRecovery = {
        status: 'PASSED',
        failedAtStatement: caughtInterruption.details.statementIndex,
        haltedWithoutResumeFlag: blockedWithoutFlag,
        recoveredWithAllowPartialResume: true,
        checksumVerified: true,
      };
    } finally {
      await interruptRunner.close().catch(() => {});
    }

    assert((report.findings as string[]).length === 0, `Critical findings detected: ${(report.findings as string[]).join('; ')}`);
    report.overallStatus = 'PASSED';
    report.completedAt = new Date().toISOString();
  } catch (err: any) {
    report.overallStatus = 'FAILED';
    report.completedAt = new Date().toISOString();
    const cleanErr = sanitizeMessage(err, cfg.password);
    const errno = Number(err?.errno || 0) || undefined;
    (report.findings as string[]).push(errno ? `${cleanErr} (errno=${errno})` : cleanErr);
    console.error('[MARIADB-025-VERIFY-FAILED]', cleanErr);
  } finally {
    setDatabaseClient(prevDbClient);
    for (const dbName of createdDatabases) {
      if (!disposablePattern.test(dbName)) continue;
      try {
        await adminConn.query(`DROP DATABASE IF EXISTS \`${dbName}\``);
        (report.droppedDatabases as string[]).push(dbName);
      } catch (dropErr) {
        report.overallStatus = 'FAILED';
        (report.findings as string[]).push(
          `Failed dropping disposable database ${dbName}: ${sanitizeMessage(dropErr, cfg.password)}`
        );
        console.error(`[MARIADB-025-CLEANUP-FAILED] Failed dropping disposable database ${dbName}:`, sanitizeMessage(dropErr, cfg.password));
      }
    }
    if (createdDatabases.length > 0) {
      try {
        const placeholders = createdDatabases.map(() => '?').join(',');
        const [remaining]: any = await adminConn.query(
          `SELECT SCHEMA_NAME FROM information_schema.SCHEMATA WHERE SCHEMA_NAME IN (${placeholders})`,
          createdDatabases
        );
        const remainingNames = (remaining || []).map((r: any) => String(r.SCHEMA_NAME));
        if (remainingNames.length > 0) {
          report.cleanupVerified = false;
          report.overallStatus = 'FAILED';
          (report.findings as string[]).push(`Disposable database cleanup incomplete: ${remainingNames.join(', ')}`);
        } else if ((report.droppedDatabases as string[]).length === createdDatabases.length) {
          report.cleanupVerified = true;
        }
      } catch (cleanupErr) {
        report.cleanupVerified = false;
        report.overallStatus = 'FAILED';
        (report.findings as string[]).push(`Cleanup verification query failed: ${sanitizeMessage(cleanupErr, cfg.password)}`);
      }
    }
    await adminConn.end().catch(() => {});
  }
  return report;
}

async function main() {
  try {
    const report = await verifyMariadb025Hardening(process.argv.slice(2), process.env);
    console.log(JSON.stringify(report, null, 2));
    if (report.overallStatus !== 'PASSED') {
      process.exitCode = 1;
    }
  } catch (err: any) {
    if (err instanceof MariaDbDisposableConfigError) {
      console.error(err.message);
      process.exit(err.exitCode);
    }
    console.error('[MARIADB-025-VERIFY-FATAL]', err?.message || err);
    process.exit(1);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  main();
}
