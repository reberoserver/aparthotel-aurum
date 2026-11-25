export type DatabaseDriver = 'mysql' | 'sqlite';

const DEFAULT_DEV_ALLOWED_HOSTS = ['localhost', '127.0.0.1', '::1', '.run.app'] as const;
const VALID_AURUM_ENVS = new Set(['development', 'test', 'staging', 'production']);

/**
 * Resolves the active database driver and fails closed whenever NODE_ENV=production
 * or AURUM_ENV is production/staging (prohibiting explicit sqlite or silent fallback).
 */
export function resolveDatabaseDriverOrThrow(
  env: Record<string, string | undefined>
): DatabaseDriver {
  const nodeEnv = String(env.NODE_ENV || '').trim().toLowerCase();
  const aurumEnv = String(env.AURUM_ENV || '').trim().toLowerCase();
  const explicitDriver = String(env.DATABASE_DRIVER || '').trim().toLowerCase();

  if (explicitDriver && explicitDriver !== 'mysql' && explicitDriver !== 'sqlite') {
    throw new Error(
      `[AURUM-FATAL] Invalid DATABASE_DRIVER '${explicitDriver}'. Expected 'mysql' or 'sqlite'.`
    );
  }

  if (aurumEnv && !VALID_AURUM_ENVS.has(aurumEnv)) {
    throw new Error(
      `[AURUM-FATAL] Invalid AURUM_ENV '${aurumEnv}'. Expected 'development', 'test', 'staging', or 'production'.`
    );
  }

  const isProdOrStaging =
    nodeEnv === 'production' || aurumEnv === 'production' || aurumEnv === 'staging';

  if (isProdOrStaging) {
    if (explicitDriver === 'sqlite') {
      throw new Error(
        `[AURUM-FATAL] REFUSED TO START: DATABASE_DRIVER=sqlite is prohibited in ${aurumEnv || nodeEnv} mode.`
      );
    }
    if (!String(env.MYSQL_DATABASE || '').trim() || !String(env.MYSQL_USER || '').trim()) {
      throw new Error(
        `[AURUM-FATAL] REFUSED TO START: MYSQL_DATABASE and MYSQL_USER are mandatory in ${aurumEnv || nodeEnv} mode; SQLite fallback is prohibited.`
      );
    }
    return 'mysql';
  }

  if (explicitDriver === 'mysql' || explicitDriver === 'sqlite') {
    return explicitDriver;
  }

  return 'sqlite';
}

/**
 * Returns true if the runtime environment represents staging or production.
 */
export function isStagingOrProductionEnv(
  env: Record<string, string | undefined>
): boolean {
  const nodeEnv = String(env.NODE_ENV || '').trim().toLowerCase();
  const aurumEnv = String(env.AURUM_ENV || '').trim().toLowerCase();
  return nodeEnv === 'production' || aurumEnv === 'production' || aurumEnv === 'staging';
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
