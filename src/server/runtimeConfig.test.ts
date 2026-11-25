import test from 'node:test';
import assert from 'node:assert/strict';
import {
  isStagingOrProductionEnv,
  resolveAllowedHosts,
  resolveDatabaseDriverOrThrow,
} from './runtimeConfig.ts';

test('resolveDatabaseDriverOrThrow refuses sqlite in production mode', () => {
  assert.throws(
    () =>
      resolveDatabaseDriverOrThrow({
        NODE_ENV: 'production',
        AURUM_ENV: 'production',
        DATABASE_DRIVER: 'sqlite',
        MYSQL_DATABASE: 'aurum_prod',
        MYSQL_USER: 'aurum_user',
      }),
    /prohibited/i
  );
});

test('resolveDatabaseDriverOrThrow refuses missing MySQL config in production or staging', () => {
  assert.throws(
    () =>
      resolveDatabaseDriverOrThrow({
        NODE_ENV: 'production',
        AURUM_ENV: 'production',
      }),
    /SQLite fallback is prohibited/i
  );

  assert.throws(
    () =>
      resolveDatabaseDriverOrThrow({
        NODE_ENV: 'development',
        AURUM_ENV: 'staging',
        MYSQL_DATABASE: 'aurum_staged',
      }),
    /SQLite fallback is prohibited/i
  );
});

test('resolveDatabaseDriverOrThrow resolves mysql when valid production/staging config exists', () => {
  assert.equal(
    resolveDatabaseDriverOrThrow({
      NODE_ENV: 'production',
      AURUM_ENV: 'production',
      MYSQL_DATABASE: 'aurum_prod',
      MYSQL_USER: 'aurum_user',
    }),
    'mysql'
  );
  assert.equal(
    resolveDatabaseDriverOrThrow({
      AURUM_ENV: 'staging',
      MYSQL_DATABASE: 'aurum_staged',
      MYSQL_USER: 'aurum_user',
    }),
    'mysql'
  );
});

test('resolveDatabaseDriverOrThrow defaults to sqlite in local dev and honors explicit driver', () => {
  assert.equal(resolveDatabaseDriverOrThrow({ NODE_ENV: 'development' }), 'sqlite');
  assert.equal(resolveDatabaseDriverOrThrow({ NODE_ENV: 'development', DATABASE_DRIVER: 'mysql' }), 'mysql');
  assert.throws(
    () => resolveDatabaseDriverOrThrow({ NODE_ENV: 'development', DATABASE_DRIVER: 'postgres' }),
    /Invalid DATABASE_DRIVER/i
  );
});

test('isStagingOrProductionEnv detects NODE_ENV=production or AURUM_ENV=staging|production', () => {
  assert.equal(isStagingOrProductionEnv({ NODE_ENV: 'production' }), true);
  assert.equal(isStagingOrProductionEnv({ NODE_ENV: 'development', AURUM_ENV: 'staging' }), true);
  assert.equal(isStagingOrProductionEnv({ NODE_ENV: 'development', AURUM_ENV: 'development' }), false);
});

test('resolveAllowedHosts preserves safe defaults, parses APP_URL & ALLOWED_HOSTS, and excludes wildcards', () => {
  const hosts = resolveAllowedHosts({
    APP_URL: 'https://preview.example.com:8443/path',
    ALLOWED_HOSTS: '*, admin.local , .aurum.internal, bad host',
  });
  assert.ok(hosts.includes('localhost'));
  assert.ok(hosts.includes('127.0.0.1'));
  assert.ok(hosts.includes('::1'));
  assert.ok(hosts.includes('.run.app'));
  assert.ok(hosts.includes('preview.example.com'));
  assert.ok(hosts.includes('admin.local'));
  assert.ok(hosts.includes('.aurum.internal'));
  assert.ok(!hosts.includes('*'));
  assert.ok(!hosts.includes('bad host'));
});
