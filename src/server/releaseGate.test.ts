import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildCombinedTestReport,
  parseTapOutput,
  REQUIRED_WALLET_AUDIT_IDS,
} from './testRunnerHelpers.ts';
import {
  evaluateReleaseGate,
  isExactMariaDb11413Version,
  parseMariadb025Report,
  parseTestRunnerJsonSummary,
} from '../../scripts/release.mjs';
import {
  MariaDbDisposableConfigError,
  validateDisposableMariaDbConfig,
} from '../../scripts/verifyMariadb025Hardening.ts';

function makePassingTapOutput(auditIds: readonly string[] = REQUIRED_WALLET_AUDIT_IDS): string {
  const lines = [
    'TAP version 14',
    '# Subtest: AURUM Phase 4 Wallet Security Audit — Concurrency, Validation & Auditability',
    ...auditIds.map((id, idx) => `    ok ${idx + 1} - ${id}: Verified scenario ${idx + 1}`),
    `    1..${auditIds.length}`,
    'ok 1 - AURUM Phase 4 Wallet Security Audit — Concurrency, Validation & Auditability',
    '1..1',
    '# tests 1',
    '# suites 0',
    '# pass 1',
    '# fail 0',
    '# cancelled 0',
    '# skipped 0',
    '# todo 0',
  ];
  return lines.join('\n');
}

function makePassingMariadb025Report() {
  return {
    overallStatus: 'PASSED',
    targetMigration: '2026.11.25_v25_wallet_hardening_idempotency_and_reversal_proof',
    migrationOrderVerified: 25,
    cleanupVerified: true,
    serverVersion: '11.4.13-MariaDB-ubu2404',
    createdDatabases: ['aurum_p3_fresh_1', 'aurum_p3_upgrade_1', 'aurum_p3_interrupt_1'],
    droppedDatabases: ['aurum_p3_fresh_1', 'aurum_p3_upgrade_1', 'aurum_p3_interrupt_1'],
    findings: [] as string[],
    testA_freshInstall: {
      status: 'PASSED',
      appliedCount: 25,
      statementsExecuted: 120,
      wdrStatusColumnType: 'varchar(48)',
      checksumVerified: true,
    },
    testB_existingUpgrade: {
      status: 'PASSED',
      pre025RecordsPreserved: true,
      preservedWalletCount: 1,
      preservedTransactionCount: 2,
      checksumVerified: true,
    },
    testC_interruptedRecovery: {
      status: 'PASSED',
      failedAtStatement: 5,
      haltedWithoutResumeFlag: true,
      recoveredWithAllowPartialResume: true,
      checksumVerified: true,
    },
    testD_repeatedAndChecksum: {
      status: 'PASSED',
      repeatNoOp: true,
      mismatchHalted: true,
    },
    testE_mariadbBehavior: {
      status: 'PASSED',
      strictSqlMode: 'STRICT_TRANS_TABLES,ERROR_FOR_DIVISION_BY_ZERO,NO_AUTO_CREATE_USER,NO_ENGINE_SUBSTITUTION',
      reversalReconciliationStatusSupported: true,
      wdrStatusColumnType: 'varchar(48)',
    },
    testF_dataIntegrity: {
      status: 'PASSED',
      duplicateRaceLedgerRows: 1,
      rollbackCleanedIdempotencyRow: true,
      walletInvariantBalanced: true,
    },
  };
}

function makePassingCombinedReport() {
  const runtimeSubtests = Array.from({ length: 16 }, (_, idx) => ({
    id: `RTCFG-${String(idx + 1).padStart(2, '0')}`,
    category: 'RUNTIME_CONFIG_SECURITY',
    name: `Runtime config invariant ${idx + 1}`,
    status: 'PASSED' as const,
    passed: true,
    durationMs: 1,
    details: 'ok',
  }));
  const auditSubtests = REQUIRED_WALLET_AUDIT_IDS.map((id) => ({
    id,
    category: 'WALLET_SECURITY_AUDIT',
    name: `Wallet audit ${id}`,
    status: 'PASSED' as const,
    passed: true,
    durationMs: 5,
    details: 'ok',
  }));
  const baseResults = [
    {
      id: 'TEST-163',
      category: 'DB_MIGRATIONS',
      name: 'Live MariaDB 11.4.13 Migrations 014–025 Execution, V25 Hardening, Checksums, Foreign Keys & Idempotency Verified',
      status: 'PASSED' as const,
      passed: true,
      durationMs: 250,
      details: 'Executed V1-V13 + Migrations 014..025 cleanly on live MariaDB 11.4.13-MariaDB (aurum_m25_it_1); 25/25 checksums MATCH, V25 status/events VARCHAR(48) verified.',
    },
    {
      id: 'TEST-164',
      category: 'DB_MIGRATIONS',
      name: 'Checksums verified',
      status: 'PASSED' as const,
      passed: true,
      durationMs: 10,
      details: 'ok',
    },
  ];

  return buildCombinedTestReport({
    baseReport: {
      total: baseResults.length,
      passed: baseResults.length,
      failed: 0,
      notExecuted: 0,
      timestamp: new Date().toISOString(),
      isolationVerified: true,
      results: baseResults,
    },
    runtimeCfgSummary: {
      file: 'src/server/runtimeConfig.test.ts',
      tests: 16,
      pass: 16,
      fail: 0,
      cancelled: 0,
      skipped: 0,
      todo: 0,
      subtests: runtimeSubtests,
    },
    walletAuditSummary: {
      file: 'src/server/walletSecurityAudit.test.ts',
      tests: 1,
      pass: 1,
      fail: 0,
      cancelled: 0,
      skipped: 0,
      todo: 0,
      subtests: auditSubtests,
    },
    releaseGateSummary: {
      file: 'src/server/releaseGate.test.ts',
      tests: 6,
      pass: 6,
      fail: 0,
      cancelled: 0,
      skipped: 0,
      todo: 0,
      subtests: [
        {
          id: 'RELGATE-01',
          category: 'RELEASE_PIPELINE_VERIFICATION',
          name: 'Gate summary self check',
          status: 'PASSED',
          passed: true,
          durationMs: 1,
          details: 'ok',
        },
      ],
    },
  });
}

test('RELGATE-01: parseTapOutput recognizes all required AUDIT tests and rejects skipped, failed, and missing tests', () => {
  const okSummary = parseTapOutput(makePassingTapOutput(), {
    file: 'src/server/walletSecurityAudit.test.ts',
    exitStatus: 0,
    idPrefix: 'AUDIT',
    category: 'WALLET_SECURITY_AUDIT',
    requiredIds: REQUIRED_WALLET_AUDIT_IDS,
  });
  assert.equal(okSummary.subtests.length, REQUIRED_WALLET_AUDIT_IDS.length);
  assert.ok(okSummary.subtests.every((s) => s.status === 'PASSED' && s.passed));

  const skippedTap = makePassingTapOutput()
    .replace('Verified scenario 3', 'Verified scenario 3 # SKIP incompatible runtime')
    .replace('# pass 1', '# pass 0')
    .replace('# skipped 0', '# skipped 1');
  const skippedSummary = parseTapOutput(skippedTap, {
    file: 'src/server/walletSecurityAudit.test.ts',
    exitStatus: 0,
    idPrefix: 'AUDIT',
    category: 'WALLET_SECURITY_AUDIT',
    requiredIds: REQUIRED_WALLET_AUDIT_IDS,
  });
  assert.equal(skippedSummary.skipped, 1);
  assert.equal(skippedSummary.subtests.find((s) => s.id === 'AUDIT-03')?.status, 'FAILED');

  const missingSummary = parseTapOutput(makePassingTapOutput(REQUIRED_WALLET_AUDIT_IDS.slice(0, 5)), {
    file: 'src/server/walletSecurityAudit.test.ts',
    exitStatus: 0,
    idPrefix: 'AUDIT',
    category: 'WALLET_SECURITY_AUDIT',
    requiredIds: REQUIRED_WALLET_AUDIT_IDS,
  });
  assert.equal(missingSummary.subtests.find((s) => s.id === 'AUDIT-06')?.status, 'FAILED');
  assert.equal(missingSummary.subtests.find((s) => s.id === 'AUDIT-07')?.status, 'FAILED');

  const failedSummary = parseTapOutput(
    makePassingTapOutput()
      .replace('ok 2 - AUDIT-02:', 'not ok 2 - AUDIT-02:')
      .replace('# pass 1', '# pass 0')
      .replace('# fail 0', '# fail 1'),
    {
      file: 'src/server/walletSecurityAudit.test.ts',
      exitStatus: 1,
      idPrefix: 'AUDIT',
      category: 'WALLET_SECURITY_AUDIT',
      requiredIds: REQUIRED_WALLET_AUDIT_IDS,
    }
  );
  assert.equal(failedSummary.fail, 1);
  assert.equal(failedSummary.subtests.find((s) => s.id === 'AUDIT-02')?.status, 'FAILED');
});

test('RELGATE-02: buildCombinedTestReport computes accurate un-double-counted JSON summaries', () => {
  const report = makePassingCombinedReport();
  assert.equal(report.total, 26);
  assert.equal(report.passed, 26);
  assert.equal(report.failed, 0);
  assert.equal(report.notExecuted, 0);
  assert.equal(report.walletAuditSummary.total, 7);
  assert.equal(report.walletAuditSummary.passed, 7);
  assert.equal(report.walletAuditSummary.failed, 0);

  const rawWithBanner = `[AURUM-BOOT] Initializing...\n${JSON.stringify(report, null, 2)}\n`;
  const parsed = parseTestRunnerJsonSummary(rawWithBanner);
  assert.equal(parsed.total, 26);

  const oneFailure = buildCombinedTestReport({
    baseReport: {
      total: 1,
      passed: 1,
      failed: 0,
      notExecuted: 0,
      timestamp: new Date().toISOString(),
      isolationVerified: true,
      results: [
        {
          id: 'TEST-163',
          category: 'DB_MIGRATIONS',
          name: 'Live MariaDB 11.4.13 Migrations 014–025 Execution',
          status: 'PASSED',
          passed: true,
          durationMs: 1,
          details: 'Migrations 014..025 cleanly on MariaDB 11.4.13-MariaDB',
        },
      ],
    },
    runtimeCfgSummary: {
      file: 'rt',
      tests: 1,
      pass: 1,
      fail: 0,
      cancelled: 0,
      skipped: 0,
      todo: 0,
      subtests: [{ id: 'RTCFG-01', category: 'RT', name: 'ok', status: 'PASSED', passed: true, durationMs: 1, details: 'ok' }],
    },
    walletAuditSummary: {
      file: 'wa',
      tests: 1,
      pass: 0,
      fail: 1,
      cancelled: 0,
      skipped: 0,
      todo: 0,
      subtests: [{ id: 'AUDIT-01', category: 'WA', name: 'fail', status: 'FAILED', passed: false, durationMs: 1, details: 'bad', error: 'err' }],
    },
    releaseGateSummary: { file: 'rg', tests: 0, pass: 0, fail: 0, cancelled: 0, skipped: 0, todo: 0, subtests: [] },
  });
  assert.equal(oneFailure.walletAuditSummary.failed, 1);
  assert.equal(oneFailure.failed, 1);
});

test('RELGATE-03: evaluateReleaseGate passes only when all required tests, TEST-163 V25, and Migration 025 MariaDB 11.4.13 verifier pass', () => {
  const report = makePassingCombinedReport();
  const m25 = makePassingMariadb025Report();
  const gate = evaluateReleaseGate(report, m25);
  assert.equal(gate.liveMariaDbVerified, true);
  assert.equal(gate.liveMariaDbVersion, '11.4.13-MariaDB-ubu2404');
  assert.equal(gate.migration025Verification.overallStatus, 'PASSED');
  assert.equal(gate.migration025Verification.cleanupVerified, true);
  assert.equal(gate.notExecuted, 0);
  assert.equal(isExactMariaDb11413Version('11.4.13-MariaDB'), true);
  assert.equal(isExactMariaDb11413Version('11.4.130-MariaDB'), false);
  assert.equal(isExactMariaDb11413Version('10.11.8-MariaDB'), false);
  assert.equal(isExactMariaDb11413Version('8.0.36'), false);
});

test('RELGATE-04: evaluateReleaseGate blocks release on failed, skipped, missing, or NOT_EXECUTED audit/TEST-163 stages', () => {
  const m25 = makePassingMariadb025Report();

  // 1. TEST-163 NOT_EXECUTED must block release
  const unexecutedMariaDb = makePassingCombinedReport();
  unexecutedMariaDb.notExecuted = 1;
  unexecutedMariaDb.passed -= 1;
  unexecutedMariaDb.results[0] = {
    ...unexecutedMariaDb.results[0],
    status: 'NOT_EXECUTED',
    passed: false,
    details: 'AURUM_MARIADB_TEST_HOST not configured',
  };
  assert.throws(() => evaluateReleaseGate(unexecutedMariaDb, m25), /verification incomplete or failed/i);

  // 2. Forged counters where TEST-163 is missing must still block release
  const missingMariaDb = makePassingCombinedReport();
  missingMariaDb.results = missingMariaDb.results.filter((r) => r.id !== 'TEST-163');
  missingMariaDb.total -= 1;
  missingMariaDb.passed -= 1;
  assert.throws(() => evaluateReleaseGate(missingMariaDb, m25), /TEST-163 was not executed or failed/i);

  // 3. Failed required wallet audit test must block release
  const failedAudit = makePassingCombinedReport();
  const idx05 = failedAudit.results.findIndex((r) => r.id === 'AUDIT-05');
  failedAudit.results[idx05] = { ...failedAudit.results[idx05], status: 'FAILED', passed: false };
  failedAudit.passed -= 1;
  failedAudit.failed += 1;
  failedAudit.walletAuditSummary.failed = 1;
  assert.throws(() => evaluateReleaseGate(failedAudit, m25), /verification incomplete or failed/i);

  // 4. Missing AUDIT-07 must block release even if totals were manipulated
  const missingAudit = makePassingCombinedReport();
  missingAudit.results = missingAudit.results.filter((r) => r.id !== 'AUDIT-07');
  missingAudit.total -= 1;
  missingAudit.passed -= 1;
  assert.throws(() => evaluateReleaseGate(missingAudit, m25), /AUDIT-07/i);

  // 5. Unexpected skip in walletAuditSummary must block release
  const skippedAudit = makePassingCombinedReport();
  skippedAudit.walletAuditSummary.skipped = 1;
  assert.throws(() => evaluateReleaseGate(skippedAudit, m25), /failures, skips, or missing tests/i);
});

test('RELGATE-05: evaluateReleaseGate rejects V22-only TEST-163, missing/failed/skipped Migration 025 results, and wrong MariaDB versions', () => {
  // 1. TEST-163 covering only V22 (must NOT satisfy Migration 025 gate)
  const v22OnlyReport = makePassingCombinedReport();
  v22OnlyReport.results[0] = {
    ...v22OnlyReport.results[0],
    name: 'Live MariaDB 11.4 Migrations 014 & 015 Execution, Checksums, Foreign Keys & Idempotency Verified',
    details: 'Executed V1-V13 + Migrations 014..022 cleanly on live MariaDB 11.4.13-MariaDB (aurum_m14_it_1); 22/22 checksums MATCH.',
  };
  assert.throws(
    () => evaluateReleaseGate(v22OnlyReport, makePassingMariadb025Report()),
    /TEST-163 result does not verify Migration 025/i
  );

  // 2. Missing Migration 025 verification result
  assert.throws(
    () => evaluateReleaseGate(makePassingCombinedReport(), undefined),
    /missing Migration 025 MariaDB 11\.4\.13 verification result/i
  );

  // 3. Failed Migration 025 MariaDB test (overall FAILED and sub-check failure / cleanup failure)
  const failedM25 = makePassingMariadb025Report();
  failedM25.overallStatus = 'FAILED';
  failedM25.findings = ['wallet_withdrawal_requests.status overflow errno=1406'];
  assert.throws(
    () => evaluateReleaseGate(makePassingCombinedReport(), failedM25),
    /Migration 025 MariaDB verifier failed/i
  );

  const partialSubFail = makePassingMariadb025Report();
  partialSubFail.testB_existingUpgrade.pre025RecordsPreserved = false;
  assert.throws(
    () => evaluateReleaseGate(makePassingCombinedReport(), partialSubFail),
    /testB_existingUpgrade/i
  );

  const dirtyCleanup = makePassingMariadb025Report();
  dirtyCleanup.droppedDatabases = ['aurum_p3_fresh_1'];
  assert.throws(
    () => evaluateReleaseGate(makePassingCombinedReport(), dirtyCleanup),
    /disposable MariaDB database cleanup verification failed/i
  );

  // 4. Skipped or unexecuted Migration 025 verification (including exit=2 missing creds parsed from subprocess)
  const blockedM25 = parseMariadb025Report(
    '[MARIADB-025-BLOCKED] Missing disposable MariaDB test credentials',
    2
  );
  assert.equal(blockedM25.overallStatus, 'NOT_EXECUTED');
  assert.throws(
    () => evaluateReleaseGate(makePassingCombinedReport(), blockedM25),
    /not executed, blocked, or skipped/i
  );

  const skippedM25 = { ...makePassingMariadb025Report(), status: 'SKIPPED' };
  assert.throws(
    () => evaluateReleaseGate(makePassingCombinedReport(), skippedM25),
    /not executed, blocked, or skipped/i
  );

  // 5. Incorrect MariaDB version (e.g., 10.11.8-MariaDB, 11.4.2-MariaDB, or MySQL 8.0.36)
  for (const badVer of ['10.11.8-MariaDB', '11.4.2-MariaDB', '8.0.36']) {
    const wrongVerM25 = makePassingMariadb025Report();
    wrongVerM25.serverVersion = badVer;
    assert.throws(
      () => evaluateReleaseGate(makePassingCombinedReport(), wrongVerM25),
      /incorrect database version/i
    );

    const wrongVerTest163 = makePassingCombinedReport();
    wrongVerTest163.results[0].details = `Executed V1-V13 + Migrations 014..025 cleanly on live MariaDB ${badVer}`;
    assert.throws(
      () => evaluateReleaseGate(wrongVerTest163, makePassingMariadb025Report()),
      /TEST-163 must verify MariaDB 11\.4\.13/i
    );
  }
});

test('RELGATE-06: verifyMariadb025Hardening config guard refuses production/staging databases, hosts, and users', () => {
  const baseEnv = {
    AURUM_ENV: 'test',
    NODE_ENV: 'test',
    AURUM_MARIADB_TEST_HOST: '127.0.0.1',
    AURUM_MARIADB_TEST_PORT: '3306',
    AURUM_MARIADB_TEST_USER: 'aurum_test_runner',
    AURUM_MARIADB_TEST_PASSWORD: 'test-only-password',
  };

  assert.deepEqual(validateDisposableMariaDbConfig(['--confirm-disposable'], baseEnv), {
    host: '127.0.0.1',
    port: 3306,
    user: 'aurum_test_runner',
    password: 'test-only-password',
  });

  // Blocks missing flag or missing credentials with exit code 2
  assert.throws(
    () => validateDisposableMariaDbConfig([], baseEnv),
    (err: unknown) => err instanceof MariaDbDisposableConfigError && err.exitCode === 2
  );
  assert.throws(
    () => validateDisposableMariaDbConfig(['--confirm-disposable'], { AURUM_ENV: 'test', NODE_ENV: 'test' }),
    (err: unknown) => err instanceof MariaDbDisposableConfigError && err.exitCode === 2
  );

  // Blocks production & staging databases, hosts, users, and runtime modes with exit code 3
  for (const unsafeEnv of [
    { ...baseEnv, MYSQL_DATABASE: 'newsycpt_paid' },
    { ...baseEnv, MYSQL_DATABASE: 'newsycpt_paidstaged' },
    { ...baseEnv, AURUM_MARIADB_TEST_DATABASE: 'newsycpt_paidstaged' },
    { ...baseEnv, AURUM_MARIADB_TEST_HOST: 'staging.aparthotel-aurum.com' },
    { ...baseEnv, AURUM_MARIADB_TEST_USER: 'newsycpt_admin' },
    { ...baseEnv, AURUM_MARIADB_TEST_USER: 'root' },
    { ...baseEnv, AURUM_ENV: 'production', NODE_ENV: 'production' },
    { ...baseEnv, AURUM_ENV: 'staging', NODE_ENV: 'production' },
  ]) {
    assert.throws(
      () => validateDisposableMariaDbConfig(['--confirm-disposable'], unsafeEnv),
      (err: unknown) => err instanceof MariaDbDisposableConfigError && err.exitCode === 3
    );
  }
});

