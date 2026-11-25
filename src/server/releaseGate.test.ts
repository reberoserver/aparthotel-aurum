import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildCombinedTestReport,
  parseTapOutput,
  REQUIRED_WALLET_AUDIT_IDS,
} from './testRunnerHelpers.ts';
import {
  evaluateReleaseGate,
  parseTestRunnerJsonSummary,
} from '../../scripts/release.mjs';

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
      name: 'Live MariaDB 11.4 verification',
      status: 'PASSED' as const,
      passed: true,
      durationMs: 250,
      details: 'Executed V1-V13 + Migrations 014..025 cleanly on live MariaDB 11.4.13-MariaDB',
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
      tests: 4,
      pass: 4,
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
    .replace('ok 3 - AUDIT-03:', 'ok 3 - AUDIT-03:')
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
          name: 'MariaDB',
          status: 'PASSED',
          passed: true,
          durationMs: 1,
          details: 'MariaDB 11.4.13',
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

test('RELGATE-03: evaluateReleaseGate passes only when all required tests and TEST-163 MariaDB pass', () => {
  const report = makePassingCombinedReport();
  const gate = evaluateReleaseGate(report);
  assert.equal(gate.liveMariaDbVerified, true);
  assert.equal(gate.liveMariaDbVersion, '11.4.13-MariaDB');
  assert.equal(gate.notExecuted, 0);
});

test('RELGATE-04: evaluateReleaseGate blocks release on failed, skipped, missing, or NOT_EXECUTED stages (including TEST-163)', () => {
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
  assert.throws(() => evaluateReleaseGate(unexecutedMariaDb), /verification incomplete or failed/i);

  // 2. Forged counters where TEST-163 is missing must still block release
  const missingMariaDb = makePassingCombinedReport();
  missingMariaDb.results = missingMariaDb.results.filter((r) => r.id !== 'TEST-163');
  missingMariaDb.total -= 1;
  missingMariaDb.passed -= 1;
  assert.throws(() => evaluateReleaseGate(missingMariaDb), /TEST-163 was not executed or failed/i);

  // 3. Failed required wallet audit test must block release
  const failedAudit = makePassingCombinedReport();
  const idx05 = failedAudit.results.findIndex((r) => r.id === 'AUDIT-05');
  failedAudit.results[idx05] = { ...failedAudit.results[idx05], status: 'FAILED', passed: false };
  failedAudit.passed -= 1;
  failedAudit.failed += 1;
  failedAudit.walletAuditSummary.failed = 1;
  assert.throws(() => evaluateReleaseGate(failedAudit), /verification incomplete or failed/i);

  // 4. Missing AUDIT-07 must block release even if totals were manipulated
  const missingAudit = makePassingCombinedReport();
  missingAudit.results = missingAudit.results.filter((r) => r.id !== 'AUDIT-07');
  missingAudit.total -= 1;
  missingAudit.passed -= 1;
  assert.throws(() => evaluateReleaseGate(missingAudit), /AUDIT-07/i);

  // 5. Unexpected skip in walletAuditSummary must block release
  const skippedAudit = makePassingCombinedReport();
  skippedAudit.walletAuditSummary.skipped = 1;
  assert.throws(() => evaluateReleaseGate(skippedAudit), /failures, skips, or missing tests/i);
});
