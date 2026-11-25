/**
 * AURUM — Shared Safe MariaDB 11.4.13 Test Configuration, cPanel Policy & Cleanup Verification
 *
 * Used identically by BOTH:
 *   - scripts/verifyMariadb025Hardening.ts
 *   - src/server/tests.ts (TEST-163)
 *
 * Enforces fail-closed protection for:
 *   - Runtime environments (refuses production and staging)
 *   - Host allowlist (loopback + explicit non-prod allowlist)
 *   - Database usernames (rejects privileged/prod/staging users; allows cPanel-prefixed
 *     users ONLY when the suffix matches an explicitly approved test-user convention)
 *   - Explicit non-silent verification modes:
 *       Mode A: LOCAL_DISPOSABLE (creates and drops 3 isolated disposable DBs)
 *       Mode B: PREPROVISIONED_CPANEL (uses 3 distinct, pre-created, empty dedicated test DBs;
 *               never drops the DBs; cleans up only verifier-created objects)
 */

export type MariaDbVerificationMode = 'LOCAL_DISPOSABLE' | 'PREPROVISIONED_CPANEL';

export type MariaDbVerifierStatus = 'PASSED' | 'FAILED' | 'BLOCKED' | 'NOT_EXECUTED';

export interface MariaDbPreProvisionedDatabases {
  fresh: string;
  upgrade: string;
  interrupt: string;
}

export interface ResolvedMariaDbVerificationConfig {
  mode: MariaDbVerificationMode;
  modeLabel: string;
  host: string;
  port: number;
  user: string;
  password: string;
  isCpanelPrefixedUser: boolean;
  databases?: MariaDbPreProvisionedDatabases;
}

export interface DisposableMariaDbBasicConfig {
  host: string;
  port: number;
  user: string;
  password: string;
}

export interface DatabaseObjectInventory {
  tables: string[];
  views: string[];
  triggers: string[];
  routines: string[];
  events: string[];
  totalObjects: number;
}

export interface ModeBCleanupResult {
  database: string;
  droppedTables: string[];
  droppedViews: string[];
  droppedTriggers: string[];
  droppedRoutines: string[];
  droppedEvents: string[];
  droppedObjectsCount: number;
  remainingObjectsCount: number;
  databaseStillExists: boolean;
}

const ALLOWED_HOSTS = new Set(['127.0.0.1', 'localhost', '::1']);
const FORBIDDEN_HOST_PATTERN = /(aparthotel|cpanel|prod|production|live|staging|newsycpt|\*)/i;

const EXACT_FORBIDDEN_USERS = new Set([
  'root',
  'admin',
  'administrator',
  'master',
  'mysql',
  'mariadb',
  'mariadb.sys',
  'debian-sys-maint',
  'cpanel',
  'whm',
  'postgres',
  'sa',
  'dba',
  'sysadmin',
  'superadmin',
  'superuser',
  'operator',
  'owner',
  'aurum',
  'newsycpt',
]);

const FORBIDDEN_USER_SEGMENT_PATTERN =
  /(?:^|[_.\-])(root|admin|administrator|master|mysql|mariadb|superadmin|superuser|super|sysadmin|dba|cpanel|whm|prod|production|live|staging|staged|stage|paid)(?:[_.\-]|\d|$)/i;
const FORBIDDEN_USER_SUBSTRING_PATTERN = /(prod|production|staging|staged|live|paid|root|admin|master|mysql|mariadb)/i;

// Approved test-user suffixes for cPanel-prefixed DB users (<cpanel_acct>_<suffix>)
// e.g. newsycpt_test, newsycpt_test025, newsycpt_aurum_test, newsycpt_verify_025, newsycpt_disposable_1
const APPROVED_CPANEL_TEST_USER_SUFFIX_PATTERN =
  /^(?:aurum_)?(?:test|ci_test|qa_test|m25_test|verify|disposable)(?:_[a-z0-9]+|[0-9]+)*$/i;

// Approved non-cPanel local/CI test usernames (e.g. aurum_test_runner, ci_test_user, test_runner)
const APPROVED_LOCAL_TEST_USER_PATTERN =
  /^(?:aurum_)?(?:test|ci_test|qa_test|m25_test|verify|disposable)(?:_[a-z0-9]+|[0-9]+)*$/i;

const GENERIC_NON_CPANEL_PREFIXES = new Set([
  'aurum',
  'test',
  'ci',
  'qa',
  'local',
  'dev',
  'verify',
  'disposable',
  'm25',
]);

export const FORBIDDEN_DB_NAMES = new Set([
  'newsycpt_paid',
  'newsycpt_paidstaged',
  'aurum_production',
  'aurum_prod',
  'production',
  'staging',
  'aurum_staging',
  'aurum_staged',
  'aurum_stage',
  'aurum_live',
  'aurum',
  'mysql',
  'information_schema',
  'performance_schema',
  'sys',
  'phpmyadmin',
]);

const FORBIDDEN_DB_PATTERN =
  /(newsycpt_paid|paidstaged|prod|production|staging|staged|stage|live|customer|client_live|backup|archive|master|admin|root)/i;

// Mode B pre-provisioned DBs must follow a strict test-only naming convention:
// optional <cpanel_user>_ prefix followed by (aurum_)?(test|m25_test|verify|disposable|qa_test)...
const STRICT_PREPROVISIONED_TEST_DB_PATTERN =
  /^(?:[a-z][a-z0-9]{2,15}_)?(?:aurum_)?(?:test|m25_test|verify|disposable|qa_test)(?:_[a-z0-9]+|[0-9]+)*$/i;

export class MariaDbDisposableConfigError extends Error {
  public readonly exitCode: number;
  public readonly verifierStatus: 'BLOCKED' | 'NOT_EXECUTED' | 'FAILED';

  constructor(
    message: string,
    exitCode: number,
    verifierStatus?: 'BLOCKED' | 'NOT_EXECUTED' | 'FAILED'
  ) {
    super(message);
    this.name = 'MariaDbDisposableConfigError';
    this.exitCode = exitCode;
    this.verifierStatus = verifierStatus ?? (exitCode === 3 ? 'FAILED' : 'BLOCKED');
  }
}

export function isExactMariaDb11413Version(versionString: string): boolean {
  const s = String(versionString || '').trim();
  return /mariadb/i.test(s) && /(?:^|[^\d])11\.4\.13(?:[^\d]|$)/.test(s);
}

export function validateMariaDbTestUsername(
  rawUser: string,
  env: Record<string, string | undefined> = {}
): { valid: boolean; reason?: string; isCpanelPrefixed: boolean } {
  const user = String(rawUser || '').trim();
  if (!user) {
    return { valid: false, reason: 'Database username is empty.', isCpanelPrefixed: false };
  }
  if (user.length > 80 || !/^[a-zA-Z0-9_.\-]+$/.test(user)) {
    return {
      valid: false,
      reason: `Database username '${user}' contains invalid characters or exceeds length limits.`,
      isCpanelPrefixed: false,
    };
  }

  const lower = user.toLowerCase();
  if (EXACT_FORBIDDEN_USERS.has(lower)) {
    return {
      valid: false,
      reason: `Refusing privileged or restricted DB user '${user}'.`,
      isCpanelPrefixed: false,
    };
  }

  if (FORBIDDEN_USER_SEGMENT_PATTERN.test(lower) || FORBIDDEN_USER_SUBSTRING_PATTERN.test(lower)) {
    return {
      valid: false,
      reason: `Refusing privileged, production, or staging DB user '${user}'.`,
      isCpanelPrefixed: false,
    };
  }

  const prodUser = String(env.MYSQL_PROD_USER || '').trim().toLowerCase();
  if (prodUser && lower === prodUser) {
    return {
      valid: false,
      reason: `Refusing DB user '${user}' matching MYSQL_PROD_USER.`,
      isCpanelPrefixed: false,
    };
  }

  const configuredCpanelAcct = String(env.AURUM_CPANEL_USER || env.CPANEL_USER || '').trim().toLowerCase();
  const underscoreIdx = lower.indexOf('_');
  if (underscoreIdx > 0) {
    const prefix = lower.slice(0, underscoreIdx);
    const suffix = lower.slice(underscoreIdx + 1);
    const isKnownCpanelPrefix =
      prefix === 'newsycpt' ||
      (configuredCpanelAcct !== '' && prefix === configuredCpanelAcct) ||
      !GENERIC_NON_CPANEL_PREFIXES.has(prefix);

    if (isKnownCpanelPrefix) {
      if (!/^[a-z][a-z0-9]{2,15}$/.test(prefix)) {
        return {
          valid: false,
          reason: `Invalid cPanel username prefix in '${user}'.`,
          isCpanelPrefixed: true,
        };
      }
      if (!suffix || !APPROVED_CPANEL_TEST_USER_SUFFIX_PATTERN.test(suffix)) {
        return {
          valid: false,
          reason: `Refusing cPanel-prefixed DB user '${user}': suffix '${suffix || ''}' does not match approved test-user convention (<cpanel>_test, <cpanel>_test_<suffix>, <cpanel>_aurum_test_<suffix>, <cpanel>_verify_<suffix>, <cpanel>_disposable_<suffix>, <cpanel>_m25_test_<suffix>).`,
          isCpanelPrefixed: true,
        };
      }
      return { valid: true, isCpanelPrefixed: true };
    }
  }

  // Non-cPanel prefixed username must still match an explicit test-user convention
  if (!APPROVED_LOCAL_TEST_USER_PATTERN.test(lower)) {
    return {
      valid: false,
      reason: `Refusing non-test DB user '${user}': username must follow an explicit test-user naming convention (e.g. aurum_test_runner, newsycpt_test025).`,
      isCpanelPrefixed: false,
    };
  }

  return { valid: true, isCpanelPrefixed: false };
}

export function validatePreProvisionedTestDbName(
  rawDbName: string,
  env: Record<string, string | undefined> = {}
): { valid: boolean; reason?: string } {
  const dbName = String(rawDbName || '').trim();
  if (!dbName) {
    return { valid: false, reason: 'Database name is empty.' };
  }
  if (dbName.length > 64 || !/^[a-zA-Z0-9_]+$/.test(dbName)) {
    return {
      valid: false,
      reason: `Invalid MariaDB identifier '${dbName}'. Only alphanumeric and underscore characters (<= 64 chars) are permitted.`,
    };
  }

  const lower = dbName.toLowerCase();
  const dynamicProtected = new Set<string>(FORBIDDEN_DB_NAMES);
  for (const key of ['MYSQL_DATABASE', 'MYSQL_PROD_DATABASE', 'MYSQL_STAGING_DATABASE']) {
    const val = String(env[key] || '').trim().toLowerCase();
    if (val) dynamicProtected.add(val);
  }
  for (const part of String(env.AURUM_STAGING_DB_ALLOWLIST || '').split(/[;,]/)) {
    const clean = part.trim().toLowerCase();
    if (clean) dynamicProtected.add(clean);
  }

  if (dynamicProtected.has(lower) || FORBIDDEN_DB_PATTERN.test(lower)) {
    return {
      valid: false,
      reason: `Refusing production, staging, live, or protected operational database name '${dbName}'.`,
    };
  }

  if (!STRICT_PREPROVISIONED_TEST_DB_PATTERN.test(lower)) {
    return {
      valid: false,
      reason: `Refusing database '${dbName}': pre-provisioned Mode B database names must match strict test-only naming convention (e.g. newsycpt_test_fresh, aurum_test_upgrade).`,
    };
  }

  return { valid: true };
}

function normalizeModeToken(raw: string | undefined): MariaDbVerificationMode | null {
  const clean = String(raw || '').trim().toLowerCase();
  if (!clean) return null;
  if (clean === 'local-disposable' || clean === 'local_disposable' || clean === 'disposable') {
    return 'LOCAL_DISPOSABLE';
  }
  if (
    clean === 'preprovisioned' ||
    clean === 'pre-provisioned' ||
    clean === 'pre_provisioned' ||
    clean === 'cpanel-preprovisioned' ||
    clean === 'preprovisioned_cpanel'
  ) {
    return 'PREPROVISIONED_CPANEL';
  }
  throw new MariaDbDisposableConfigError(
    `[MARIADB-025-BLOCKED] Invalid verification mode '${raw}'. Expected 'local-disposable' or 'preprovisioned'.`,
    2,
    'BLOCKED'
  );
}

export function resolveMariaDbVerificationConfig(
  argv: string[],
  env: Record<string, string | undefined> = process.env
): ResolvedMariaDbVerificationConfig {
  const modeArg = argv.find((a) => a.startsWith('--mode='));
  const cliMode = modeArg ? normalizeModeToken(modeArg.slice('--mode='.length)) : null;
  const envMode = normalizeModeToken(env.AURUM_MARIADB_TEST_MODE || env.MARIADB_TEST_MODE);

  if (cliMode && envMode && cliMode !== envMode) {
    throw new MariaDbDisposableConfigError(
      `[MARIADB-025-ABORT] Conflicting mode flags: CLI --mode=${cliMode} vs env AURUM_MARIADB_TEST_MODE=${envMode}.`,
      3,
      'FAILED'
    );
  }

  const hasConfirmDisposable = argv.includes('--confirm-disposable');
  const hasConfirmPreprovisioned =
    argv.includes('--confirm-preprovisioned-test-dbs') ||
    argv.includes('--confirm-preprovisioned');

  if (hasConfirmDisposable && hasConfirmPreprovisioned) {
    throw new MariaDbDisposableConfigError(
      '[MARIADB-025-ABORT] Conflicting confirmation flags: cannot combine --confirm-disposable with --confirm-preprovisioned-test-dbs.',
      3,
      'FAILED'
    );
  }

  const dbFresh = String(env.AURUM_MARIADB_TEST_DB_FRESH || env.MARIADB_TEST_DB_FRESH || '').trim();
  const dbUpgrade = String(env.AURUM_MARIADB_TEST_DB_UPGRADE || env.MARIADB_TEST_DB_UPGRADE || '').trim();
  const dbInterrupt = String(env.AURUM_MARIADB_TEST_DB_INTERRUPT || env.MARIADB_TEST_DB_INTERRUPT || '').trim();
  const anyPreProvisionedDbSet = Boolean(dbFresh || dbUpgrade || dbInterrupt);

  let resolvedMode: MariaDbVerificationMode | null = cliMode || envMode;

  if (!resolvedMode) {
    if (hasConfirmDisposable && !hasConfirmPreprovisioned) {
      resolvedMode = 'LOCAL_DISPOSABLE';
    } else if (hasConfirmPreprovisioned && !hasConfirmDisposable) {
      resolvedMode = 'PREPROVISIONED_CPANEL';
    }
  }

  if (resolvedMode === 'LOCAL_DISPOSABLE' && hasConfirmPreprovisioned) {
    throw new MariaDbDisposableConfigError(
      '[MARIADB-025-ABORT] Mode conflict: local-disposable mode cannot be combined with --confirm-preprovisioned-test-dbs.',
      3,
      'FAILED'
    );
  }
  if (resolvedMode === 'PREPROVISIONED_CPANEL' && hasConfirmDisposable) {
    throw new MariaDbDisposableConfigError(
      '[MARIADB-025-ABORT] Mode conflict: preprovisioned mode cannot be combined with --confirm-disposable.',
      3,
      'FAILED'
    );
  }

  if (!resolvedMode) {
    if (anyPreProvisionedDbSet) {
      throw new MariaDbDisposableConfigError(
        '[MARIADB-025-BLOCKED] Pre-provisioned database variables detected without explicit Mode B selection (--mode=preprovisioned --confirm-preprovisioned-test-dbs). Refusing to silently switch modes.',
        2,
        'BLOCKED'
      );
    }
    throw new MariaDbDisposableConfigError(
      '[MARIADB-025-BLOCKED] Refusing to run without explicit mode confirmation: pass --confirm-disposable (Mode A) or --mode=preprovisioned --confirm-preprovisioned-test-dbs (Mode B).',
      2,
      'BLOCKED'
    );
  }

  if (resolvedMode === 'LOCAL_DISPOSABLE') {
    if (!hasConfirmDisposable) {
      throw new MariaDbDisposableConfigError(
        '[MARIADB-025-BLOCKED] Refusing to run Mode A (local-disposable) without --confirm-disposable flag.',
        2,
        'BLOCKED'
      );
    }
    if (anyPreProvisionedDbSet) {
      throw new MariaDbDisposableConfigError(
        '[MARIADB-025-ABORT] Mode A (local-disposable) refuses to execute while AURUM_MARIADB_TEST_DB_FRESH/UPGRADE/INTERRUPT are set. Refusing silent mode switch; either unset those variables or explicitly select Mode B (--mode=preprovisioned --confirm-preprovisioned-test-dbs).',
        3,
        'FAILED'
      );
    }
  } else {
    if (!hasConfirmPreprovisioned) {
      throw new MariaDbDisposableConfigError(
        '[MARIADB-025-BLOCKED] Refusing to run Mode B (preprovisioned cPanel test DBs) without --confirm-preprovisioned-test-dbs confirmation.',
        2,
        'BLOCKED'
      );
    }
  }

  // Protected runtime check (always fail closed)
  const aurumEnv = String(env.AURUM_ENV || '').trim().toLowerCase();
  const nodeEnv = String(env.NODE_ENV || '').trim().toLowerCase();
  if (aurumEnv === 'production' || aurumEnv === 'staging' || nodeEnv === 'production' || nodeEnv === 'staging') {
    throw new MariaDbDisposableConfigError(
      `[MARIADB-025-ABORT] Refusing protected runtime environment (AURUM_ENV=${aurumEnv || 'unset'}, NODE_ENV=${nodeEnv || 'unset'}).`,
      3,
      'FAILED'
    );
  }

  const host = String(env.AURUM_MARIADB_TEST_HOST || env.MARIADB_TEST_HOST || '').trim();
  const rawPort = String(env.AURUM_MARIADB_TEST_PORT || env.MARIADB_TEST_PORT || '3306').trim();
  const user = String(env.AURUM_MARIADB_TEST_USER || env.MARIADB_TEST_USER || '').trim();
  const password = String(env.AURUM_MARIADB_TEST_PASSWORD ?? env.MARIADB_TEST_PASSWORD ?? '');

  if (!host || !user || !password) {
    throw new MariaDbDisposableConfigError(
      '[MARIADB-025-BLOCKED] Missing disposable MariaDB test credentials (set AURUM_MARIADB_TEST_HOST, AURUM_MARIADB_TEST_PORT, AURUM_MARIADB_TEST_USER, AURUM_MARIADB_TEST_PASSWORD).',
      2,
      'NOT_EXECUTED'
    );
  }

  const port = Number.parseInt(rawPort, 10);
  if (!Number.isSafeInteger(port) || port < 1 || port > 65535 || String(port) !== rawPort) {
    throw new MariaDbDisposableConfigError(`[MARIADB-025-BLOCKED] Invalid port '${rawPort}'.`, 2, 'BLOCKED');
  }

  const allowedHosts = new Set(ALLOWED_HOSTS);
  const extraHosts = String(env.AURUM_MARIADB_TEST_ALLOWED_HOSTS || env.MARIADB_TEST_ALLOWED_HOSTS || '').trim();
  if (extraHosts) {
    for (const h of extraHosts.split(',').map((s) => s.trim()).filter(Boolean)) {
      if (FORBIDDEN_HOST_PATTERN.test(h)) {
        throw new MariaDbDisposableConfigError(`[MARIADB-025-ABORT] Rejected unsafe host '${h}'.`, 3, 'FAILED');
      }
      allowedHosts.add(h);
    }
  }

  if (FORBIDDEN_HOST_PATTERN.test(host) || !allowedHosts.has(host)) {
    throw new MariaDbDisposableConfigError(`[MARIADB-025-ABORT] Refusing unapproved host '${host}'.`, 3, 'FAILED');
  }

  const userValidation = validateMariaDbTestUsername(user, env);
  if (!userValidation.valid) {
    throw new MariaDbDisposableConfigError(
      `[MARIADB-025-ABORT] ${userValidation.reason}`,
      3,
      'FAILED'
    );
  }

  for (const envKey of ['MYSQL_DATABASE', 'AURUM_MARIADB_TEST_DATABASE', 'MARIADB_TEST_DATABASE']) {
    const dbVal = String(env[envKey] || '').trim().toLowerCase();
    if (!dbVal) continue;
    if (FORBIDDEN_DB_NAMES.has(dbVal) || FORBIDDEN_DB_PATTERN.test(dbVal)) {
      throw new MariaDbDisposableConfigError(
        `[MARIADB-025-ABORT] Refusing shell environment targeting restricted schema '${dbVal}' via ${envKey}.`,
        3,
        'FAILED'
      );
    }
  }

  if (resolvedMode === 'PREPROVISIONED_CPANEL') {
    if (!dbFresh || !dbUpgrade || !dbInterrupt) {
      throw new MariaDbDisposableConfigError(
        '[MARIADB-025-BLOCKED] Mode B (preprovisioned cPanel test DBs) requires all three distinct database variables: AURUM_MARIADB_TEST_DB_FRESH, AURUM_MARIADB_TEST_DB_UPGRADE, AURUM_MARIADB_TEST_DB_INTERRUPT.',
        2,
        'BLOCKED'
      );
    }

    const distinctCheck = new Set([dbFresh.toLowerCase(), dbUpgrade.toLowerCase(), dbInterrupt.toLowerCase()]);
    if (distinctCheck.size !== 3) {
      throw new MariaDbDisposableConfigError(
        `[MARIADB-025-ABORT] Mode B requires 3 strictly distinct test databases (fresh='${dbFresh}', upgrade='${dbUpgrade}', interrupt='${dbInterrupt}').`,
        3,
        'FAILED'
      );
    }

    for (const [label, candidate] of [
      ['fresh-install', dbFresh],
      ['upgrade', dbUpgrade],
      ['interrupted-recovery', dbInterrupt],
    ] as const) {
      const check = validatePreProvisionedTestDbName(candidate, env);
      if (!check.valid) {
        throw new MariaDbDisposableConfigError(
          `[MARIADB-025-ABORT] Invalid Mode B ${label} database: ${check.reason}`,
          3,
          'FAILED'
        );
      }
    }

    return {
      mode: 'PREPROVISIONED_CPANEL',
      modeLabel: 'Mode B — Pre-provisioned cPanel test databases',
      host,
      port,
      user,
      password,
      isCpanelPrefixedUser: userValidation.isCpanelPrefixed,
      databases: {
        fresh: dbFresh,
        upgrade: dbUpgrade,
        interrupt: dbInterrupt,
      },
    };
  }

  return {
    mode: 'LOCAL_DISPOSABLE',
    modeLabel: 'Mode A — Local disposable databases',
    host,
    port,
    user,
    password,
    isCpanelPrefixedUser: userValidation.isCpanelPrefixed,
  };
}

export function validateDisposableMariaDbConfig(
  argv: string[],
  env: Record<string, string | undefined> = process.env
): DisposableMariaDbBasicConfig {
  const resolved = resolveMariaDbVerificationConfig(argv, env);
  return {
    host: resolved.host,
    port: resolved.port,
    user: resolved.user,
    password: resolved.password,
  };
}

export interface SqlQueryable {
  query(sql: string, params?: any[]): Promise<[any, any] | any>;
}

function extractRows(queryResult: any): any[] {
  if (Array.isArray(queryResult) && Array.isArray(queryResult[0])) {
    return queryResult[0];
  }
  return Array.isArray(queryResult) ? queryResult : [];
}

function assertSafeIdentifier(name: string, label: string): void {
  if (!/^[a-zA-Z0-9_]+$/.test(name) || name.length > 64) {
    throw new Error(`[MARIADB-025-ABORT] Unsafe ${label} identifier '${name}'.`);
  }
}

export async function inspectDatabaseObjects(
  conn: SqlQueryable,
  dbName: string
): Promise<DatabaseObjectInventory> {
  assertSafeIdentifier(dbName, 'database');

  const tblRes = await conn.query(
    `SELECT TABLE_NAME, TABLE_TYPE
     FROM information_schema.TABLES
     WHERE TABLE_SCHEMA = ?
     ORDER BY TABLE_NAME`,
    [dbName]
  );
  const tblRows = extractRows(tblRes);
  const tables: string[] = [];
  const views: string[] = [];
  for (const r of tblRows) {
    const name = String(r.TABLE_NAME || '');
    const type = String(r.TABLE_TYPE || '').toUpperCase();
    if (type.includes('VIEW')) views.push(name);
    else if (name) tables.push(name);
  }

  const trigRes = await conn.query(
    `SELECT TRIGGER_NAME FROM information_schema.TRIGGERS WHERE TRIGGER_SCHEMA = ? ORDER BY TRIGGER_NAME`,
    [dbName]
  );
  const triggers = extractRows(trigRes).map((r) => String(r.TRIGGER_NAME || '')).filter(Boolean);

  const routRes = await conn.query(
    `SELECT ROUTINE_NAME, ROUTINE_TYPE FROM information_schema.ROUTINES WHERE ROUTINE_SCHEMA = ? ORDER BY ROUTINE_NAME`,
    [dbName]
  );
  const routines = extractRows(routRes)
    .map((r) => `${String(r.ROUTINE_TYPE || 'PROCEDURE').toUpperCase()}:${String(r.ROUTINE_NAME || '')}`)
    .filter((s) => !s.endsWith(':'));

  const evtRes = await conn.query(
    `SELECT EVENT_NAME FROM information_schema.EVENTS WHERE EVENT_SCHEMA = ? ORDER BY EVENT_NAME`,
    [dbName]
  );
  const events = extractRows(evtRes).map((r) => String(r.EVENT_NAME || '')).filter(Boolean);

  return {
    tables,
    views,
    triggers,
    routines,
    events,
    totalObjects: tables.length + views.length + triggers.length + routines.length + events.length,
  };
}

export async function assertModeBDatabaseIsolation(
  conn: SqlQueryable,
  dbName: string,
  env: Record<string, string | undefined> = {}
): Promise<void> {
  assertSafeIdentifier(dbName, 'database');

  const curRows = extractRows(await conn.query('SELECT DATABASE() AS db_name'));
  const activeDb = String(curRows[0]?.db_name || '').trim();
  if (!activeDb || activeDb.toLowerCase() !== dbName.toLowerCase()) {
    throw new MariaDbDisposableConfigError(
      `[MARIADB-025-ABORT] Connection database mismatch: expected '${dbName}', got '${activeDb || 'NULL'}'. Refusing to operate without proven isolation.`,
      3,
      'FAILED'
    );
  }

  let grantRows: any[];
  try {
    grantRows = extractRows(await conn.query('SHOW GRANTS FOR CURRENT_USER()'));
  } catch (err: any) {
    throw new MariaDbDisposableConfigError(
      `[MARIADB-025-ABORT] Cannot prove Mode B database isolation (SHOW GRANTS FOR CURRENT_USER() failed: ${err?.message || err}). Failing closed.`,
      3,
      'FAILED'
    );
  }

  if (!Array.isArray(grantRows) || grantRows.length === 0) {
    throw new MariaDbDisposableConfigError(
      `[MARIADB-025-ABORT] Cannot prove Mode B database isolation: SHOW GRANTS FOR CURRENT_USER() returned no rows.`,
      3,
      'FAILED'
    );
  }

  const protectedDbs = new Set<string>(FORBIDDEN_DB_NAMES);
  for (const key of ['MYSQL_DATABASE', 'MYSQL_PROD_DATABASE', 'MYSQL_STAGING_DATABASE']) {
    const val = String(env[key] || '').trim().toLowerCase();
    if (val) protectedDbs.add(val);
  }
  for (const part of String(env.AURUM_STAGING_DB_ALLOWLIST || '').split(/[;,]/)) {
    const clean = part.trim().toLowerCase();
    if (clean) protectedDbs.add(clean);
  }

  for (const row of grantRows) {
    const grantLine = String(Object.values(row || {})[0] || '').trim();
    if (!grantLine) continue;

    // MariaDB always emits "GRANT USAGE ON *.* TO ..." with zero schema privileges;
    // reject any global privilege grant beyond USAGE.
    const globalMatch = /^GRANT\s+(.+?)\s+ON\s+\*\.\*\s+TO\s+/i.exec(grantLine);
    if (globalMatch) {
      const privs = globalMatch[1].trim().toUpperCase();
      if (privs !== 'USAGE') {
        throw new MariaDbDisposableConfigError(
          `[MARIADB-025-ABORT] Mode B database user holds global *.* privileges ('${privs}') which breaks cPanel database isolation. Use a least-privilege user scoped strictly to the 3 test databases.`,
          3,
          'FAILED'
        );
      }
      continue;
    }

    const schemaMatch = /\s+ON\s+`?([^`.\s]+)`?\./i.exec(grantLine);
    if (schemaMatch) {
      const grantedSchema = schemaMatch[1].replace(/\\_/g, '_').replace(/\\%/g, '%').toLowerCase();
      if (protectedDbs.has(grantedSchema) || FORBIDDEN_DB_PATTERN.test(grantedSchema)) {
        throw new MariaDbDisposableConfigError(
          `[MARIADB-025-ABORT] Mode B test user has privileges on protected/operational schema '${schemaMatch[1]}'. Refusing to run without strict database isolation.`,
          3,
          'FAILED'
        );
      }
    }
  }
}

export async function assertPreProvisionedDatabaseEmpty(
  conn: SqlQueryable,
  dbName: string,
  env: Record<string, string | undefined> = {}
): Promise<DatabaseObjectInventory> {
  await assertModeBDatabaseIsolation(conn, dbName, env);

  const inv = await inspectDatabaseObjects(conn, dbName);
  if (inv.totalObjects > 0) {
    const summaryParts: string[] = [];
    if (inv.tables.length) summaryParts.push(`tables=${inv.tables.slice(0, 6).join(',')}`);
    if (inv.views.length) summaryParts.push(`views=${inv.views.slice(0, 4).join(',')}`);
    if (inv.triggers.length) summaryParts.push(`triggers=${inv.triggers.slice(0, 4).join(',')}`);
    if (inv.routines.length) summaryParts.push(`routines=${inv.routines.slice(0, 4).join(',')}`);
    if (inv.events.length) summaryParts.push(`events=${inv.events.slice(0, 4).join(',')}`);
    throw new MariaDbDisposableConfigError(
      `[MARIADB-025-BLOCKED] Pre-provisioned test database '${dbName}' is NOT empty before verification (${inv.totalObjects} objects found: ${summaryParts.join('; ')}). Mode B refuses non-empty databases to protect existing data.`,
      2,
      'BLOCKED'
    );
  }

  return inv;
}

export async function cleanupPreProvisionedDatabaseObjects(
  conn: SqlQueryable,
  dbName: string,
  allowedPreProvisionedDbs: Set<string>,
  createdObjectFilter?: {
    tables?: Set<string>;
    views?: Set<string>;
    triggers?: Set<string>;
    routines?: Set<string>;
    events?: Set<string>;
  }
): Promise<ModeBCleanupResult> {
  assertSafeIdentifier(dbName, 'database');
  const lower = dbName.toLowerCase();
  if (!allowedPreProvisionedDbs.has(lower) || FORBIDDEN_DB_NAMES.has(lower) || FORBIDDEN_DB_PATTERN.test(lower)) {
    throw new Error(`[MARIADB-025-ABORT] Refusing Mode B cleanup on unapproved database '${dbName}'.`);
  }

  const invBefore = await inspectDatabaseObjects(conn, dbName);
  const droppedTables: string[] = [];
  const droppedViews: string[] = [];
  const droppedTriggers: string[] = [];
  const droppedRoutines: string[] = [];
  const droppedEvents: string[] = [];

  await conn.query('SET FOREIGN_KEY_CHECKS = 0');
  try {
    for (const trig of invBefore.triggers) {
      if (createdObjectFilter?.triggers && !createdObjectFilter.triggers.has(trig)) continue;
      assertSafeIdentifier(trig, 'trigger');
      await conn.query(`DROP TRIGGER IF EXISTS \`${dbName}\`.\`${trig}\``);
      droppedTriggers.push(trig);
    }
    for (const evt of invBefore.events) {
      if (createdObjectFilter?.events && !createdObjectFilter.events.has(evt)) continue;
      assertSafeIdentifier(evt, 'event');
      await conn.query(`DROP EVENT IF EXISTS \`${dbName}\`.\`${evt}\``);
      droppedEvents.push(evt);
    }
    for (const rout of invBefore.routines) {
      if (createdObjectFilter?.routines && !createdObjectFilter.routines.has(rout)) continue;
      const [rType, rName] = rout.split(':');
      assertSafeIdentifier(rName, 'routine');
      const kind = rType === 'FUNCTION' ? 'FUNCTION' : 'PROCEDURE';
      await conn.query(`DROP ${kind} IF EXISTS \`${dbName}\`.\`${rName}\``);
      droppedRoutines.push(rout);
    }
    for (const view of invBefore.views) {
      if (createdObjectFilter?.views && !createdObjectFilter.views.has(view)) continue;
      assertSafeIdentifier(view, 'view');
      await conn.query(`DROP VIEW IF EXISTS \`${dbName}\`.\`${view}\``);
      droppedViews.push(view);
    }
    for (const tbl of invBefore.tables) {
      if (createdObjectFilter?.tables && !createdObjectFilter.tables.has(tbl)) continue;
      assertSafeIdentifier(tbl, 'table');
      await conn.query(`DROP TABLE IF EXISTS \`${dbName}\`.\`${tbl}\``);
      droppedTables.push(tbl);
    }
  } finally {
    await conn.query('SET FOREIGN_KEY_CHECKS = 1').catch(() => {});
  }

  const invAfter = await inspectDatabaseObjects(conn, dbName);
  const schemaRows = extractRows(
    await conn.query(
      `SELECT SCHEMA_NAME FROM information_schema.SCHEMATA WHERE SCHEMA_NAME = ?`,
      [dbName]
    )
  );
  const databaseStillExists = schemaRows.some(
    (r) => String(r.SCHEMA_NAME || '').toLowerCase() === lower
  );

  const droppedObjectsCount =
    droppedTables.length +
    droppedViews.length +
    droppedTriggers.length +
    droppedRoutines.length +
    droppedEvents.length;

  return {
    database: dbName,
    droppedTables,
    droppedViews,
    droppedTriggers,
    droppedRoutines,
    droppedEvents,
    droppedObjectsCount,
    remainingObjectsCount: invAfter.totalObjects,
    databaseStillExists,
  };
}
