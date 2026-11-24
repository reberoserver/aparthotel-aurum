import { initSqliteDevDatabase, db } from './db.ts';
import { runAutomatedTestSuite } from './tests.ts';

async function main() {
  await initSqliteDevDatabase(undefined, true);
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
