export type AurumEnvironment = 'production' | 'staging' | 'development' | 'test';
export type NodeEnvironment = 'production' | 'development' | 'test';
export type DatabaseDriver = 'mysql' | 'sqlite';

export interface ValidatedMysqlConfig {
  host: string;
  port: number;
  user: string;
  password: string;
  database: string;
  prodDatabase: string;
  stagingAllowlist: string[];
  poolSize: number;
  connectTimeoutMs: number;
}

export interface ValidatedRuntimeConfig {
  aurumEnv: AurumEnvironment;
  nodeEnv: NodeEnvironment;
  isProduction: boolean;
  isStaging: boolean;
  isProductionLike: boolean;
  isDevelopment: boolean;
  isTest: boolean;
  databaseDriver: DatabaseDriver;
  sqlitePermitted: boolean;
  mysql: ValidatedMysqlConfig;
}

export interface FailClosedSecurityFlags {
  isProduction: boolean;
  isStaging: boolean;
  isProductionLike: boolean;
  aurumEnv: AurumEnvironment | 'invalid';
  nodeEnv: NodeEnvironment | 'invalid';
  isValid: boolean;
}

const DEFAULT_DEV_ALLOWED_HOSTS = ['localhost', '127.0.0.1', '::1', '.run.app'] as const;
const VALID_AURUM_ENVS = new Set<string>(['production', 'staging', 'development', 'test']);
const VALID_NODE_ENVS = new Set<string>(['production', 'development', 'test']);
const VALID_DATABASE_DRIVERS = new Set<string>(['mysql', 'sqlite']);

const ALLOWED_ENV_PAIRS: Record<AurumEnvironment, NodeEnvironment> = {
  production: 'production',
  staging: 'production',
  development: 'development',
  test: 'test',
};

export const KNOWN_PRODUCTION_DATABASES = new Set<string>([
  'aurum_production',
  'aurum_prod',
  'production',
  'aurum_live',
  'aurum',
  'newsycpt_paid',
]);

export const KNOWN_STAGING_DATABASES = new Set<string>([
  'newsycpt_paidstaged',
  'aurum_staging',
  'aurum_staged',
  'staging',
  'aurum_stage',
]);

function normalizeToken(value: string | undefined): string {
  return String(value ?? '').trim().toLowerCase();
}

export function parseDatabaseAllowlist(raw: string | undefined): string[] {
  const seen = new Set<string>();
  for (const part of String(raw ?? '').split(/[;,]/)) {
    const normalized = part.trim().toLowerCase();
    if (normalized) {
      seen.add(normalized);
    }
  }
  return Array.from(seen);
}

export function isKnownProductionDatabaseName(databaseName: string | undefined): boolean {
  const normalized = normalizeToken(databaseName);
  return Boolean(normalized && KNOWN_PRODUCTION_DATABASES.has(normalized));
}

export function isKnownStagingDatabaseName(databaseName: string | undefined): boolean {
  const normalized = normalizeToken(databaseName);
  if (!normalized) return false;
  return (
    KNOWN_STAGING_DATABASES.has(normalized) ||
    /(^|_)(staged|staging|stage)(_|$)/i.test(normalized)
  );
}

function parsePositiveInt(
  raw: string | undefined,
  fallback: number,
  varName: string,
  max?: number
): number {
  const trimmed = String(raw ?? '').trim();
  if (!trimmed) return fallback;
  if (!/^\d+$/.test(trimmed)) {
    throw new Error(`[AURUM-ENV-FATAL] Invalid ${varName} '${trimmed}'. Expected a positive integer.`);
  }
  const parsed = Number.parseInt(trimmed, 10);
  if (!Number.isSafeInteger(parsed) || parsed < 1 || (max !== undefined && parsed > max)) {
    throw new Error(
      `[AURUM-ENV-FATAL] Invalid ${varName} '${trimmed}'. Expected integer between 1 and ${max ?? 'MAX_SAFE_INTEGER'}.`
    );
  }
  return parsed;
}

/**
 * Validates AURUM_ENV and NODE_ENV presence, allowed values, and strict pair consistency.
 */
export function validateRuntimeEnvironmentMatrix(
  env: Record<string, string | undefined>
): { aurumEnv: AurumEnvironment; nodeEnv: NodeEnvironment } {
  const rawAurumEnv = normalizeToken(env.AURUM_ENV);
  const rawNodeEnv = normalizeToken(env.NODE_ENV);

  if (!rawAurumEnv) {
    throw new Error(
      '[AURUM-ENV-FATAL] Missing required AURUM_ENV. Expected one of: production, staging, development, test.'
    );
  }
  if (!VALID_AURUM_ENVS.has(rawAurumEnv)) {
    throw new Error(
      `[AURUM-ENV-FATAL] Invalid AURUM_ENV '${rawAurumEnv}'. Expected one of: production, staging, development, test.`
    );
  }

  if (!rawNodeEnv) {
    throw new Error(
      '[AURUM-ENV-FATAL] Missing required NODE_ENV. Expected one of: production, development, test.'
    );
  }
  if (!VALID_NODE_ENVS.has(rawNodeEnv)) {
    throw new Error(
      `[AURUM-ENV-FATAL] Invalid NODE_ENV '${rawNodeEnv}'. Expected one of: production, development, test.`
    );
  }

  const aurumEnv = rawAurumEnv as AurumEnvironment;
  const nodeEnv = rawNodeEnv as NodeEnvironment;
  const expectedNodeEnv = ALLOWED_ENV_PAIRS[aurumEnv];

  if (nodeEnv !== expectedNodeEnv) {
    throw new Error(
      `[AURUM-ENV-FATAL] Inconsistent environment combination: AURUM_ENV=${aurumEnv} requires NODE_ENV=${expectedNodeEnv}, got NODE_ENV=${nodeEnv}.`
    );
  }

  return { aurumEnv, nodeEnv };
}

/**
 * Authoritative fail-closed runtime configuration & database target validator.
 * Rejects missing, invalid, ambiguous, or unsafe configurations before any DB connection,
 * migration, background worker, or HTTP service starts.
 */
export function validateRuntimeConfig(
  env: Record<string, string | undefined> = process.env
): ValidatedRuntimeConfig {
  const { aurumEnv, nodeEnv } = validateRuntimeEnvironmentMatrix(env);

  const rawDriver = normalizeToken(env.DATABASE_DRIVER);
  if (!rawDriver) {
    throw new Error(
      `[AURUM-ENV-FATAL] Missing required DATABASE_DRIVER for AURUM_ENV=${aurumEnv}. Expected 'mysql'${
        aurumEnv === 'development' || aurumEnv === 'test' ? " or 'sqlite'" : ''
      }.`
    );
  }
  if (!VALID_DATABASE_DRIVERS.has(rawDriver)) {
    throw new Error(
      `[AURUM-ENV-FATAL] Invalid DATABASE_DRIVER '${rawDriver}'. Expected 'mysql' or 'sqlite'.`
    );
  }
  const databaseDriver = rawDriver as DatabaseDriver;

  const isProduction = aurumEnv === 'production';
  const isStaging = aurumEnv === 'staging';
  const isProductionLike = isProduction || isStaging;
  const isDevelopment = aurumEnv === 'development';
  const isTest = aurumEnv === 'test';

  const host = String(env.MYSQL_HOST ?? '').trim();
  const port = parsePositiveInt(env.MYSQL_PORT, 3306, 'MYSQL_PORT', 65535);
  const user = String(env.MYSQL_USER ?? '').trim();
  const password = String(env.MYSQL_PASSWORD ?? '');
  const database = normalizeToken(env.MYSQL_DATABASE);
  const prodDatabase = normalizeToken(env.MYSQL_PROD_DATABASE);
  const stagingAllowlist = parseDatabaseAllowlist(env.AURUM_STAGING_DB_ALLOWLIST);
  const poolSize = parsePositiveInt(env.MYSQL_POOL_SIZE, 10, 'MYSQL_POOL_SIZE', 500);
  const connectTimeoutMs = parsePositiveInt(
    env.MYSQL_CONNECT_TIMEOUT_MS,
    8000,
    'MYSQL_CONNECT_TIMEOUT_MS',
    120000
  );

  if (isProductionLike && databaseDriver === 'sqlite') {
    throw new Error(
      `[AURUM-ENV-FATAL] DATABASE_DRIVER=sqlite is strictly prohibited in ${aurumEnv} mode.`
    );
  }

  if (isProduction) {
    const missing: string[] = [];
    if (!host) missing.push('MYSQL_HOST');
    if (!user) missing.push('MYSQL_USER');
    if (!database) missing.push('MYSQL_DATABASE');
    if (!prodDatabase) missing.push('MYSQL_PROD_DATABASE');
    if (missing.length > 0) {
      throw new Error(
        `[AURUM-DB-GUARD] Missing required production database configuration: ${missing.join(', ')}. SQLite fallback is prohibited.`
      );
    }

    if (
      isKnownStagingDatabaseName(database) ||
      stagingAllowlist.includes(database) ||
      isKnownStagingDatabaseName(prodDatabase) ||
      stagingAllowlist.includes(prodDatabase)
    ) {
      throw new Error(
        `[AURUM-DB-GUARD] Staging database target '${database || prodDatabase}' is strictly prohibited in production mode.`
      );
    }

    if (database !== prodDatabase) {
      throw new Error(
        `[AURUM-DB-GUARD] Production MYSQL_DATABASE '${database}' does not match MYSQL_PROD_DATABASE '${prodDatabase}'.`
      );
    }
  } else if (isStaging) {
    const missing: string[] = [];
    if (!host) missing.push('MYSQL_HOST');
    if (!user) missing.push('MYSQL_USER');
    if (!database) missing.push('MYSQL_DATABASE');
    if (stagingAllowlist.length === 0) missing.push('AURUM_STAGING_DB_ALLOWLIST');
    if (missing.length > 0) {
      throw new Error(
        `[AURUM-DB-GUARD] Missing required staging database configuration: ${missing.join(', ')}. SQLite fallback is prohibited.`
      );
    }

    const allowlistContainsProd = stagingAllowlist.some(
      (entry) => isKnownProductionDatabaseName(entry) || (prodDatabase !== '' && entry === prodDatabase)
    );
    if (allowlistContainsProd) {
      throw new Error(
        '[AURUM-DB-GUARD] Production database name must not appear in AURUM_STAGING_DB_ALLOWLIST.'
      );
    }

    if (isKnownProductionDatabaseName(database) || (prodDatabase !== '' && database === prodDatabase)) {
      throw new Error(
        `[AURUM-DB-GUARD] Refusing to connect staging to production database '${database}'.`
      );
    }

    if (!stagingAllowlist.includes(database)) {
      throw new Error(
        `[AURUM-DB-GUARD] Refusing unapproved staging database target '${database}'. Must be listed in AURUM_STAGING_DB_ALLOWLIST.`
      );
    }
  } else {
    // Development or Test
    if (databaseDriver === 'mysql') {
      const missing: string[] = [];
      if (!host) missing.push('MYSQL_HOST');
      if (!user) missing.push('MYSQL_USER');
      if (!database) missing.push('MYSQL_DATABASE');
      if (missing.length > 0) {
        throw new Error(
          `[AURUM-DB-GUARD] DATABASE_DRIVER=mysql in ${aurumEnv} mode requires: ${missing.join(', ')}.`
        );
      }

      if (
        isKnownProductionDatabaseName(database) ||
        isKnownStagingDatabaseName(database) ||
        (prodDatabase !== '' && database === prodDatabase) ||
        stagingAllowlist.includes(database)
      ) {
        throw new Error(
          `[AURUM-DB-GUARD] ${aurumEnv} mode cannot connect to protected production/staging database '${database}'.`
        );
      }
    }
  }

  const sqlitePermitted = (isDevelopment || isTest) && databaseDriver === 'sqlite';

  return Object.freeze({
    aurumEnv,
    nodeEnv,
    isProduction,
    isStaging,
    isProductionLike,
    isDevelopment,
    isTest,
    databaseDriver,
    sqlitePermitted,
    mysql: Object.freeze({
      host,
      port,
      user,
      password,
      database,
      prodDatabase,
      stagingAllowlist: Object.freeze([...stagingAllowlist]) as unknown as string[],
      poolSize,
      connectTimeoutMs,
    }),
  });
}

let cachedRuntimeDecision: { fingerprint: string; config: ValidatedRuntimeConfig } | null = null;

function computeEnvFingerprint(env: Record<string, string | undefined>): string {
  return JSON.stringify([
    env.AURUM_ENV ?? '',
    env.NODE_ENV ?? '',
    env.DATABASE_DRIVER ?? '',
    env.MYSQL_HOST ?? '',
    env.MYSQL_PORT ?? '',
    env.MYSQL_USER ?? '',
    env.MYSQL_PASSWORD ?? '',
    env.MYSQL_DATABASE ?? '',
    env.MYSQL_PROD_DATABASE ?? '',
    env.AURUM_STAGING_DB_ALLOWLIST ?? '',
    env.MYSQL_POOL_SIZE ?? '',
    env.MYSQL_CONNECT_TIMEOUT_MS ?? '',
  ]);
}

/**
 * Validates and locks in the authoritative runtime configuration at application startup.
 */
export function initializeRuntimeConfig(
  env: Record<string, string | undefined> = process.env
): ValidatedRuntimeConfig {
  const config = validateRuntimeConfig(env);
  cachedRuntimeDecision = {
    fingerprint: computeEnvFingerprint(env),
    config,
  };
  return config;
}

/**
 * Returns the active validated configuration if environment inputs are unchanged,
 * otherwise re-validates strictly (never returning stale decisions after env mutation).
 */
export function getValidatedRuntimeConfig(
  env: Record<string, string | undefined> = process.env
): ValidatedRuntimeConfig {
  const fp = computeEnvFingerprint(env);
  if (cachedRuntimeDecision && cachedRuntimeDecision.fingerprint === fp) {
    return cachedRuntimeDecision.config;
  }
  return validateRuntimeConfig(env);
}

export function clearCachedRuntimeConfigForTests(): void {
  cachedRuntimeDecision = null;
}

/**
 * Returns security posture flags from the authoritative validator, failing closed
 * (protections enabled) if environment variables are missing or inconsistent.
 */
export function getFailClosedSecurityFlags(
  env: Record<string, string | undefined> = process.env
): FailClosedSecurityFlags {
  try {
    const cfg = getValidatedRuntimeConfig(env);
    return {
      isProduction: cfg.isProduction,
      isStaging: cfg.isStaging,
      isProductionLike: cfg.isProductionLike,
      aurumEnv: cfg.aurumEnv,
      nodeEnv: cfg.nodeEnv,
      isValid: true,
    };
  } catch {
    const rawAurum = normalizeToken(env.AURUM_ENV);
    return {
      isProduction: rawAurum === 'production',
      isStaging: rawAurum === 'staging',
      isProductionLike: true,
      aurumEnv: 'invalid',
      nodeEnv: 'invalid',
      isValid: false,
    };
  }
}

/**
 * Resolves the active database driver via the authoritative runtime validator.
 */
export function resolveDatabaseDriverOrThrow(
  env: Record<string, string | undefined> = process.env
): DatabaseDriver {
  return getValidatedRuntimeConfig(env).databaseDriver;
}

/**
 * Returns true when the validated environment represents staging or production.
 */
export function isStagingOrProductionEnv(
  env: Record<string, string | undefined> = process.env
): boolean {
  return getValidatedRuntimeConfig(env).isProductionLike;
}

/**
 * Validates Vite execution mode against the authoritative environment policy.
 * - `serve`: requires full valid runtime configuration.
 * - `build`: validates NODE_ENV and ensures any specified AURUM_ENV is consistent with NODE_ENV.
 */
export function validateViteEnvironment(
  command: 'build' | 'serve',
  env: Record<string, string | undefined> = process.env
): void {
  if (command === 'serve') {
    validateRuntimeConfig(env);
    return;
  }

  const rawNodeEnv = normalizeToken(env.NODE_ENV);
  if (!rawNodeEnv || !VALID_NODE_ENVS.has(rawNodeEnv)) {
    throw new Error(
      `[AURUM-ENV-FATAL] Invalid or missing NODE_ENV '${rawNodeEnv || ''}' during Vite build.`
    );
  }
  const rawAurumEnv = normalizeToken(env.AURUM_ENV);
  if (rawAurumEnv) {
    if (!VALID_AURUM_ENVS.has(rawAurumEnv)) {
      throw new Error(
        `[AURUM-ENV-FATAL] Invalid AURUM_ENV '${rawAurumEnv}' during Vite build.`
      );
    }
    validateRuntimeEnvironmentMatrix(env);
  }
}

/**
 * Builds an explicit Vite allowedHosts array (never wildcard `true`).
 */
export function resolveAllowedHosts(
  env: Record<string, string | undefined>
): string[] {
  const hosts = new Set<string>(DEFAULT_DEV_ALLOWED_HOSTS);

  const addHostToken = (raw: string) => {
    const trimmed = raw.trim().toLowerCase();
    if (!trimmed || trimmed === '*' || /[\s/\\?#]/.test(trimmed)) {
      return;
    }
    hosts.add(trimmed);
  };

  const appUrl = String(env.APP_URL || '').trim();
  if (appUrl) {
    try {
      const parsed = new URL(appUrl);
      if (parsed.hostname) {
        addHostToken(parsed.hostname);
      }
    } catch {
      const bare = appUrl.replace(/^https?:\/\//i, '').split('/')[0].split(':')[0];
      addHostToken(bare);
    }
  }

  const extraHosts = String(env.ALLOWED_HOSTS || '').trim();
  if (extraHosts) {
    for (const token of extraHosts.split(',')) {
      addHostToken(token);
    }
  }

  return Array.from(hosts);
}
