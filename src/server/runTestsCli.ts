import { initSqliteDevDatabase, db } from './db.ts';
import { initializeRuntimeConfig } from './runtimeConfig.ts';
import { runAutomatedTestSuite } from './tests.ts';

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
  try {
    const report = await runAutomatedTestSuite();
    console.log(
      JSON.stringify(
        {
          total: report.total,
          passed: report.passed,
          failed: report.failed,
          notExecuted: report.notExecuted,
          timestamp: report.timestamp,
          isolationVerified: report.isolationVerified,
          translationCompleteness: report.translationCompleteness,
          results: report.results.map((r) => ({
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
    if (report.failed > 0) {
      process.exitCode = 1;
    }
  } finally {
    await db.close().catch(() => {});
  }
}

main().catch((err) => {
  console.error('[AURUM-TEST-CLI] Fatal error:', err);
  process.exit(1);
});
