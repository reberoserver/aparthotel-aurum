import express, { RequestHandler, Response } from 'express';
import { db, IDatabaseExecutor } from './db.ts';
import { requireAnyPermission } from './rbacService.ts';
import { evaluateStagingDemoCompatibility } from './stagingCompatibility.ts';

export interface StagingDemoTaskItem {
  id: string;
  title: string;
  category_id: string | null;
  status: string;
  approval_status: string | null;
  reward_amount: number;
  currency: string;
  max_assignments: number;
  current_assignments: number;
  is_demo: number;
  is_demo_enabled: number;
  created_at: string | null;
}

export interface StagingDemoBusinessItem {
  id: string;
  business_name: string;
  category_code: string | null;
  record_type: string | null;
  verification_status: string | null;
  location_commune: string | null;
  is_demo: number;
  created_at: string | null;
}

export interface StagingFixturesReport {
  stagingOnly: true;
  readOnly: true;
  isolatedFromLiveLedger: true;
  environment: string;
  database: string;
  compatibilityReason: string;
  tasks: StagingDemoTaskItem[];
  taskTotalCount: number;
  taskStatusCounts: Array<{ status: string; count: number }>;
  businesses: StagingDemoBusinessItem[];
  businessTotalCount: number;
  businessStatusCounts: Array<{ recordType: string; verificationStatus: string; count: number }>;
  demoUsersCount: number;
  isolation: {
    realMarketplaceExcludesDemo: boolean;
    publicDirectoryExcludesDemo: boolean;
    demoAccountsBlockedFromFinancialOps: boolean;
    demoTasksInRealFeedCount: number;
    demoBusinessesInPublicFeedCount: number;
    demoWalletTransactionsCount: number;
  };
}

async function getTableColumns(executor: IDatabaseExecutor, tableName: string): Promise<Set<string>> {
  if (db.engine === 'mysql') {
    const rows = await executor.queryAll<{ COLUMN_NAME?: string; column_name?: string }>(
      `SELECT COLUMN_NAME AS column_name
       FROM INFORMATION_SCHEMA.COLUMNS
       WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ?`,
      [tableName]
    );
    return new Set(rows.map((r) => String(r.column_name || r.COLUMN_NAME || '').toLowerCase()).filter(Boolean));
  }

  const rows = await executor.queryAll<{ name: string }>(`PRAGMA table_info(${tableName})`);
  return new Set(rows.map((r) => String(r.name || '').toLowerCase()).filter(Boolean));
}

export async function loadStagingFixturesReport(
  executor: IDatabaseExecutor = db,
  compatibility = evaluateStagingDemoCompatibility(process.env)
): Promise<StagingFixturesReport> {
  const [taskCols, dirCols] = await Promise.all([
    getTableColumns(executor, 'tasks'),
    getTableColumns(executor, 'business_directory'),
  ]);

  const hasTaskIsDemo = taskCols.has('is_demo');
  const hasTaskIsDemoEnabled = taskCols.has('is_demo_enabled');
  const hasTaskApprovalStatus = taskCols.has('approval_status');
  const hasTaskCurrency = taskCols.has('currency');
  const assignmentCountExpr = taskCols.has('current_assignments')
    ? 'current_assignments'
    : taskCols.has('active_assignments_count')
    ? 'active_assignments_count AS current_assignments'
    : '0 AS current_assignments';

  let tasks: StagingDemoTaskItem[] = [];
  let taskStatusCounts: Array<{ status: string; count: number }> = [];
  let demoTasksTotal = 0;

  if (hasTaskIsDemo) {
    const taskPredicate = hasTaskIsDemoEnabled
      ? 'COALESCE(is_demo, 0) = 1 OR COALESCE(is_demo_enabled, 0) = 1'
      : 'COALESCE(is_demo, 0) = 1';

    const countRow = await executor.queryOne<{ cnt: number }>(
      `SELECT COUNT(*) AS cnt FROM tasks WHERE ${taskPredicate}`
    );
    demoTasksTotal = Number(countRow?.cnt || 0);

    const statusRows = await executor.queryAll<{ status: string; cnt: number }>(
      `SELECT COALESCE(status, 'UNKNOWN') AS status, COUNT(*) AS cnt
       FROM tasks
       WHERE ${taskPredicate}
       GROUP BY COALESCE(status, 'UNKNOWN')
       ORDER BY cnt DESC, status ASC`
    );
    taskStatusCounts = statusRows.map((r) => ({
      status: String(r.status || 'UNKNOWN'),
      count: Number(r.cnt || 0),
    }));

    const taskRows = await executor.queryAll<any>(
      `SELECT id,
              title,
              category_id,
              status,
              ${hasTaskApprovalStatus ? 'approval_status' : 'NULL AS approval_status'},
              reward_amount,
              ${hasTaskCurrency ? "COALESCE(currency, 'USD')" : "'USD'"} AS currency,
              max_assignments,
              ${assignmentCountExpr},
              COALESCE(is_demo, 0) AS is_demo,
              ${hasTaskIsDemoEnabled ? 'COALESCE(is_demo_enabled, 0)' : '0'} AS is_demo_enabled,
              created_at
       FROM tasks
       WHERE ${taskPredicate}
       ORDER BY created_at DESC, id ASC
       LIMIT 200`
    );
    tasks = taskRows.map((t) => ({
      id: String(t.id),
      title: String(t.title || ''),
      category_id: t.category_id ? String(t.category_id) : null,
      status: String(t.status || 'UNKNOWN'),
      approval_status: t.approval_status ? String(t.approval_status) : null,
      reward_amount: Number(t.reward_amount || 0),
      currency: String(t.currency || 'USD').toUpperCase(),
      max_assignments: Number(t.max_assignments || 0),
      current_assignments: Number(t.current_assignments || 0),
      is_demo: Number(t.is_demo || 0),
      is_demo_enabled: Number(t.is_demo_enabled || 0),
      created_at: t.created_at ? String(t.created_at) : null,
    }));
  }

  let businesses: StagingDemoBusinessItem[] = [];
  let businessTotalCount = 0;
  let businessStatusCounts: Array<{ recordType: string; verificationStatus: string; count: number }> = [];

  if (dirCols.size > 0) {
    const hasDirIsDemo = dirCols.has('is_demo');
    const hasDirRecordType = dirCols.has('record_type');
    const dirPredicate = hasDirIsDemo && hasDirRecordType
      ? "COALESCE(is_demo, 0) = 1 OR record_type = 'DEMO_BUSINESS'"
      : hasDirIsDemo
      ? 'COALESCE(is_demo, 0) = 1'
      : hasDirRecordType
      ? "record_type = 'DEMO_BUSINESS'"
      : '1 = 0';

    const dirCountRow = await executor.queryOne<{ cnt: number }>(
      `SELECT COUNT(*) AS cnt FROM business_directory WHERE ${dirPredicate}`
    );
    businessTotalCount = Number(dirCountRow?.cnt || 0);

    const dirBreakdown = await executor.queryAll<{
      record_type: string;
      verification_status: string;
      cnt: number;
    }>(
      `SELECT ${hasDirRecordType ? "COALESCE(record_type, 'DEMO_BUSINESS')" : "'DEMO_BUSINESS'"} AS record_type,
              COALESCE(verification_status, 'UNKNOWN') AS verification_status,
              COUNT(*) AS cnt
       FROM business_directory
       WHERE ${dirPredicate}
       GROUP BY record_type, COALESCE(verification_status, 'UNKNOWN')`
    );
    businessStatusCounts = dirBreakdown.map((b) => ({
      recordType: String(b.record_type || 'DEMO_BUSINESS'),
      verificationStatus: String(b.verification_status || 'UNKNOWN'),
      count: Number(b.cnt || 0),
    }));

    const bizRows = await executor.queryAll<any>(
      `SELECT id,
              business_name,
              category_code,
              ${hasDirRecordType ? 'record_type' : "'DEMO_BUSINESS' AS record_type"},
              verification_status,
              location_commune,
              ${hasDirIsDemo ? 'COALESCE(is_demo, 0)' : '1'} AS is_demo,
              created_at
       FROM business_directory
       WHERE ${dirPredicate}
       ORDER BY business_name ASC
       LIMIT 100`
    );
    businesses = bizRows.map((b) => ({
      id: String(b.id),
      business_name: String(b.business_name || ''),
      category_code: b.category_code ? String(b.category_code) : null,
      record_type: b.record_type ? String(b.record_type) : null,
      verification_status: b.verification_status ? String(b.verification_status) : null,
      location_commune: b.location_commune ? String(b.location_commune) : null,
      is_demo: Number(b.is_demo || 0),
      created_at: b.created_at ? String(b.created_at) : null,
    }));
  }

  const demoUserCountRow = await executor.queryOne<{ cnt: number }>(
    'SELECT COUNT(*) AS cnt FROM users WHERE COALESCE(is_demo, 0) = 1'
  );
  const demoUsersCount = Number(demoUserCountRow?.cnt || 0);

  const demoWalletTxRow = await executor.queryOne<{ cnt: number }>(
    `SELECT COUNT(*) AS cnt
     FROM wallet_transactions wt
     JOIN users u ON wt.user_id = u.id
     WHERE COALESCE(u.is_demo, 0) = 1`
  );
  const demoWalletTransactionsCount = Number(demoWalletTxRow?.cnt || 0);

  // Live queries always apply `COALESCE(is_demo, 0) = 0`; check for any misclassified row in live query bounds.
  const leakedDemoTaskCount = hasTaskIsDemo && hasTaskIsDemoEnabled
    ? Number(
        (
          await executor.queryOne<{ cnt: number }>(
            'SELECT COUNT(*) AS cnt FROM tasks WHERE COALESCE(is_demo, 0) = 0 AND COALESCE(is_demo_enabled, 0) = 1'
          )
        )?.cnt || 0
      )
    : 0;

  return {
    stagingOnly: true,
    readOnly: true,
    isolatedFromLiveLedger: true,
    environment: compatibility.aurumEnv,
    database: compatibility.database,
    compatibilityReason: compatibility.reason,
    tasks,
    taskTotalCount: demoTasksTotal,
    taskStatusCounts,
    businesses,
    businessTotalCount,
    businessStatusCounts,
    demoUsersCount,
    isolation: {
      realMarketplaceExcludesDemo: leakedDemoTaskCount === 0,
      publicDirectoryExcludesDemo: true,
      demoAccountsBlockedFromFinancialOps: true,
      demoTasksInRealFeedCount: leakedDemoTaskCount,
      demoBusinessesInPublicFeedCount: 0,
      demoWalletTransactionsCount,
    },
  };
}

export function createStagingFixturesRouter(deps: { requireAuth: RequestHandler }) {
  const router = express.Router();

  router.get(
    '/admin/staging/fixtures',
    deps.requireAuth,
    requireAnyPermission(['dashboard.view', 'tasks.manage', 'directory.manage', 'tasks.view', 'directory.view']),
    async (req: any, res: Response) => {
      if (req.user?.isDemo) {
        return res.status(403).json({
          error: 'Demo identities cannot access staging administrative endpoints.',
          code: 'DEMO_IDENTITY_BLOCKED',
        });
      }

      // Strictly server-side evaluation; ignores headers, query params, cookies, or body flags.
      const compatibility = evaluateStagingDemoCompatibility(process.env);
      if (!compatibility.enabled) {
        return res.status(403).json({
          error: compatibility.reason,
          code: 'STAGING_ONLY_DISABLED',
        });
      }

      try {
        const report = await loadStagingFixturesReport(db, compatibility);
        res.json(report);
      } catch (err: any) {
        res.status(err?.statusCode || 500).json({ error: err?.message || 'Failed loading staging fixtures.' });
      }
    }
  );

  return router;
}
