import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { initSqliteDevDatabase, db } from './db.ts';
import { initializeRuntimeConfig } from './runtimeConfig.ts';
import { runAutomatedTestSuite } from './tests.ts';

interface CliTestResult {
  id: string;
  category: string;
  name: string;
  status: 'PASSED' | 'FAILED' | 'NOT_EXECUTED';
  passed: boolean;
  durationMs: number;
  details: string;
  error?: string;
}

interface NodeTestTapSummary {
  file: string;
  tests: number;
  pass: number;
  fail: number;
  cancelled: number;
  skipped: number;
  todo: number;
  subtests: CliTestResult[];
}

function runNodeTestSuiteWithTap(
  relativeTestFile: string,
  opts: {
    idPrefix: string;
    category: string;
    requiredIds?: string[];
  }
): NodeTestTapSummary {
  const tsxCliPath = path.resolve(process.cwd(), 'node_modules', 'tsx', 'dist', 'cli.mjs');
  const testFilePath = path.resolve(process.cwd(), relativeTestFile);

  const proc = spawnSync(process.execPath, [tsxCliPath, '--test', '--test-reporter=tap', testFilePath], {
    cwd: process.cwd(),
    env: {
      ...process.env,
      AURUM_ENV: 'test',
      NODE_ENV: 'test',
      DATABASE_DRIVER: 'sqlite',
    },
    encoding: 'utf8',
    maxBuffer: 10 * 1024 * 1024,
  });

  const combinedOutput = `${proc.stdout || ''}\n${proc.stderr || ''}`;
  const readMetric = (name: string): number => {
    const m = new RegExp(`^#\\s+${name}\\s+(\\d+)\\s*$`, 'mi').exec(combinedOutput);
    return m ? Number.parseInt(m[1], 10) : 0;
  };

  const tests = readMetric('tests');
  const pass = readMetric('pass');
  const fail = readMetric('fail');
  const cancelled = readMetric('cancelled');
  const skipped = readMetric('skipped');
  const todo = readMetric('todo');

  const subtests: CliTestResult[] = [];
  const lines = combinedOutput.split(/\r?\n/);
  let idx = 0;

  for (const line of lines) {
    // Capture indented subtests (e.g., AUDIT-01..05) or top-level leaf tests
    const m = /^(\s*)(ok|not ok)\s+\d+\s+-\s+(.+?)(?:\s+#\s+(SKIP|TODO)\b.*)?$/i.exec(line);
    if (!m) continue;
    const indent = m[1] || '';
    const ok = m[2].toLowerCase() === 'ok';
    const title = m[3].trim();
    const directive = m[4] ? m[4].toUpperCase() : null;

    // Skip the outer suite wrapper line when subtests exist (for walletSecurityAudit)
    if (indent === '' && opts.requiredIds && opts.requiredIds.length > 0 && !title.startsWith('AUDIT-')) {
      continue;
    }

    idx += 1;
    const auditIdMatch = /^(AUDIT-\d+)\s*:\s*(.+)$/.exec(title);
    const id = auditIdMatch ? auditIdMatch[1] : `${opts.idPrefix}-${String(idx).padStart(2, '0')}`;
    const name = auditIdMatch ? auditIdMatch[2].trim() : title;
    const passed = ok && !directive && proc.status === 0;

    subtests.push({
      id,
      category: opts.category,
      name,
      status: directive ? 'FAILED' : ok ? 'PASSED' : 'FAILED',
      passed,
      durationMs: 0,
      details: directive
        ? `Test unexpectedly marked ${directive} in ${relativeTestFile}`
        : ok
          ? `Executed via node:test (${relativeTestFile})`
          : `Failed in ${relativeTestFile}`,
      ...(!passed ? { error: directive ? `Unexpected ${directive}` : `Subtest failed (exit=${proc.status})` } : {}),
    });
  }

  if (opts.requiredIds) {
    for (const reqId of opts.requiredIds) {
      if (!subtests.some((s) => s.id === reqId)) {
        subtests.push({
          id: reqId,
          category: opts.category,
          name: `Required audit test ${reqId}`,
          status: 'FAILED',
          passed: false,
          durationMs: 0,
          details: `Required test ${reqId} missing from TAP output of ${relativeTestFile}`,
          error: `Missing required test ${reqId}`,
        });
      }
    }
  }

  if (proc.status !== 0 || tests === 0 || fail > 0 || cancelled > 0 || skipped > 0 || todo > 0 || pass !== tests) {
    if (subtests.length === 0 || subtests.every((s) => s.passed)) {
      subtests.push({
        id: `${opts.idPrefix}-RUNNER`,
        category: opts.category,
        name: `${relativeTestFile} runner integrity`,
        status: 'FAILED',
        passed: false,
        durationMs: 0,
        details: `exit=${proc.status}, tests=${tests}, pass=${pass}, fail=${fail}, skipped=${skipped}, cancelled=${cancelled}, todo=${todo}`,
        error: `Node test suite ${relativeTestFile} failed or had skipped/cancelled/todo tests`,
      });
    }
  }

  return { file: relativeTestFile, tests, pass, fail, cancelled, skipped, todo, subtests };
}

async function main() {
  const rawAurum = String(process.env.AURUM_ENV ?? '').trim().toLowerCase();
  const rawNode = String(process.env.NODE_ENV ?? '').trim().toLowerCase();
  if (rawAurum === 'production' || rawAurum === 'staging' || rawNode === 'production') {
    throw new Error(
      `[AURUM-TEST-CLI] Refused to launch isolated SQLite test suite under protected environment (AURUM_ENV=${rawAurum || 'unset'}, NODE_ENV=${rawNode || 'unset'}).`
    );
  }

  if (!rawAurum) {
    process.env.AURUM_ENV = 'test';
  }
  if (!rawNode || (rawNode === 'development' && process.env.AURUM_ENV === 'test')) {
    process.env.NODE_ENV = 'test';
  }
  if (!String(process.env.DATABASE_DRIVER ?? '').trim()) {
    process.env.DATABASE_DRIVER = 'sqlite';
  }

  initializeRuntimeConfig(process.env);
  await initSqliteDevDatabase();
  let report;
  try {
    report = await runAutomatedTestSuite();
  } finally {
    await db.close().catch(() => {});
  }

  const runtimeCfgSummary = runNodeTestSuiteWithTap('src/server/runtimeConfig.test.ts', {
    idPrefix: 'RTCFG',
    category: 'RUNTIME_CONFIG_SECURITY',
  });
  const walletAuditSummary = runNodeTestSuiteWithTap('src/server/walletSecurityAudit.test.ts', {
    idPrefix: 'AUDIT',
    category: 'WALLET_SECURITY_AUDIT',
    requiredIds: ['AUDIT-01', 'AUDIT-02', 'AUDIT-03', 'AUDIT-04', 'AUDIT-05'],
  });

  const extraResults = [...runtimeCfgSummary.subtests, ...walletAuditSummary.subtests];
  const extraPassed = extraResults.filter((r) => r.status === 'PASSED').length;
  const extraFailed = extraResults.filter((r) => r.status !== 'PASSED').length;

  const combinedTotal = report.total + extraResults.length;
  const combinedPassed = report.passed + extraPassed;
  const combinedFailed = report.failed + extraFailed;
  const combinedResults = [...report.results, ...extraResults];

  console.log(
    JSON.stringify(
      {
        total: combinedTotal,
        passed: combinedPassed,
        failed: combinedFailed,
        notExecuted: report.notExecuted,
        timestamp: report.timestamp,
        isolationVerified: report.isolationVerified,
        translationCompleteness: report.translationCompleteness,
        walletAuditSummary: {
          total: walletAuditSummary.subtests.length,
          passed: walletAuditSummary.subtests.filter((s) => s.status === 'PASSED').length,
          failed: walletAuditSummary.fail + walletAuditSummary.subtests.filter((s) => s.status !== 'PASSED').length,
          skipped: walletAuditSummary.skipped + walletAuditSummary.cancelled + walletAuditSummary.todo,
        },
        runtimeConfigSummary: {
          total: runtimeCfgSummary.subtests.length,
          passed: runtimeCfgSummary.subtests.filter((s) => s.status === 'PASSED').length,
          failed: runtimeCfgSummary.fail + runtimeCfgSummary.subtests.filter((s) => s.status !== 'PASSED').length,
          skipped: runtimeCfgSummary.skipped + runtimeCfgSummary.cancelled + runtimeCfgSummary.todo,
        },
        results: combinedResults.map((r) => ({
          id: r.id,
          category: r.category,
          name: r.name,
          status: r.status,
          passed: r.passed,
          durationMs: r.durationMs,
          details: r.details,
          ...(r.error ? { error: r.error } : {}),
        })),
      },
      null,
      2
    )
  );
  if (combinedFailed > 0) {
    process.exitCode = 1;
  }
}

main().catch((err) => {
  console.error('[AURUM-TEST-CLI] Fatal error:', err);
  process.exit(1);
});
