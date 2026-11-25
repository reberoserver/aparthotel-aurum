import {
  getValidatedRuntimeConfig,
  isKnownProductionDatabaseName,
  isKnownStagingDatabaseName,
  type ValidatedRuntimeConfig,
} from './runtimeConfig.ts';

export interface StagingCompatibilityChecks {
  runtimeValid: boolean;
  aurumEnvIsStaging: boolean;
  isStagingFlag: boolean;
  notProduction: boolean;
  mysqlDriver: boolean;
  databasePresent: boolean;
  inAllowlist: boolean;
  notKnownProdDb: boolean;
  notConfiguredProdDb: boolean;
  knownStagingMatch: boolean;
  notExplicitlyDisabled: boolean;
}

export interface StagingDemoCompatibilityDecision {
  enabled: boolean;
  reason: string;
  aurumEnv: string;
  database: string;
  allowlist: string[];
  checks: StagingCompatibilityChecks;
}

/**
 * Authoritative, fail-closed staging-only compatibility evaluator.
 *
 * Security invariants:
 * - Never relies on NODE_ENV alone (both production and staging run with NODE_ENV=production).
 * - Never accepts client/HTTP headers, cookies, query parameters, or browser flags.
 * - Fails closed (enabled = false) in production, development, test, SQLite mode,
 *   or whenever runtime configuration / staging allowlist checks fail.
 */
export function evaluateStagingDemoCompatibility(
  env: Record<string, string | undefined> = process.env
): StagingDemoCompatibilityDecision {
  const notExplicitlyDisabled =
    String(env.STAGING_DEMO_COMPATIBILITY ?? '').trim().toLowerCase() !== 'false';

  let cfg: ValidatedRuntimeConfig;
  try {
    cfg = getValidatedRuntimeConfig(env);
  } catch (err: any) {
    return {
      enabled: false,
      reason: err?.message || 'Runtime configuration invalid; failing closed.',
      aurumEnv: String(env.AURUM_ENV ?? 'invalid').trim().toLowerCase() || 'invalid',
      database: '',
      allowlist: [],
      checks: {
        runtimeValid: false,
        aurumEnvIsStaging: false,
        isStagingFlag: false,
        notProduction: false,
        mysqlDriver: false,
        databasePresent: false,
        inAllowlist: false,
        notKnownProdDb: false,
        notConfiguredProdDb: false,
        knownStagingMatch: false,
        notExplicitlyDisabled,
      },
    };
  }

  const database = cfg.mysql.database;
  const prodDatabase = cfg.mysql.prodDatabase;
  const allowlist = [...cfg.mysql.stagingAllowlist];

  const checks: StagingCompatibilityChecks = {
    runtimeValid: true,
    aurumEnvIsStaging: cfg.aurumEnv === 'staging',
    isStagingFlag: cfg.isStaging === true,
    notProduction: cfg.isProduction === false,
    mysqlDriver: cfg.databaseDriver === 'mysql',
    databasePresent: Boolean(database),
    inAllowlist: Boolean(database && allowlist.includes(database)),
    notKnownProdDb: !isKnownProductionDatabaseName(database),
    notConfiguredProdDb: !prodDatabase || database !== prodDatabase,
    knownStagingMatch: Boolean(
      database && (isKnownStagingDatabaseName(database) || allowlist.includes(database))
    ),
    notExplicitlyDisabled,
  };

  const enabled = Object.values(checks).every(Boolean);

  let reason = 'Staging demo marketplace compatibility enabled for verified staging database.';
  if (!checks.aurumEnvIsStaging || !checks.notProduction || !checks.isStagingFlag) {
    reason = `Disabled outside staging (AURUM_ENV=${cfg.aurumEnv}).`;
  } else if (!checks.mysqlDriver) {
    reason = `Disabled for non-MySQL driver (${cfg.databaseDriver}).`;
  } else if (!checks.notKnownProdDb || !checks.notConfiguredProdDb) {
    reason = `Refused on production database target '${database}'.`;
  } else if (!checks.databasePresent || !checks.inAllowlist) {
    reason = `Database '${database || '<empty>'}' is not present in AURUM_STAGING_DB_ALLOWLIST.`;
  } else if (!checks.notExplicitlyDisabled) {
    reason = 'Explicitly disabled by STAGING_DEMO_COMPATIBILITY=false.';
  }

  return {
    enabled,
    reason,
    aurumEnv: cfg.aurumEnv,
    database,
    allowlist,
    checks,
  };
}

/**
 * Verifies the active environment strictly targets an explicitly allowlisted staging MariaDB/MySQL
 * database before running read-only inspection tooling. Refuses production and SQLite unconditionally.
 */
export function assertSafeStagingTarget(
  env: Record<string, string | undefined> = process.env
): ValidatedRuntimeConfig {
  const cfg = getValidatedRuntimeConfig(env);
  if (cfg.aurumEnv !== 'staging' || !cfg.isStaging || cfg.isProduction) {
    throw new Error(
      `[AURUM-STAGING-GUARD] Refused: AURUM_ENV must be 'staging' (got '${cfg.aurumEnv}').`
    );
  }
  if (cfg.databaseDriver !== 'mysql') {
    throw new Error(
      `[AURUM-STAGING-GUARD] Refused: staging inspector requires DATABASE_DRIVER=mysql (got '${cfg.databaseDriver}').`
    );
  }
  if (
    !cfg.mysql.database ||
    isKnownProductionDatabaseName(cfg.mysql.database) ||
    (cfg.mysql.prodDatabase && cfg.mysql.database === cfg.mysql.prodDatabase)
  ) {
    throw new Error(
      `[AURUM-STAGING-GUARD] Refused: unsafe or production database target '${cfg.mysql.database}'.`
    );
  }
  if (!cfg.mysql.stagingAllowlist.includes(cfg.mysql.database)) {
    throw new Error(
      `[AURUM-STAGING-GUARD] Refused: '${cfg.mysql.database}' is not in AURUM_STAGING_DB_ALLOWLIST.`
    );
  }
  return cfg;
}

const READ_ONLY_LEADING_VERB_RE = /^(SELECT|SHOW|DESCRIBE|DESC|EXPLAIN)\b/i;
const MUTATION_VERB_RE =
  /\b(INSERT|UPDATE|DELETE|REPLACE|DROP|TRUNCATE|ALTER|CREATE|RENAME|GRANT|REVOKE|LOCK|UNLOCK|CALL|DO|HANDLER|LOAD|MERGE|SET)\b/i;

function stripSqlCommentsAndLiterals(sql: string): string {
  return sql
    .replace(/\/\*[\s\S]*?\*\//g, ' ')
    .replace(/--[^\n\r]*/g, ' ')
    .replace(/#[^\n\r]*/g, ' ')
    .replace(/'(?:\\.|''|[^'])*'/g, "''")
    .replace(/"(?:\\.|""|[^"])*"/g, '""')
    .replace(/`[^`]*`/g, '``');
}

/**
 * Strictly validates that an inspected SQL query contains only a single read-only statement.
 */
export function assertReadOnlySql(sql: string): void {
  const raw = String(sql ?? '').trim();
  if (!raw) {
    throw new Error('[AURUM-READONLY-GUARD] Empty SQL query rejected.');
  }

  const sanitized = stripSqlCommentsAndLiterals(raw).trim();
  const withoutTrailingSemi = sanitized.replace(/;\s*$/, '').trim();

  if (withoutTrailingSemi.includes(';')) {
    throw new Error('[AURUM-READONLY-GUARD] Multi-statement SQL rejected in read-only inspector.');
  }
  if (!READ_ONLY_LEADING_VERB_RE.test(withoutTrailingSemi)) {
    throw new Error(
      `[AURUM-READONLY-GUARD] Only SELECT/SHOW/DESCRIBE/EXPLAIN queries are allowed (got: ${withoutTrailingSemi.slice(0, 40)}).`
    );
  }
  if (MUTATION_VERB_RE.test(withoutTrailingSemi)) {
    throw new Error(
      `[AURUM-READONLY-GUARD] Forbidden write/DDL keyword detected in read-only SQL.`
    );
  }
}
