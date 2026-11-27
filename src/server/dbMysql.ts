/**
 * AURUM — MySQL 8 Production Database Layer (Phase 3)
 *
 * Implements:
 * - MySQL 8.0+ / InnoDB storage engine
 * - utf8mb4 / utf8mb4_unicode_ci character collation
 * - Parameterized query execution to prevent SQL injection
 * - Connection pooling with health-check and auto-reconnect
 * - ACID transactions with row-level locking (SELECT ... FOR UPDATE)
 * - Foreign key constraints and cascading rules
 * - Controlled and versioned schema migrations via `schema_migrations`
 * - Production startup assertions (zero silent SQLite fallback in production)
 */

import mysql, { Pool, PoolConnection } from 'mysql2/promise';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { MysqlAdapter, setDatabaseClient } from './db.ts';
import {
  getValidatedRuntimeConfig,
  validateRuntimeConfig,
  type ValidatedRuntimeConfig,
} from './runtimeConfig.ts';
import {
  assertSafeV24BackupSourceConfig,
  executeV24RecoveryFromBackup,
  inspectV24ArchiveState,
  planV24RecoveryFromBackup,
  recoverAndCertifyV24Archive,
  V24ArchiveError,
  V24_MIGRATION_VERSION,
  type V24ArchiveClassification,
  type V24ArchiveConflict,
  type V24ArchiveInspectionReport,
  type V24ArchiveRecoveryResult,
  type V24BackupRecoveryApplyResult,
  type V24BackupRecoveryPlan,
} from './v24ReferralArchive.ts';

export {
  V24ArchiveError,
  V24_MIGRATION_VERSION,
  type V24ArchiveClassification,
  type V24ArchiveConflict,
  type V24ArchiveInspectionReport,
  type V24ArchiveRecoveryResult,
  type V24BackupRecoveryApplyResult,
  type V24BackupRecoveryPlan,
};

export interface MysqlConfig {
  host: string;
  port: number;
  user: string;
  password?: string;
  database: string;
  connectionLimit: number;
  connectTimeout: number;
  ssl?: any;
}

export interface MigrationPlanStep {
  order: number;
  version: string;
  name: string;
  relativeParts: string[];
  required: boolean;
}

export interface MigrationChecksumMismatch {
  version: string;
  file: string;
  recordedChecksum: string;
  currentChecksum: string;
}

export interface MigrationVerificationItem {
  order: number;
  version: string;
  name: string;
  file: string;
  fileExists: boolean;
  currentChecksum: string | null;
  applied: boolean;
  recordedAt: string | null;
  recordedChecksum: string | null;
  checksumStatus: 'MATCH' | 'MISMATCH' | 'MISSING_RECORDED_CHECKSUM' | 'PENDING' | 'FILE_MISSING';
}

export interface PartialMigrationRun {
  version: string;
  name: string;
  status: 'IN_PROGRESS' | 'FAILED';
  statementsExecuted: number;
  totalStatements: number;
  lastStatementIndex: number;
  errorMessage: string | null;
  startedAt: string | null;
  updatedAt: string | null;
}

export interface ManifestChecksumMismatch {
  version: string;
  file: string;
  manifestChecksum: string;
  currentChecksum: string;
}

export interface MigrationVerificationResult {
  schemaMigrationsTableExists: boolean;
  schemaMigrationRunsTableExists: boolean;
  totalMigrations: number;
  appliedCount: number;
  pendingVersions: string[];
  checksumMismatches: MigrationChecksumMismatch[];
  manifestCheckVerified: boolean;
  manifestChecksumMismatches: ManifestChecksumMismatch[];
  missingFiles: string[];
  partialMigrations: PartialMigrationRun[];
  items: MigrationVerificationItem[];
  isUpToDate: boolean;
  canSafelyMigrate: boolean;
  latestTargetVersion: string;
  v24ArchiveStatus?: V24ArchiveInspectionReport;
}

export interface MigrationRunResult {
  success: boolean;
  dryRun: boolean;
  version: string;
  appliedVersions: string[];
  statementsExecuted: number;
  alreadyApplied: boolean;
  verification: MigrationVerificationResult;
}

export interface MigrationFailureDetails {
  failedVersion: string;
  migrationName: string;
  migrationFile: string;
  statementIndex: number;
  totalStatements: number;
  statementPreview: string;
  committedPriorStatementsCount: number;
  appliedVersionsBeforeFailure: string[];
  checksum: string;
  recordedInSchemaMigrations: false;
  implicitDdlCommitWarning: string;
  sqlError: string;
  sqlCode?: string;
  sqlErrno?: number;
}

export class MigrationExecutionError extends Error {
  public readonly details: MigrationFailureDetails;

  constructor(details: MigrationFailureDetails) {
    super(
      `[AURUM-MIGRATION-FAILED] Migration ${details.failedVersion} (${details.migrationFile}) failed at statement ${details.statementIndex}/${details.totalStatements}: ${details.sqlError}`
    );
    this.name = 'MigrationExecutionError';
    this.details = details;
  }
}

export interface MysqlDatabaseOptions {
  env?: Record<string, string | undefined>;
  poolFactory?: (options: mysql.PoolOptions) => Pool;
}

export class MysqlDatabase {
  private pool: Pool | null = null;
  private overrides?: Partial<MysqlConfig>;
  private options?: MysqlDatabaseOptions;
  private isConnected = false;
  private adapter: MysqlAdapter | null = null;
  private certifiedV24Connections = new WeakMap<
    object,
    { report: V24ArchiveInspectionReport; certifiedAt: number }
  >();

  constructor(config?: Partial<MysqlConfig>, options?: MysqlDatabaseOptions) {
    this.overrides = config;
    this.options = options;
  }

  private getEffectiveEnv(): Record<string, string | undefined> {
    const baseEnv = this.options?.env || process.env;
    if (!this.overrides) {
      return baseEnv;
    }

    const effective: Record<string, string | undefined> = { ...baseEnv };
    if (this.overrides.host !== undefined) effective.MYSQL_HOST = this.overrides.host;
    if (this.overrides.port !== undefined) effective.MYSQL_PORT = String(this.overrides.port);
    if (this.overrides.user !== undefined) effective.MYSQL_USER = this.overrides.user;
    if (this.overrides.password !== undefined) effective.MYSQL_PASSWORD = this.overrides.password;
    if (this.overrides.database !== undefined) effective.MYSQL_DATABASE = this.overrides.database;
    if (this.overrides.connectionLimit !== undefined) {
      effective.MYSQL_POOL_SIZE = String(this.overrides.connectionLimit);
    }
    if (this.overrides.connectTimeout !== undefined) {
      effective.MYSQL_CONNECT_TIMEOUT_MS = String(this.overrides.connectTimeout);
    }

    // Disposable CLI/integration verifiers construct MysqlDatabase with an explicit non-prod
    // database target when DATABASE_DRIVER/AURUM_ENV are unset in a standalone test shell.
    const rawAurum = String(effective.AURUM_ENV ?? '').trim().toLowerCase();
    const rawNode = String(effective.NODE_ENV ?? '').trim().toLowerCase();
    const isProtectedExplicit =
      rawAurum === 'production' ||
      rawAurum === 'staging' ||
      rawNode === 'production';

    if (this.overrides.database && !isProtectedExplicit) {
      if (!rawAurum) {
        effective.AURUM_ENV = 'test';
      }
      if (!rawNode || (rawNode === 'development' && effective.AURUM_ENV === 'test')) {
        effective.NODE_ENV = 'test';
      }
      if (effective.AURUM_ENV === 'test' || effective.AURUM_ENV === 'development') {
        effective.DATABASE_DRIVER = 'mysql';
      }
    }

    return effective;
  }

  public validateBeforeConnect(): ValidatedRuntimeConfig {
    const effectiveEnv = this.getEffectiveEnv();
    const validated = this.options?.env
      ? validateRuntimeConfig(effectiveEnv)
      : getValidatedRuntimeConfig(effectiveEnv);

    if (validated.databaseDriver !== 'mysql') {
      throw new Error(
        `[AURUM-DB-GUARD] Refusing MySQL/MariaDB connection: resolved DATABASE_DRIVER is '${validated.databaseDriver}', expected 'mysql'.`
      );
    }
    return validated;
  }

  private getConfigFromValidated(validated: ValidatedRuntimeConfig): MysqlConfig {
    return {
      host: validated.mysql.host,
      port: validated.mysql.port,
      user: validated.mysql.user,
      password: validated.mysql.password,
      database: validated.mysql.database,
      connectionLimit: validated.mysql.poolSize,
      connectTimeout: validated.mysql.connectTimeoutMs,
    };
  }

  public async connect(): Promise<boolean> {
    // Authoritative environment and database-target guard MUST execute before any pool/socket opens.
    const validated = this.validateBeforeConnect();
    const cfg = this.getConfigFromValidated(validated);
    const createPoolFn = this.options?.poolFactory || mysql.createPool;

    try {
      this.pool = createPoolFn({
        host: cfg.host,
        port: cfg.port,
        user: cfg.user,
        password: cfg.password,
        database: cfg.database,
        waitForConnections: true,
        connectionLimit: cfg.connectionLimit,
        queueLimit: 0,
        charset: 'UTF8MB4_UNICODE_CI',
        // Retained for existing DECIMAL numeric callers; V24 historical BIGINT columns are read via
        // SQL `CAST(... AS CHAR)` and written as validated decimal strings so 64-bit integers never
        // pass through JS Number() or lose precision.
        decimalNumbers: true,
        connectTimeout: cfg.connectTimeout,
        timezone: 'Z',
      });

      this.pool.on('connection', (connection: any) => {
        connection.query("SET NAMES utf8mb4 COLLATE utf8mb4_unicode_ci, time_zone = '+00:00'");
      });

      // Verify connection with authoritative health query
      await this.pool.query('SELECT 1 AS health_check, UTC_TIMESTAMP() AS utc_now');
      this.isConnected = true;
      this.adapter = new MysqlAdapter(this.pool);
      // Register global async database adapter
      setDatabaseClient(this.adapter);

      console.log(
        `[AURUM-MYSQL] Connected successfully to MySQL/MariaDB (${validated.aurumEnv.toUpperCase()}) on ${cfg.host}:${cfg.port}/${cfg.database}`
      );
      return true;
    } catch (err: any) {
      this.isConnected = false;
      if (this.pool) {
        await this.pool.end().catch(() => {});
        this.pool = null;
      }
      const msg = `MySQL connection failed on ${cfg.host}:${cfg.port}/${cfg.database}: ${err.message}`;
      console.error(`[AURUM-FATAL] ${msg}`);
      throw new Error(
        `[AURUM-FATAL] Refused to fall back to SQLite: MySQL/MariaDB database is required (${validated.aurumEnv}) and unreachable. ${err.message}`
      );
    }
  }

  public getIsConnected(): boolean {
    return this.isConnected;
  }

  public getPool(): Pool | null {
    return this.pool;
  }

  public getAdapter(): MysqlAdapter | null {
    return this.adapter;
  }

  /**
   * Attach an existing or mock mysql2 Pool (used by automated migration runner tests)
   */
  public attachPoolForTesting(pool: Pool): void {
    this.pool = pool;
    this.isConnected = true;
    this.adapter = new MysqlAdapter(pool);
  }

  /**
   * Health check method verifying pool responsiveness
   */
  public async ping(): Promise<{ healthy: boolean; latencyMs: number }> {
    if (!this.pool || !this.isConnected) {
      return { healthy: false, latencyMs: -1 };
    }
    const start = Date.now();
    try {
      await this.pool.query('SELECT 1');
      return { healthy: true, latencyMs: Date.now() - start };
    } catch {
      return { healthy: false, latencyMs: -1 };
    }
  }

  /**
   * Execute parameterized query returning typed rows
   */
  public async query<T = any>(sql: string, params: any[] = []): Promise<T[]> {
    if (!this.pool || !this.isConnected) {
      throw new Error('MySQL pool is not connected');
    }
    const [results] = await this.pool.execute(sql, params);
    return results as T[];
  }

  /**
   * Execute parameterized command returning execution metadata
   */
  public async execute(sql: string, params: any[] = []): Promise<any> {
    if (!this.pool || !this.isConnected) {
      throw new Error('MySQL pool is not connected');
    }
    const [result] = await this.pool.execute(sql, params);
    return result;
  }

  /**
   * Execute block within an ACID transaction with automated rollback on error
   */
  public async transaction<T>(callback: (connection: PoolConnection) => Promise<T>): Promise<T> {
    if (!this.pool || !this.isConnected) {
      throw new Error('MySQL pool is not connected');
    }
    const connection = await this.pool.getConnection();
    await connection.beginTransaction();
    try {
      const result = await callback(connection);
      await connection.commit();
      return result;
    } catch (err) {
      await connection.rollback();
      throw err;
    } finally {
      connection.release();
    }
  }

  private resolveMigrationFile(relativeParts: string[]): string | null {
    const candidates = [
      path.resolve(process.cwd(), ...relativeParts),
      ...(typeof __dirname !== 'undefined'
        ? [
            path.resolve(__dirname, '..', ...relativeParts),
            path.resolve(__dirname, '..', '..', ...relativeParts),
          ]
        : []),
    ];
    return candidates.find((p) => fs.existsSync(p)) || null;
  }

  private loadChecksumManifest(): Map<string, string> | null {
    const manifestPath = this.resolveMigrationFile(['db', 'MIGRATION_CHECKSUMS.sha256']);
    if (!manifestPath) return null;
    const map = new Map<string, string>();
    const raw = fs.readFileSync(manifestPath, 'utf-8');
    for (const line of raw.split(/\r?\n/)) {
      const trimmed = line.trim();
      if (!trimmed) continue;
      const match = trimmed.match(/^([a-f0-9]{64})\s+(.+)$/i);
      if (match) {
        map.set(match[2].trim().replace(/\\/g, '/'), match[1].toLowerCase());
      }
    }
    return map;
  }

  private splitSqlStatements(sqlContent: string): string[] {
    const cleanedSql = sqlContent
      .split(/\r?\n/)
      .filter((line) => !line.trimStart().startsWith('--'))
      .join('\n');

    return cleanedSql
      .split(/;\s*(?:\r?\n|$)/)
      .map((s) => s.trim())
      .filter((s) => s.length > 5);
  }

  public getMigrationPlan(): MigrationPlanStep[] {
    return [
      {
        order: 1,
        version: '2026.03.01_v1',
        name: 'production_mysql8_innodb_core_schema',
        relativeParts: ['db', 'mysql_migration.sql'],
        required: true,
      },
      {
        order: 2,
        version: '2026.03.15_v2_phase1_external_clients',
        name: 'phase1_external_clients_and_prepaid_funding',
        relativeParts: ['db', 'migrations', '002_phase1_external_clients_funding.sql'],
        required: true,
      },
      {
        order: 3,
        version: '2026.03.22_v3_phase2_client_tasks',
        name: 'phase2_client_tasks_and_approval_workflow',
        relativeParts: ['db', 'migrations', '003_phase2_client_tasks_approval.sql'],
        required: true,
      },
      {
        order: 4,
        version: '2026.04.01_v4_phase3_referral_programme',
        name: 'phase3_one_level_referral_programme',
        relativeParts: ['db', 'migrations', '004_phase3_referral_programme.sql'],
        required: true,
      },
      {
        order: 5,
        version: '2026.04.10_v5_phase3_referral_completion',
        name: 'phase3_referral_client_journey_and_manual_payout_confirmation',
        relativeParts: ['db', 'migrations', '005_phase3_referral_completion.sql'],
        required: true,
      },
      {
        order: 6,
        version: '2026.04.20_v6_google_oauth',
        name: 'phase3_google_oauth_oidc_identity_linking',
        relativeParts: ['db', 'migrations', '006_phase3_google_oauth.sql'],
        required: true,
      },
      {
        order: 7,
        version: '2026.05.01_v7_wallet_financial_control',
        name: 'wallet_and_financial_control_system',
        relativeParts: ['db', 'migrations', '007_wallet_financial_control.sql'],
        required: true,
      },
      {
        order: 8,
        version: '2026.05.10_v8_wallet_withdrawal_settlement',
        name: 'wallet_withdrawal_lifecycle_and_settlement_control',
        relativeParts: ['db', 'migrations', '008_wallet_withdrawal_settlement_control.sql'],
        required: true,
      },
      {
        order: 9,
        version: '2026.05.20_v9_fraud_status_compatibility',
        name: 'fraud_flags_status_enum_compatibility',
        relativeParts: ['db', 'migrations', '009_fraud_status_compatibility.sql'],
        required: true,
      },
      {
        order: 10,
        version: '2026.06.01_v10_purchase_referral_commissions',
        name: 'purchase_based_10pct_referral_commissions',
        relativeParts: ['db', 'migrations', '010_purchase_referral_commissions.sql'],
        required: true,
      },
      {
        order: 11,
        version: '2026.06.15_v11_company_funding_workflow',
        name: 'company_funding_allocation_and_authorization_workflow',
        relativeParts: ['db', 'migrations', '011_company_funding_workflow.sql'],
        required: true,
      },
      {
        order: 12,
        version: '2026.06.20_v12_drc_localization_demo_marketplace',
        name: 'drc_localization_and_sample_task_marketplace',
        relativeParts: ['db', 'migrations', '012_drc_localization_demo_marketplace.sql'],
        required: true,
      },
      {
        order: 13,
        version: '2026.06.25_v13_launch_demo_directory_ledger',
        name: 'drc_launch_population_directory_and_demo_ledger',
        relativeParts: ['db', 'migrations', '013_drc_launch_demo_directory_ledger.sql'],
        required: true,
      },
      {
        order: 14,
        version: '2026.07.05_v14_security_rbac_directory_reconciliation',
        name: 'v14_security_rbac_directory_and_demo_reconciliation',
        relativeParts: ['db', 'migrations', '014_v122_security_rbac_directory_reconciliation.sql'],
        required: true,
      },
      {
        order: 15,
        version: '2026.07.15_v15_wallet_membership_checkout',
        name: 'v15_wallet_funded_membership_checkout_and_cdf_pricing',
        relativeParts: ['db', 'migrations', '015_wallet_membership_checkout.sql'],
        required: true,
      },
      {
        order: 16,
        version: '2026.07.25_v16_database_driven_rbac_and_audit',
        name: 'v16_database_driven_rbac_and_audit_logs',
        relativeParts: ['db', 'migrations', '016_database_driven_rbac_and_audit.sql'],
        required: true,
      },
      {
        order: 17,
        version: '2026.11.19_v17_user_language_and_bilingual_content',
        name: 'user_language_preference_and_bilingual_content',
        relativeParts: ['db', 'migrations', '017_user_language_and_bilingual_content.sql'],
        required: true,
      },
      {
        order: 18,
        version: '2026.11.20_v18_departments_and_departmental_rbac',
        name: 'v18_departments_and_departmental_rbac',
        relativeParts: ['db', 'migrations', '018_departments_and_departmental_rbac.sql'],
        required: true,
      },
      {
        order: 19,
        version: '2026.11.21_v19_department_history_and_campaign_bilingual',
        name: 'v19_department_history_and_campaign_bilingual',
        relativeParts: ['db', 'migrations', '019_department_history_and_campaign_bilingual.sql'],
        required: true,
      },
      {
        order: 20,
        version: '2026.11.22_v20_user_management_password_reset_rbac_delegation',
        name: 'v20_user_management_password_reset_rbac_delegation',
        relativeParts: ['db', 'migrations', '020_user_management_password_reset_rbac_delegation.sql'],
        required: true,
      },
      {
        order: 21,
        version: '2026.11.23_v21_usd_only_and_remove_demo',
        name: 'v21_usd_only_and_remove_demo',
        relativeParts: ['db', 'migrations', '021_usd_only_and_remove_demo.sql'],
        required: true,
      },
      {
        order: 22,
        version: '2026.11.24_v22_usd_referral_accounting_and_hardening',
        name: 'v22_usd_referral_accounting_and_hardening',
        relativeParts: ['db', 'migrations', '022_usd_referral_accounting_and_hardening.sql'],
        required: true,
      },
      {
        order: 23,
        version: '2026.11.24_v23_member_deposits_and_wallet_reconciliation',
        name: 'v23_member_deposits_and_wallet_reconciliation',
        relativeParts: ['db', 'migrations', '023_member_deposits_and_wallet_reconciliation.sql'],
        required: true,
      },
      {
        order: 24,
        version: '2026.11.24_v24_clean_usd_referral_schema',
        name: 'v24_clean_usd_referral_schema',
        relativeParts: ['db', 'migrations', '024_clean_usd_referral_schema.sql'],
        required: true,
      },
      {
        order: 25,
        version: '2026.11.25_v25_wallet_hardening_idempotency_and_reversal_proof',
        name: 'v25_wallet_hardening_idempotency_and_reversal_proof',
        relativeParts: ['db', 'migrations', '025_wallet_hardening_idempotency_and_reversal_proof.sql'],
        required: true,
      },
    ];
  }

  /**
   * Read-only schema migration & SHA-256 checksum verification.
   * Never creates tables or executes DDL; safe to call during production startup.
   */
  public async verifyMigrationState(): Promise<MigrationVerificationResult> {
    if (!this.pool || !this.isConnected) {
      throw new Error('MySQL pool is not connected');
    }

    const migrationPlan = this.getMigrationPlan();
    const conn = await this.pool.getConnection();
    try {
      const [tables] = await conn.query("SHOW TABLES LIKE 'schema_migrations'");
      const schemaMigrationsTableExists = Array.isArray(tables) && tables.length > 0;

      const recordedMap = new Map<
        string,
        { version: string; name: string; applied_at: string | null; checksum: string | null }
      >();

      if (schemaMigrationsTableExists) {
        const [rows] = await conn.query(
          'SELECT version, name, applied_at, checksum FROM schema_migrations ORDER BY applied_at ASC'
        );
        if (Array.isArray(rows)) {
          for (const row of rows as any[]) {
            recordedMap.set(String(row.version), {
              version: String(row.version),
              name: String(row.name || ''),
              applied_at: row.applied_at ? String(row.applied_at) : null,
              checksum: row.checksum ? String(row.checksum).trim() : null,
            });
          }
        }
      }

      const items: MigrationVerificationItem[] = [];
      const pendingVersions: string[] = [];
      const checksumMismatches: MigrationChecksumMismatch[] = [];
      const manifestChecksumMismatches: ManifestChecksumMismatch[] = [];
      const missingFiles: string[] = [];
      const checksumManifest = this.loadChecksumManifest();

      for (const step of migrationPlan) {
        const fileRel = step.relativeParts.join('/');
        const filePath = this.resolveMigrationFile(step.relativeParts);
        const fileExists = Boolean(filePath);
        const currentChecksum = filePath
          ? crypto.createHash('sha256').update(fs.readFileSync(filePath, 'utf-8')).digest('hex')
          : null;

        if (!fileExists && step.required) {
          missingFiles.push(`${step.version} (${fileRel})`);
        }

        if (fileExists && currentChecksum && checksumManifest) {
          const expectedManifestSha = checksumManifest.get(fileRel);
          if (expectedManifestSha && expectedManifestSha !== currentChecksum) {
            manifestChecksumMismatches.push({
              version: step.version,
              file: fileRel,
              manifestChecksum: expectedManifestSha,
              currentChecksum,
            });
          }
        }

        const recorded = recordedMap.get(step.version);
        const applied = Boolean(recorded);
        let checksumStatus: MigrationVerificationItem['checksumStatus'];

        if (!fileExists) {
          checksumStatus = 'FILE_MISSING';
        } else if (!applied) {
          checksumStatus = 'PENDING';
          pendingVersions.push(step.version);
        } else if (!recorded?.checksum) {
          checksumStatus = 'MISSING_RECORDED_CHECKSUM';
        } else if (recorded.checksum === currentChecksum) {
          checksumStatus = 'MATCH';
        } else {
          checksumStatus = 'MISMATCH';
          checksumMismatches.push({
            version: step.version,
            file: fileRel,
            recordedChecksum: recorded.checksum,
            currentChecksum: currentChecksum!,
          });
        }

        items.push({
          order: step.order,
          version: step.version,
          name: step.name,
          file: fileRel,
          fileExists,
          currentChecksum,
          applied,
          recordedAt: recorded?.applied_at || null,
          recordedChecksum: recorded?.checksum || null,
          checksumStatus,
        });
      }

      const [runTables] = await conn.query("SHOW TABLES LIKE 'schema_migration_runs'");
      const schemaMigrationRunsTableExists = Array.isArray(runTables) && runTables.length > 0;
      const partialMigrations: PartialMigrationRun[] = [];
      if (schemaMigrationRunsTableExists) {
        const [runRows] = await conn.query(
          `SELECT version, name, status, statements_executed, total_statements, last_statement_index, error_message, started_at, updated_at
           FROM schema_migration_runs
           WHERE status IN ('IN_PROGRESS', 'FAILED')
           ORDER BY updated_at DESC`
        );
        if (Array.isArray(runRows)) {
          for (const row of runRows as any[]) {
            const ver = String(row.version);
            if (recordedMap.has(ver)) {
              continue;
            }
            partialMigrations.push({
              version: ver,
              name: String(row.name || ''),
              status: String(row.status).toUpperCase() === 'IN_PROGRESS' ? 'IN_PROGRESS' : 'FAILED',
              statementsExecuted: Number(row.statements_executed || 0),
              totalStatements: Number(row.total_statements || 0),
              lastStatementIndex: Number(row.last_statement_index || 0),
              errorMessage: row.error_message ? String(row.error_message) : null,
              startedAt: row.started_at ? String(row.started_at) : null,
              updatedAt: row.updated_at ? String(row.updated_at) : null,
            });
          }
        }
      }

      const v24ArchiveStatus = await inspectV24ArchiveState(conn);
      const v24Blocking =
        v24ArchiveStatus.classification === 'ARCHIVE_INCOMPLETE_BACKUP_REQUIRED' ||
        v24ArchiveStatus.classification === 'V24_APPLIED_ARCHIVE_UNCERTIFIED';

      const appliedCount = items.filter((item) => item.applied).length;
      const manifestCheckVerified = Boolean(checksumManifest) && manifestChecksumMismatches.length === 0;
      const canSafelyMigrate =
        checksumMismatches.length === 0 &&
        manifestChecksumMismatches.length === 0 &&
        missingFiles.length === 0 &&
        partialMigrations.length === 0 &&
        !v24Blocking;
      const isUpToDate = canSafelyMigrate && pendingVersions.length === 0 && schemaMigrationsTableExists;
      const latestTargetVersion = migrationPlan[migrationPlan.length - 1].version;

      return {
        schemaMigrationsTableExists,
        schemaMigrationRunsTableExists,
        totalMigrations: migrationPlan.length,
        appliedCount,
        pendingVersions,
        checksumMismatches,
        manifestCheckVerified,
        manifestChecksumMismatches,
        missingFiles,
        partialMigrations,
        items,
        isUpToDate,
        canSafelyMigrate,
        latestTargetVersion,
        v24ArchiveStatus,
      };
    } finally {
      conn.release();
    }
  }

  /**
   * Read-only V24 historical referral archive assessment (5-state classifier).
   */
  public async inspectV24ArchiveState(): Promise<V24ArchiveInspectionReport> {
    if (!this.pool || !this.isConnected) {
      throw new Error('MySQL pool is not connected');
    }
    const conn = await this.pool.getConnection();
    try {
      return await inspectV24ArchiveState(conn);
    } finally {
      conn.release();
    }
  }

  public isConnectionCertifiedForV24Ddl(conn: PoolConnection): boolean {
    if (!conn || typeof conn !== 'object') return false;
    const entry = this.certifiedV24Connections.get(conn);
    if (!entry) return false;
    const r = entry.report;
    return (
      r.classification === 'ARCHIVE_COMPLETE_VERIFIED' &&
      r.canProceedWithV24Ddl === true &&
      r.digestVerified === true &&
      r.hasCompleteMarker === true &&
      r.hasIncompleteMarker === false &&
      r.certificationMetadata !== null &&
      r.conflicts.length === 0 &&
      r.campaigns.unarchivedRowIds.length === 0 &&
      r.referrals.unarchivedRowIds.length === 0
    );
  }

  public assertConnectionCertifiedForV24Ddl(conn: PoolConnection, statement?: string): void {
    if (!this.isConnectionCertifiedForV24Ddl(conn)) {
      throw new Error(
        `[AURUM-REFERRAL-ARCHIVE] Refusing V24 destructive DDL: programmatic archive certification has not completed on this migration connection.${statement ? ` Blocked statement: ${statement.replace(/\s+/g, ' ').slice(0, 120)}` : ''}`
      );
    }
  }

  public async executeV24MigrationStatement(conn: PoolConnection, stmt: string): Promise<any> {
    this.assertConnectionCertifiedForV24Ddl(conn, stmt);
    return await conn.query(stmt);
  }

  private async runAndRecordV24CertificationOnConnection(
    conn: PoolConnection,
    onDdlExecuted?: (sql: string, context: { phase: string; version?: string; order?: number }) => void
  ): Promise<V24ArchiveRecoveryResult> {
    this.certifiedV24Connections.delete(conn);
    const result = await recoverAndCertifyV24Archive(conn, onDdlExecuted);
    const r = result.report;
    if (
      r.classification !== 'ARCHIVE_COMPLETE_VERIFIED' ||
      r.canProceedWithV24Ddl !== true ||
      r.digestVerified !== true ||
      !r.hasCompleteMarker ||
      r.hasIncompleteMarker ||
      r.certificationMetadata === null ||
      r.conflicts.length > 0 ||
      r.campaigns.unarchivedRowIds.length > 0 ||
      r.referrals.unarchivedRowIds.length > 0
    ) {
      throw new V24ArchiveError(
        'V24_ARCHIVE_CERTIFICATION_FAILED',
        `[AURUM-REFERRAL-ARCHIVE] Refusing V24 DDL: archive certification invariants not satisfied (${r.classification}). ${r.reasons.join(' ')}`,
        r
      );
    }
    this.certifiedV24Connections.set(conn, { report: r, certifiedAt: Date.now() });
    return result;
  }

  /**
   * Execute safe, idempotent, conflict-aware archival & certification of V22 referral evidence
   * immediately before V24 removes legacy columns, and bind certification to `conn`.
   */
  public async prepareV24ReferralArchive(
    conn: PoolConnection,
    onDdlExecuted?: (sql: string, context: { phase: string; version?: string; order?: number }) => void
  ): Promise<V24ArchiveRecoveryResult> {
    return await this.runAndRecordV24CertificationOnConnection(conn, onDdlExecuted);
  }

  /**
   * Public recovery entry point to inspect/recover missing archive rows (when intact legacy columns
   * remain) and certify V24 archive completeness without executing V24 destructive DDL.
   */
  public async recoverV24ReferralArchive(
    onDdlExecuted?: (sql: string, context: { phase: string; version?: string; order?: number }) => void
  ): Promise<V24ArchiveRecoveryResult> {
    if (!this.pool || !this.isConnected) {
      throw new Error('MySQL pool is not connected');
    }
    const conn = await this.pool.getConnection();
    try {
      return await this.runAndRecordV24CertificationOnConnection(conn, onDdlExecuted);
    } finally {
      this.certifiedV24Connections.delete(conn);
      conn.release();
    }
  }

  /**
   * Preserve V22 referral review evidence immediately before V24 removes its legacy columns.
   * Already-applied or partially-dropped uncertified V24 databases require a verified pre-V24 backup;
   * this never overwrites conflicting archive records or fabricates missing historical values.
   */
  private async archiveLegacyReferralEvidenceBeforeV24(
    conn: PoolConnection,
    onDdlExecuted?: (sql: string, context: { phase: string; version?: string; order?: number }) => void
  ): Promise<V24ArchiveRecoveryResult> {
    return await this.runAndRecordV24CertificationOnConnection(conn, onDdlExecuted);
  }

  private async openSeparateBackupReadOnlyPool(backupDatabaseName: string): Promise<{
    targetDb: string;
    prodDb: string;
    backupDb: string;
    backupPool: Pool;
  }> {
    const validated = this.validateBeforeConnect();
    const { backupDb, targetDb, prodDb } = assertSafeV24BackupSourceConfig({
      backupDatabaseName,
      targetDatabaseName: validated.mysql.database,
      productionDatabaseName: validated.mysql.prodDatabase,
    });
    const effEnv = this.getEffectiveEnv();
    const host = String(effEnv.MYSQL_BACKUP_HOST || validated.mysql.host).trim();
    const portRaw = String(effEnv.MYSQL_BACKUP_PORT || validated.mysql.port).trim();
    const port = Number.parseInt(portRaw, 10) || validated.mysql.port;
    const user = String(effEnv.MYSQL_BACKUP_USER || validated.mysql.user).trim();
    const password =
      effEnv.MYSQL_BACKUP_PASSWORD !== undefined
        ? String(effEnv.MYSQL_BACKUP_PASSWORD)
        : validated.mysql.password;

    const createPoolFn = this.options?.poolFactory || mysql.createPool;
    const backupPool = createPoolFn({
      host,
      port,
      user,
      password,
      database: backupDb,
      waitForConnections: true,
      connectionLimit: 2,
      queueLimit: 0,
      charset: 'UTF8MB4_UNICODE_CI',
      decimalNumbers: true,
      connectTimeout: validated.mysql.connectTimeoutMs,
      timezone: 'Z',
    });
    return { targetDb, prodDb, backupDb, backupPool };
  }

  /**
   * Generates a strictly read-only V24 recovery plan from a separate restored copy of the
   * pre-V24 backup database without modifying either database.
   */
  public async planV24RecoveryFromBackupDb(options: {
    backupDatabaseName: string;
  }): Promise<V24BackupRecoveryPlan> {
    if (!this.pool || !this.isConnected) {
      throw new Error('MySQL pool is not connected');
    }
    const { targetDb, prodDb, backupDb, backupPool } = await this.openSeparateBackupReadOnlyPool(
      options.backupDatabaseName
    );
    const targetConn = await this.pool.getConnection();
    let backupConn: PoolConnection | null = null;
    try {
      backupConn = await backupPool.getConnection();
      return await planV24RecoveryFromBackup(targetConn, backupConn, {
        backupDatabaseName: backupDb,
        targetDatabaseName: targetDb,
        productionDatabaseName: prodDb,
      });
    } finally {
      targetConn.release();
      if (backupConn) backupConn.release();
      await backupPool.end().catch(() => {});
    }
  }

  /**
   * Executes operator-approved V24 archive recovery from a separate restored backup copy into
   * the current target DB's `referral_legacy_history_archive`. Never modifies backup DB or runs V24 DDL.
   */
  public async applyV24RecoveryFromBackupDb(options: {
    backupDatabaseName: string;
    approvedByOperator: boolean;
    expectedPlanDigest: string;
    onDdlExecuted?: (sql: string, context: { phase: string; version?: string; order?: number }) => void;
  }): Promise<V24BackupRecoveryApplyResult> {
    if (!this.pool || !this.isConnected) {
      throw new Error('MySQL pool is not connected');
    }
    const { targetDb, prodDb, backupDb, backupPool } = await this.openSeparateBackupReadOnlyPool(
      options.backupDatabaseName
    );
    const targetConn = await this.pool.getConnection();
    let backupConn: PoolConnection | null = null;
    try {
      backupConn = await backupPool.getConnection();
      return await executeV24RecoveryFromBackup(targetConn, backupConn, {
        backupDatabaseName: backupDb,
        targetDatabaseName: targetDb,
        productionDatabaseName: prodDb,
        approvedByOperator: options.approvedByOperator,
        expectedPlanDigest: options.expectedPlanDigest,
        onDdlExecuted: options.onDdlExecuted,
      });
    } finally {
      targetConn.release();
      if (backupConn) backupConn.release();
      await backupPool.end().catch(() => {});
    }
  }
  /**
   * Execute controlled, sequential, checksum-verified MySQL/MariaDB schema migrations.
   * Halts immediately before DDL if any applied migration has a changed SHA-256 checksum
   * or if an unrecovered partial/failed migration run is detected (unless allowPartialResume is set).
   * Never records a failed migration in `schema_migrations`.
   */
  public async runSchemaMigration(options: {
    dryRun?: boolean;
    allowPartialResume?: boolean;
    onDdlExecuted?: (sql: string, context: { phase: string; version?: string; order?: number }) => void;
  } = {}): Promise<MigrationRunResult> {
    if (!this.pool || !this.isConnected) {
      throw new Error('MySQL pool is not connected');
    }

    const dryRun = Boolean(options.dryRun);
    const allowPartialResume = Boolean(options.allowPartialResume);
    const onDdlExecuted = options.onDdlExecuted;
    const migrationPlan = this.getMigrationPlan();
    const precheck = await this.verifyMigrationState();

    if (precheck.missingFiles.length > 0) {
      throw new Error(
        `[AURUM-MIGRATION-HALT] Required migration file(s) missing: ${precheck.missingFiles.join(', ')}`
      );
    }

    if (precheck.checksumMismatches.length > 0) {
      const details = precheck.checksumMismatches
        .map(
          (m) =>
            `${m.version} (${m.file}): recorded=${m.recordedChecksum} current=${m.currentChecksum}`
        )
        .join('; ');
      throw new Error(
        `[AURUM-MIGRATION-HALT] Checksum mismatch detected for previously applied migration(s). Deployment halted to protect database integrity: ${details}`
      );
    }

    if (precheck.manifestChecksumMismatches.length > 0) {
      const details = precheck.manifestChecksumMismatches
        .map(
          (m) =>
            `${m.version} (${m.file}): manifest=${m.manifestChecksum} current=${m.currentChecksum}`
        )
        .join('; ');
      throw new Error(
        `[AURUM-MIGRATION-HALT] Manifest checksum mismatch detected against db/MIGRATION_CHECKSUMS.sha256. Refusing to inspect or execute altered SQL: ${details}`
      );
    }

    if (precheck.partialMigrations.length > 0 && !allowPartialResume) {
      const details = precheck.partialMigrations
        .map(
          (p) =>
            `${p.version} [${p.status}] stopped at statement ${p.lastStatementIndex}/${p.totalStatements}${p.errorMessage ? ` (${p.errorMessage})` : ''}`
        )
        .join('; ');
      throw new Error(
        `[AURUM-MIGRATION-HALT] Partial/failed migration run detected without explicit recovery flag: ${details}. ` +
          'Inspect schema state with "node migrate.js --status" or restore backup; pass "--resume-partial" ONLY after verifying idempotency.'
      );
    }

    for (const item of precheck.items) {
      if (item.checksumStatus === 'MISSING_RECORDED_CHECKSUM') {
        console.warn(
          `[AURUM-MYSQL-WARN] Migration ${item.version} (${item.file}) is recorded in schema_migrations without a stored checksum.`
        );
      }
    }

    if (dryRun) {
      let plannedStatements = 0;
      for (const step of migrationPlan) {
        if (!precheck.pendingVersions.includes(step.version)) {
          continue;
        }
        const filePath = this.resolveMigrationFile(step.relativeParts)!;
        const sqlContent = fs.readFileSync(filePath, 'utf-8');
        plannedStatements += this.splitSqlStatements(sqlContent).length;
      }

      const latestVersion = migrationPlan[migrationPlan.length - 1].version;
      return {
        success: true,
        dryRun: true,
        version: latestVersion,
        appliedVersions: [],
        statementsExecuted: plannedStatements,
        alreadyApplied: precheck.pendingVersions.length === 0,
        verification: precheck,
      };
    }

    if (precheck.v24ArchiveStatus?.classification === 'V24_APPLIED_ARCHIVE_UNCERTIFIED') {
      throw new V24ArchiveError(
        'V24_ARCHIVE_CERTIFICATION_FAILED',
        `[AURUM-REFERRAL-ARCHIVE] Migration ${V24_MIGRATION_VERSION} is marked applied in schema_migrations, but its historical referral archive cannot be certified: ${precheck.v24ArchiveStatus.reasons.join(' ')} Restore/verify a pre-V24 backup before continuing.`,
        precheck.v24ArchiveStatus
      );
    }

    if (precheck.v24ArchiveStatus?.classification === 'ARCHIVE_INCOMPLETE_BACKUP_REQUIRED') {
      throw new V24ArchiveError(
        precheck.v24ArchiveStatus.conflicts.length > 0
          ? 'V24_ARCHIVE_CONFLICT'
          : 'V24_ARCHIVE_BACKUP_REQUIRED',
        `[AURUM-REFERRAL-ARCHIVE] Halting before schema DDL: V24 historical referral archive cannot be certified without backup restoration or conflict resolution. ${precheck.v24ArchiveStatus.reasons.join(' ')}`,
        precheck.v24ArchiveStatus
      );
    }

    const conn = await this.pool.getConnection();
    try {
      const createSchemaMigrationsSql = `
        CREATE TABLE IF NOT EXISTS schema_migrations (
          version VARCHAR(100) PRIMARY KEY,
          name VARCHAR(150) NOT NULL,
          applied_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
          checksum VARCHAR(64)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
      `;
      await conn.query(createSchemaMigrationsSql);
      onDdlExecuted?.(createSchemaMigrationsSql, { phase: 'schema_migrations_bootstrap' });
      await conn.query('ALTER TABLE schema_migrations MODIFY COLUMN version VARCHAR(100) NOT NULL');
      const createSchemaMigrationRunsSql = `
        CREATE TABLE IF NOT EXISTS schema_migration_runs (
          version VARCHAR(100) PRIMARY KEY,
          name VARCHAR(150) NOT NULL,
          checksum VARCHAR(64) NOT NULL,
          status ENUM('IN_PROGRESS', 'COMPLETED', 'FAILED') NOT NULL DEFAULT 'IN_PROGRESS',
          statements_executed INT NOT NULL DEFAULT 0,
          total_statements INT NOT NULL DEFAULT 0,
          last_statement_index INT NOT NULL DEFAULT 0,
          error_message TEXT NULL,
          started_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
          updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
          completed_at TIMESTAMP NULL DEFAULT NULL
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
      `;
      await conn.query(createSchemaMigrationRunsSql);
      onDdlExecuted?.(createSchemaMigrationRunsSql, { phase: 'schema_migration_runs_bootstrap' });

      let totalStatements = 0;
      const newlyApplied: string[] = [];

      for (const step of migrationPlan) {
        const fileRel = step.relativeParts.join('/');
        const filePath = this.resolveMigrationFile(step.relativeParts);
        if (!filePath) {
          if (step.required) {
            throw new Error(`Migration file not found for ${step.version}: ${fileRel}`);
          }
          continue;
        }

        const sqlContent = fs.readFileSync(filePath, 'utf-8');
        const checksum = crypto.createHash('sha256').update(sqlContent).digest('hex');

        const [existing] = await conn.query(
          'SELECT version, checksum FROM schema_migrations WHERE version = ?',
          [step.version]
        );

        if (Array.isArray(existing) && existing.length > 0) {
          const firstRow = existing[0] as any;
          const existingChecksum = firstRow?.checksum ? String(firstRow.checksum).trim() : null;
          if (existingChecksum && existingChecksum !== checksum) {
            throw new Error(
              `[AURUM-MIGRATION-HALT] Checksum mismatch for already applied migration ${step.version} (${fileRel}): recorded=${existingChecksum} current=${checksum}`
            );
          }
          console.log(`[AURUM-MYSQL] Migration ${step.version} already applied and checksum verified.`);
          continue;
        }

        const isV24Migration =
          fileRel.endsWith('024_clean_usd_referral_schema.sql') ||
          step.version === V24_MIGRATION_VERSION;

        if (isV24Migration) {
          this.certifiedV24Connections.delete(conn);
          await this.archiveLegacyReferralEvidenceBeforeV24(conn, onDdlExecuted);
          this.assertConnectionCertifiedForV24Ddl(conn);
        }

        const statements = this.splitSqlStatements(sqlContent);
        await conn.query(
          `INSERT INTO schema_migration_runs (version, name, checksum, status, statements_executed, total_statements, last_statement_index, error_message, started_at, updated_at, completed_at)
           VALUES (?, ?, ?, 'IN_PROGRESS', 0, ?, 0, NULL, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP, NULL)
           ON DUPLICATE KEY UPDATE
             name = VALUES(name),
             checksum = VALUES(checksum),
             status = 'IN_PROGRESS',
             statements_executed = 0,
             total_statements = VALUES(total_statements),
             last_statement_index = 0,
             error_message = NULL,
             started_at = CURRENT_TIMESTAMP,
             updated_at = CURRENT_TIMESTAMP,
             completed_at = NULL`,
          [step.version, step.name, checksum, statements.length]
        );

        await conn.query('SET FOREIGN_KEY_CHECKS = 0');
        let stepCount = 0;
        try {
          for (let i = 0; i < statements.length; i++) {
            const stmt = statements[i];
            try {
              if (isV24Migration) {
                await this.executeV24MigrationStatement(conn, stmt);
              } else {
                await conn.query(stmt);
              }
              onDdlExecuted?.(stmt, { phase: 'migration', version: step.version, order: step.order });
              stepCount++;
              await conn.query(
                `UPDATE schema_migration_runs
                 SET statements_executed = ?, last_statement_index = ?, updated_at = CURRENT_TIMESTAMP
                 WHERE version = ?`,
                [stepCount, i + 1, step.version]
              );
            } catch (sqlErr: any) {
              const errMsg = sqlErr?.message || String(sqlErr);
              await conn
                .query(
                  `UPDATE schema_migration_runs
                   SET status = 'FAILED', statements_executed = ?, last_statement_index = ?, error_message = ?, updated_at = CURRENT_TIMESTAMP
                   WHERE version = ?`,
                  [stepCount, i + 1, errMsg.slice(0, 2000), step.version]
                )
                .catch(() => {});
              const failureDetails: MigrationFailureDetails = {
                failedVersion: step.version,
                migrationName: step.name,
                migrationFile: fileRel,
                statementIndex: i + 1,
                totalStatements: statements.length,
                statementPreview: stmt.replace(/\s+/g, ' ').slice(0, 220),
                committedPriorStatementsCount: i,
                appliedVersionsBeforeFailure: [...newlyApplied],
                checksum,
                recordedInSchemaMigrations: false,
                implicitDdlCommitWarning:
                  `MariaDB/MySQL DDL statements (CREATE TABLE, ALTER TABLE) trigger implicit commits and are NOT rolled back on error. ` +
                  `${i} statement(s) prior to statement #${i + 1} in ${fileRel} may already be committed. ` +
                  `Version ${step.version} was NOT recorded in schema_migrations. Inspect schema state or restore pre-migration backup before retrying.`,
                sqlError: errMsg,
                sqlCode: sqlErr?.code,
                sqlErrno: sqlErr?.errno,
              };
              console.error('[AURUM-MIGRATION-FAILED]', JSON.stringify(failureDetails));
              throw new MigrationExecutionError(failureDetails);
            }
          }
        } finally {
          await conn.query('SET FOREIGN_KEY_CHECKS = 1').catch(() => {});
        }

        // Recorded ONLY after all statements in this migration file succeeded
        await conn.query(
          `UPDATE schema_migration_runs
           SET status = 'COMPLETED', statements_executed = ?, last_statement_index = ?, error_message = NULL, completed_at = CURRENT_TIMESTAMP, updated_at = CURRENT_TIMESTAMP
           WHERE version = ?`,
          [stepCount, statements.length, step.version]
        );
        await conn.query(
          'INSERT IGNORE INTO schema_migrations (version, name, checksum) VALUES (?, ?, ?)',
          [step.version, step.name, checksum]
        );
        await conn.query(
          "UPDATE schema_migrations SET checksum = ? WHERE version = ? AND (checksum IS NULL OR checksum = '')",
          [checksum, step.version]
        );

        totalStatements += stepCount;
        newlyApplied.push(step.version);
        console.log(`[AURUM-MYSQL] Schema migration ${step.version} applied successfully (${stepCount} statements)`);
      }

      const postCheck = await this.verifyMigrationState();
      const latestVersion = migrationPlan[migrationPlan.length - 1].version;
      return {
        success: true,
        dryRun: false,
        version: latestVersion,
        appliedVersions: newlyApplied,
        statementsExecuted: totalStatements,
        alreadyApplied: newlyApplied.length === 0,
        verification: postCheck,
      };
    } finally {
      this.certifiedV24Connections.delete(conn);
      conn.release();
    }
  }

  public async close(): Promise<void> {
    if (this.pool) {
      await this.pool.end().catch(() => {});
      this.pool = null;
      this.isConnected = false;
      this.adapter = null;
    }
  }
}

export const mysqlDb = new MysqlDatabase();
