import crypto from 'node:crypto';

export const V24_MIGRATION_VERSION = '2026.11.24_v24_clean_usd_referral_schema';
export const V24_ARCHIVE_TABLE = 'referral_legacy_history_archive';
export const V24_ARCHIVE_STATE_TABLE = '__ARCHIVE_STATE__';
export const V24_ARCHIVE_COMPLETE_ID = 'V24_ARCHIVE_COMPLETE';
export const V24_ARCHIVE_INCOMPLETE_ID = 'V24_ARCHIVE_INCOMPLETE';
export const V24_MIN_SIGNED_BIGINT = -9223372036854775808n;
export const V24_MAX_SIGNED_BIGINT = 9223372036854775807n;

export const V24_CAMPAIGN_DROPPED_COLUMNS = [
  'currency_review_status',
  'currency_review_notes',
  'bonus_amount_rwf',
  'min_qualifying_task_reward_rwf',
] as const;

export const V24_REFERRAL_DROPPED_COLUMNS = [
  'currency_review_status',
  'currency_review_notes',
  'bonus_amount_rwf',
] as const;

export const V24_CAMPAIGN_REQUIRED_LEGACY_COLUMNS = [
  'id',
  'currency',
  ...V24_CAMPAIGN_DROPPED_COLUMNS,
] as const;

export const V24_REFERRAL_REQUIRED_LEGACY_COLUMNS = [
  'id',
  'currency',
  ...V24_REFERRAL_DROPPED_COLUMNS,
] as const;

export type V24ArchiveClassification =
  | 'NOT_APPLICABLE_PRE_V4'
  | 'ARCHIVE_COMPLETE_VERIFIED'
  | 'ARCHIVE_INCOMPLETE_RECOVERABLE'
  | 'ARCHIVE_INCOMPLETE_BACKUP_REQUIRED'
  | 'V24_APPLIED_ARCHIVE_VERIFIED'
  | 'V24_APPLIED_ARCHIVE_UNCERTIFIED';

export interface V24SqlQueryable {
  query(sql: string, params?: any[]): Promise<[any, any] | any>;
}

export interface V24ArchiveConflict {
  sourceTable: 'referral_campaigns' | 'referrals';
  sourceId: string;
  column: string;
  archivedValue: string | number | null;
  sourceValue: string | number | null;
}

export interface V24TableArchiveAssessment {
  table: 'referral_campaigns' | 'referrals';
  tableExists: boolean;
  totalRows: number;
  archivedRowsCount: number;
  availableColumns: string[];
  missingLegacyColumns: string[];
  hasAllLegacyColumns: boolean;
  unarchivedRowIds: string[];
  unarchivedLegacyRowIds: string[];
  conflicts: V24ArchiveConflict[];
}

export interface V24ArchiveCertificationMetadata {
  version: 2;
  campaignsCount: number;
  referralsCount: number;
  recordsDigest: string;
  certifiedAt: string;
}

export interface V24ArchiveInspectionReport {
  classification: V24ArchiveClassification;
  v24RecordedInSchemaMigrations: boolean;
  v24PartialRunStatus: string | null;
  archiveTableExists: boolean;
  archiveCurrencyMaxLength: number | null;
  hasCompleteMarker: boolean;
  hasIncompleteMarker: boolean;
  certificationMetadata: V24ArchiveCertificationMetadata | null;
  digestVerified: boolean | null;
  canProceedWithV24Ddl: boolean;
  requiresBackupRestoration: boolean;
  campaigns: V24TableArchiveAssessment;
  referrals: V24TableArchiveAssessment;
  conflicts: V24ArchiveConflict[];
  reasons: string[];
}

export interface V24ArchiveRecoveryResult {
  action: 'ALREADY_CERTIFIED' | 'RECOVERED_AND_CERTIFIED' | 'ARCHIVED_AND_CERTIFIED';
  insertedCampaignRows: number;
  insertedReferralRows: number;
  widenedArchiveCurrencyColumn: boolean;
  report: V24ArchiveInspectionReport;
}

export type V24ArchiveErrorCode =
  | 'V24_ARCHIVE_CONFLICT'
  | 'V24_ARCHIVE_BACKUP_REQUIRED'
  | 'V24_ARCHIVE_CERTIFICATION_FAILED';

export class V24ArchiveError extends Error {
  public readonly code: V24ArchiveErrorCode;
  public readonly report: V24ArchiveInspectionReport;

  constructor(code: V24ArchiveErrorCode, message: string, report: V24ArchiveInspectionReport) {
    super(message);
    this.name = 'V24ArchiveError';
    this.code = code;
    this.report = report;
  }
}

export interface V24ArchivedRecordRow {
  source_table: string;
  source_id: string;
  currency: string | null;
  currency_review_status: string | null;
  currency_review_notes: string | null;
  bonus_amount_rwf: string | number | bigint | null;
  min_qualifying_task_reward_rwf: string | number | bigint | null;
  archived_at?: string | Date | null;
}

export function extractQueryRows(queryResult: any): any[] {
  if (Array.isArray(queryResult)) {
    if (Array.isArray(queryResult[0])) {
      return queryResult[0];
    }
    if (
      queryResult.length === 2 &&
      (queryResult[0] === null ||
        (typeof queryResult[0] === 'object' && !Array.isArray(queryResult[0]))) &&
      Array.isArray(queryResult[1])
    ) {
      // mysql2 OkPacket / ResultSetHeader tuple ([headerObj, fieldsArr]) has zero result rows
      return [];
    }
    return queryResult;
  }
  return [];
}

function normalizeNullableString(value: unknown): string | null {
  if (value === null || value === undefined) return null;
  return String(value);
}

/**
 * Strictly normalizes a signed 64-bit SQL BIGINT value into an exact canonical base-10 string
 * (or null) without ever routing large integers through IEEE-754 floating-point conversion.
 *
 * Rejects empty strings, whitespace, fractional numbers, exponential notation, unsafe JS numbers,
 * malformed strings, non-integer types, and out-of-range 64-bit signed values.
 */
export function normalizeExactNullableBigInt(
  value: unknown,
  contextLabel: string = 'BIGINT'
): string | null {
  if (value === null || value === undefined) {
    return null;
  }

  let parsed: bigint;
  if (typeof value === 'bigint') {
    parsed = value;
  } else if (typeof value === 'number') {
    if (!Number.isFinite(value) || !Number.isInteger(value)) {
      throw new Error(
        `[AURUM-REFERRAL-ARCHIVE] Invalid non-integer numeric value for ${contextLabel}: ${String(value)}`
      );
    }
    if (!Number.isSafeInteger(value)) {
      throw new Error(
        `[AURUM-REFERRAL-ARCHIVE] Refusing unsafe JavaScript floating-point integer for ${contextLabel}: ${String(value)}. Read exact decimal strings from SQL instead.`
      );
    }
    parsed = Object.is(value, -0) ? 0n : BigInt(value);
  } else if (typeof value === 'string') {
    if (!/^-?\d+$/.test(value)) {
      throw new Error(
        `[AURUM-REFERRAL-ARCHIVE] Invalid decimal integer string for ${contextLabel}: ${JSON.stringify(value)}`
      );
    }
    parsed = BigInt(value);
  } else {
    throw new Error(
      `[AURUM-REFERRAL-ARCHIVE] Unsupported value type (${typeof value}) for ${contextLabel}`
    );
  }

  if (parsed < V24_MIN_SIGNED_BIGINT || parsed > V24_MAX_SIGNED_BIGINT) {
    throw new Error(
      `[AURUM-REFERRAL-ARCHIVE] Signed 64-bit BIGINT out of range for ${contextLabel}: ${parsed.toString(10)}`
    );
  }

  return parsed.toString(10);
}

function formatV24SelectColumn(col: string): string {
  if (col === 'bonus_amount_rwf' || col === 'min_qualifying_task_reward_rwf') {
    return `CAST(\`${col}\` AS CHAR) AS \`${col}\``;
  }
  return `\`${col}\``;
}

function parseSqlTimestampMs(value: unknown): number | null {
  if (value === null || value === undefined) return null;
  if (value instanceof Date) {
    const ms = value.getTime();
    return Number.isFinite(ms) ? ms : null;
  }
  const raw = String(value).trim();
  if (!raw) return null;
  const iso = raw.includes('T') || raw.endsWith('Z') ? raw : `${raw.replace(' ', 'T')}Z`;
  const ms = new Date(iso).getTime();
  return Number.isFinite(ms) ? ms : null;
}

export function computeV24ArchiveRecordsDigest(
  archivedCampaigns: V24ArchivedRecordRow[],
  archivedReferrals: V24ArchivedRecordRow[]
): string {
  const compareCodeUnits = (left: string, right: string): number =>
    left < right ? -1 : left > right ? 1 : 0;
  const combined = [...archivedCampaigns, ...archivedReferrals].sort((a, b) => {
    const tblCmp = compareCodeUnits(a.source_table, b.source_table);
    return tblCmp !== 0 ? tblCmp : compareCodeUnits(a.source_id, b.source_id);
  });

  const payload = combined
    .map((r) => {
      const ctxPrefix = `${r.source_table}#${r.source_id}`;
      const bonusToken =
        normalizeExactNullableBigInt(r.bonus_amount_rwf, `${ctxPrefix}.bonus_amount_rwf`) ?? 'null';
      const minRewardToken =
        normalizeExactNullableBigInt(
          r.min_qualifying_task_reward_rwf,
          `${ctxPrefix}.min_qualifying_task_reward_rwf`
        ) ?? 'null';
      return `[${JSON.stringify(r.source_table)},${JSON.stringify(r.source_id)},${JSON.stringify(
        normalizeNullableString(r.currency)
      )},${JSON.stringify(normalizeNullableString(r.currency_review_status))},${JSON.stringify(
        normalizeNullableString(r.currency_review_notes)
      )},${bonusToken},${minRewardToken}]`;
    })
    .join('\n');

  return crypto.createHash('sha256').update(payload, 'utf8').digest('hex');
}

export function parseV24CertificationMetadata(
  rawNotes: unknown
): V24ArchiveCertificationMetadata | null {
  if (typeof rawNotes !== 'string' || !rawNotes.trim().startsWith('{')) {
    return null;
  }
  try {
    const parsed = JSON.parse(rawNotes);
    if (
      parsed &&
      typeof parsed === 'object' &&
      parsed.version === 2 &&
      typeof parsed.campaignsCount === 'number' &&
      Number.isSafeInteger(parsed.campaignsCount) &&
      parsed.campaignsCount >= 0 &&
      typeof parsed.referralsCount === 'number' &&
      Number.isSafeInteger(parsed.referralsCount) &&
      parsed.referralsCount >= 0 &&
      typeof parsed.recordsDigest === 'string' &&
      /^[a-f0-9]{64}$/i.test(parsed.recordsDigest)
    ) {
      return {
        version: 2,
        campaignsCount: parsed.campaignsCount,
        referralsCount: parsed.referralsCount,
        recordsDigest: parsed.recordsDigest.toLowerCase(),
        certifiedAt: typeof parsed.certifiedAt === 'string' ? parsed.certifiedAt : '',
      };
    }
  } catch {
    // Non-JSON legacy note or corrupted certification metadata
  }
  return null;
}

async function tableExists(conn: V24SqlQueryable, tableName: string): Promise<boolean> {
  const rows = extractQueryRows(await conn.query(`SHOW TABLES LIKE '${tableName}'`));
  const target = tableName.toLowerCase();
  return rows.some((row) =>
    Object.values(row || {}).some((val) => String(val || '').trim().toLowerCase() === target)
  );
}

async function readTableColumns(
  conn: V24SqlQueryable,
  tableName: string
): Promise<{ columns: Set<string>; currencyMaxLength: number | null }> {
  const rows = extractQueryRows(
    await conn.query(
      `SELECT COLUMN_NAME AS column_name, CHARACTER_MAXIMUM_LENGTH AS char_max_len
       FROM INFORMATION_SCHEMA.COLUMNS
       WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ?`,
      [tableName]
    )
  );
  const columns = new Set<string>();
  let currencyMaxLength: number | null = null;
  for (const row of rows) {
    const col = String(row.column_name || row.COLUMN_NAME || row.col || row.COL || '')
      .trim()
      .toLowerCase();
    if (!col) continue;
    columns.add(col);
    if (col === 'currency') {
      const lenRaw = row.char_max_len ?? row.CHARACTER_MAXIMUM_LENGTH;
      if (lenRaw !== null && lenRaw !== undefined && Number.isFinite(Number(lenRaw))) {
        currencyMaxLength = Number(lenRaw);
      }
    }
  }
  return { columns, currencyMaxLength };
}

function compareSourceAndArchived(
  table: 'referral_campaigns' | 'referrals',
  sourceId: string,
  availableColumns: Set<string>,
  src: Record<string, any>,
  arch: V24ArchivedRecordRow
): V24ArchiveConflict[] {
  const conflicts: V24ArchiveConflict[] = [];

  const strCols = ['currency', 'currency_review_status', 'currency_review_notes'] as const;
  for (const col of strCols) {
    if (!availableColumns.has(col)) continue;
    const srcVal = normalizeNullableString(src[col]);
    const archVal = normalizeNullableString((arch as any)[col]);
    if (srcVal !== archVal) {
      conflicts.push({
        sourceTable: table,
        sourceId,
        column: col,
        archivedValue: archVal,
        sourceValue: srcVal,
      });
    }
  }

  const numCols =
    table === 'referral_campaigns'
      ? (['bonus_amount_rwf', 'min_qualifying_task_reward_rwf'] as const)
      : (['bonus_amount_rwf'] as const);
  for (const col of numCols) {
    if (!availableColumns.has(col)) continue;
    const srcVal = normalizeExactNullableBigInt(src[col], `${table}#${sourceId}.${col}[source]`);
    const archVal = normalizeExactNullableBigInt(
      (arch as any)[col],
      `${table}#${sourceId}.${col}[archive]`
    );
    if (srcVal !== archVal) {
      conflicts.push({
        sourceTable: table,
        sourceId,
        column: col,
        archivedValue: archVal,
        sourceValue: srcVal,
      });
    }
  }

  return conflicts;
}

function isLegacyOrPreV24UnarchivedRow(
  table: 'referral_campaigns' | 'referrals',
  src: Record<string, any>,
  availableColumns: Set<string>,
  opts: {
    hasCompleteMarker: boolean;
    hasIncompleteMarker: boolean;
    archivedTableRowCount: number;
    archiveCompletedAtMs: number | null;
  }
): boolean {
  if (!opts.hasCompleteMarker || opts.hasIncompleteMarker) {
    return true;
  }
  if (opts.archivedTableRowCount === 0) {
    return true;
  }
  const id = String(src.id || '');
  if (table === 'referral_campaigns' && id === 'ref_camp_default') {
    return true;
  }
  if (availableColumns.has('currency')) {
    const curr = String(src.currency || '').trim().toUpperCase();
    if (curr !== 'USD') {
      return true;
    }
  }
  if (availableColumns.has('bonus_amount_usd_cents')) {
    if (src.bonus_amount_usd_cents === null || src.bonus_amount_usd_cents === undefined) {
      return true;
    }
  }
  if (availableColumns.has('created_at') && opts.archiveCompletedAtMs !== null) {
    const createdMs = parseSqlTimestampMs(src.created_at);
    if (createdMs !== null && createdMs < opts.archiveCompletedAtMs) {
      return true;
    }
  }
  return false;
}

/**
 * Pure classification evaluator + DB reader (strictly read-only; never executes DDL or writes).
 * Safe to invoke during `verifyMigrationState()`, `--status`, `--dry-run`, and `inspectStagingDatabaseReadOnly`.
 */
export async function inspectV24ArchiveState(
  conn: V24SqlQueryable
): Promise<V24ArchiveInspectionReport> {
  const [
    schemaMigrationsExists,
    schemaMigrationRunsExists,
    archiveTableExists,
    campaignsTableFlag,
    referralsTableFlag,
  ] = await Promise.all([
    tableExists(conn, 'schema_migrations'),
    tableExists(conn, 'schema_migration_runs'),
    tableExists(conn, V24_ARCHIVE_TABLE),
    tableExists(conn, 'referral_campaigns'),
    tableExists(conn, 'referrals'),
  ]);

  let v24RecordedInSchemaMigrations = false;
  if (schemaMigrationsExists) {
    const migRows = extractQueryRows(
      await conn.query('SELECT version FROM schema_migrations WHERE version = ? LIMIT 1', [
        V24_MIGRATION_VERSION,
      ])
    );
    v24RecordedInSchemaMigrations = migRows.some(
      (row) => String(row?.version || '').trim() === V24_MIGRATION_VERSION
    );
  }

  let v24PartialRunStatus: string | null = null;
  if (schemaMigrationRunsExists) {
    const runRows = extractQueryRows(
      await conn.query(
        'SELECT status FROM schema_migration_runs WHERE version = ? LIMIT 1',
        [V24_MIGRATION_VERSION]
      )
    );
    if (runRows.length > 0 && runRows[0]?.status) {
      const status = String(runRows[0].status).trim().toUpperCase();
      if (status === 'IN_PROGRESS' || status === 'FAILED') {
        v24PartialRunStatus = status;
      }
    }
  }

  const [campColMeta, refColMeta, archColMeta] = await Promise.all([
    readTableColumns(conn, 'referral_campaigns'),
    readTableColumns(conn, 'referrals'),
    archiveTableExists
      ? readTableColumns(conn, V24_ARCHIVE_TABLE)
      : Promise.resolve({ columns: new Set<string>(), currencyMaxLength: null }),
  ]);

  const campaignsExists = campaignsTableFlag || campColMeta.columns.size > 0;
  const referralsExists = referralsTableFlag || refColMeta.columns.size > 0;

  if (!campaignsExists && !referralsExists && !v24RecordedInSchemaMigrations && !archiveTableExists) {
    return {
      classification: 'NOT_APPLICABLE_PRE_V4',
      v24RecordedInSchemaMigrations: false,
      v24PartialRunStatus,
      archiveTableExists: false,
      archiveCurrencyMaxLength: null,
      hasCompleteMarker: false,
      hasIncompleteMarker: false,
      certificationMetadata: null,
      digestVerified: null,
      canProceedWithV24Ddl: false,
      requiresBackupRestoration: false,
      campaigns: {
        table: 'referral_campaigns',
        tableExists: false,
        totalRows: 0,
        archivedRowsCount: 0,
        availableColumns: [],
        missingLegacyColumns: [...V24_CAMPAIGN_REQUIRED_LEGACY_COLUMNS],
        hasAllLegacyColumns: false,
        unarchivedRowIds: [],
        unarchivedLegacyRowIds: [],
        conflicts: [],
      },
      referrals: {
        table: 'referrals',
        tableExists: false,
        totalRows: 0,
        archivedRowsCount: 0,
        availableColumns: [],
        missingLegacyColumns: [...V24_REFERRAL_REQUIRED_LEGACY_COLUMNS],
        hasAllLegacyColumns: false,
        unarchivedRowIds: [],
        unarchivedLegacyRowIds: [],
        conflicts: [],
      },
      conflicts: [],
      reasons: ['Referral tables do not exist yet (pre-V4 schema).'],
    };
  }

  // Read archive records (strictly read-only)
  const archiveCampaignMap = new Map<string, V24ArchivedRecordRow>();
  const archiveReferralMap = new Map<string, V24ArchivedRecordRow>();
  let completeMarkerRow: V24ArchivedRecordRow | null = null;
  let hasIncompleteMarker = false;

  if (archiveTableExists) {
    const archiveRows = extractQueryRows(
      await conn.query(
        `SELECT source_table, source_id, currency, currency_review_status,
                currency_review_notes,
                CAST(bonus_amount_rwf AS CHAR) AS bonus_amount_rwf,
                CAST(min_qualifying_task_reward_rwf AS CHAR) AS min_qualifying_task_reward_rwf,
                archived_at
         FROM ${V24_ARCHIVE_TABLE}
         ORDER BY source_table ASC, source_id ASC`
      )
    );

    for (const raw of archiveRows) {
      const sourceTable = String(raw.source_table || '');
      const sourceId = String(raw.source_id || '');
      const rowCtx = `${sourceTable}#${sourceId}`;
      const row: V24ArchivedRecordRow = {
        source_table: sourceTable,
        source_id: sourceId,
        currency: normalizeNullableString(raw.currency),
        currency_review_status: normalizeNullableString(raw.currency_review_status),
        currency_review_notes: normalizeNullableString(raw.currency_review_notes),
        bonus_amount_rwf: normalizeExactNullableBigInt(
          raw.bonus_amount_rwf,
          `${rowCtx}.bonus_amount_rwf[archive]`
        ),
        min_qualifying_task_reward_rwf: normalizeExactNullableBigInt(
          raw.min_qualifying_task_reward_rwf,
          `${rowCtx}.min_qualifying_task_reward_rwf[archive]`
        ),
        archived_at: raw.archived_at ?? null,
      };
      if (row.source_table === V24_ARCHIVE_STATE_TABLE) {
        if (row.source_id === V24_ARCHIVE_COMPLETE_ID) {
          completeMarkerRow = row;
        } else if (row.source_id === V24_ARCHIVE_INCOMPLETE_ID) {
          hasIncompleteMarker = true;
        }
      } else if (row.source_table === 'referral_campaigns') {
        archiveCampaignMap.set(row.source_id, row);
      } else if (row.source_table === 'referrals') {
        archiveReferralMap.set(row.source_id, row);
      }
    }
  }

  const hasCompleteMarker = Boolean(completeMarkerRow);
  const certificationMetadata = completeMarkerRow
    ? parseV24CertificationMetadata(completeMarkerRow.currency_review_notes)
    : null;
  const archivedCampaignsArr = [...archiveCampaignMap.values()];
  const archivedReferralsArr = [...archiveReferralMap.values()];
  let digestVerified: boolean | null = null;
  if (certificationMetadata) {
    const actualDigest = computeV24ArchiveRecordsDigest(archivedCampaignsArr, archivedReferralsArr);
    digestVerified =
      certificationMetadata.campaignsCount === archivedCampaignsArr.length &&
      certificationMetadata.referralsCount === archivedReferralsArr.length &&
      certificationMetadata.recordsDigest === actualDigest;
  }

  const archiveCompletedAtMs = completeMarkerRow
    ? parseSqlTimestampMs(certificationMetadata?.certifiedAt || completeMarkerRow.archived_at)
    : null;

  const inspectTable = async (
    table: 'referral_campaigns' | 'referrals',
    exists: boolean,
    availableColumns: Set<string>,
    requiredColumns: readonly string[],
    archiveMap: Map<string, V24ArchivedRecordRow>
  ): Promise<V24TableArchiveAssessment> => {
    const missingLegacyColumns = requiredColumns.filter((c) => !availableColumns.has(c));
    const hasAllLegacyColumns = exists && missingLegacyColumns.length === 0;
    if (!exists) {
      return {
        table,
        tableExists: false,
        totalRows: 0,
        archivedRowsCount: archiveMap.size,
        availableColumns: [...availableColumns],
        missingLegacyColumns,
        hasAllLegacyColumns: false,
        unarchivedRowIds: [],
        unarchivedLegacyRowIds: [],
        conflicts: [],
      };
    }

    const selectableCandidates =
      table === 'referral_campaigns'
        ? [
            'id',
            'currency',
            'currency_review_status',
            'currency_review_notes',
            'bonus_amount_rwf',
            'min_qualifying_task_reward_rwf',
            'bonus_amount_usd_cents',
            'created_at',
          ]
        : [
            'id',
            'currency',
            'currency_review_status',
            'currency_review_notes',
            'bonus_amount_rwf',
            'bonus_amount_usd_cents',
            'created_at',
          ];
    const selectCols = selectableCandidates.filter((c) => availableColumns.has(c));
    if (!selectCols.includes('id')) {
      return {
        table,
        tableExists: true,
        totalRows: 0,
        archivedRowsCount: archiveMap.size,
        availableColumns: [...availableColumns],
        missingLegacyColumns,
        hasAllLegacyColumns: false,
        unarchivedRowIds: [],
        unarchivedLegacyRowIds: [],
        conflicts: [],
      };
    }

    const sourceRows = extractQueryRows(
      await conn.query(
        `SELECT ${selectCols.map(formatV24SelectColumn).join(', ')} FROM \`${table}\` ORDER BY id ASC`
      )
    );

    const unarchivedRowIds: string[] = [];
    const unarchivedLegacyRowIds: string[] = [];
    const conflicts: V24ArchiveConflict[] = [];

    for (const src of sourceRows) {
      const sourceId = String(src.id ?? '');
      const arch = archiveMap.get(sourceId);
      if (arch) {
        const rowConflicts = compareSourceAndArchived(table, sourceId, availableColumns, src, arch);
        conflicts.push(...rowConflicts);
      } else {
        unarchivedRowIds.push(sourceId);
        if (
          isLegacyOrPreV24UnarchivedRow(table, src, availableColumns, {
            hasCompleteMarker,
            hasIncompleteMarker,
            archivedTableRowCount: archiveMap.size,
            archiveCompletedAtMs,
          })
        ) {
          unarchivedLegacyRowIds.push(sourceId);
        }
      }
    }

    return {
      table,
      tableExists: true,
      totalRows: sourceRows.length,
      archivedRowsCount: archiveMap.size,
      availableColumns: [...availableColumns],
      missingLegacyColumns,
      hasAllLegacyColumns,
      unarchivedRowIds,
      unarchivedLegacyRowIds,
      conflicts,
    };
  };

  const [campaigns, referrals] = await Promise.all([
    inspectTable(
      'referral_campaigns',
      campaignsExists,
      campColMeta.columns,
      V24_CAMPAIGN_REQUIRED_LEGACY_COLUMNS,
      archiveCampaignMap
    ),
    inspectTable(
      'referrals',
      referralsExists,
      refColMeta.columns,
      V24_REFERRAL_REQUIRED_LEGACY_COLUMNS,
      archiveReferralMap
    ),
  ]);

  const conflicts = [...campaigns.conflicts, ...referrals.conflicts];
  const reasons: string[] = [];

  if (!campaigns.tableExists) reasons.push('Table referral_campaigns is missing.');
  if (!referrals.tableExists) reasons.push('Table referrals is missing.');
  if (!archiveTableExists) reasons.push(`Archive table ${V24_ARCHIVE_TABLE} does not exist.`);
  if (hasIncompleteMarker) {
    reasons.push(`Archive contains explicit incomplete marker '${V24_ARCHIVE_INCOMPLETE_ID}'.`);
  }
  if (!hasCompleteMarker && archiveTableExists) {
    reasons.push(`Archive is missing completion certification marker '${V24_ARCHIVE_COMPLETE_ID}'.`);
  }
  if (hasCompleteMarker && !certificationMetadata) {
    reasons.push(
      `Archive completion marker '${V24_ARCHIVE_COMPLETE_ID}' is missing valid v2 certification metadata.`
    );
  }
  if (digestVerified === false) {
    reasons.push(
      `Archive certification digest/count mismatch (expected campaigns=${certificationMetadata?.campaignsCount}, referrals=${certificationMetadata?.referralsCount}; actual campaigns=${campaigns.archivedRowsCount}, referrals=${referrals.archivedRowsCount}).`
    );
  }
  for (const c of conflicts) {
    reasons.push(
      `Conflict in ${c.sourceTable}#${c.sourceId}.${c.column}: archived=${JSON.stringify(c.archivedValue)} vs source=${JSON.stringify(c.sourceValue)}.`
    );
  }
  for (const tbl of [campaigns, referrals]) {
    if (tbl.unarchivedRowIds.length > 0) {
      reasons.push(
        `${tbl.table} has ${tbl.unarchivedRowIds.length} row(s) not present in ${V24_ARCHIVE_TABLE} (sample: ${tbl.unarchivedRowIds.slice(0, 5).join(', ')}).`
      );
    }
    if (!tbl.hasAllLegacyColumns && tbl.tableExists) {
      reasons.push(
        `${tbl.table} is missing legacy column(s): ${tbl.missingLegacyColumns.join(', ')}.`
      );
    }
  }

  let classification: V24ArchiveClassification;
  let canProceedWithV24Ddl = false;
  let requiresBackupRestoration = false;

  if (v24RecordedInSchemaMigrations) {
    const uncertifiedReasons =
      !campaigns.tableExists ||
      !referrals.tableExists ||
      !archiveTableExists ||
      !hasCompleteMarker ||
      hasIncompleteMarker ||
      certificationMetadata === null ||
      digestVerified !== true ||
      conflicts.length > 0 ||
      campaigns.unarchivedLegacyRowIds.length > 0 ||
      referrals.unarchivedLegacyRowIds.length > 0;

    if (uncertifiedReasons) {
      classification = 'V24_APPLIED_ARCHIVE_UNCERTIFIED';
      requiresBackupRestoration = true;
    } else {
      classification = 'V24_APPLIED_ARCHIVE_VERIFIED';
    }
  } else {
    const tableBlocksRecovery = (tbl: V24TableArchiveAssessment): boolean => {
      if (!tbl.tableExists) return true;
      if (tbl.unarchivedRowIds.length > 0 && !tbl.hasAllLegacyColumns) return true;
      if (
        !tbl.hasAllLegacyColumns &&
        (!hasCompleteMarker || hasIncompleteMarker || !certificationMetadata || digestVerified !== true)
      ) {
        return true;
      }
      return false;
    };

    if (
      conflicts.length > 0 ||
      digestVerified === false ||
      tableBlocksRecovery(campaigns) ||
      tableBlocksRecovery(referrals)
    ) {
      classification = 'ARCHIVE_INCOMPLETE_BACKUP_REQUIRED';
      canProceedWithV24Ddl = false;
      requiresBackupRestoration = true;
    } else if (
      archiveTableExists &&
      hasCompleteMarker &&
      !hasIncompleteMarker &&
      certificationMetadata !== null &&
      digestVerified === true &&
      campaigns.unarchivedRowIds.length === 0 &&
      referrals.unarchivedRowIds.length === 0
    ) {
      classification = 'ARCHIVE_COMPLETE_VERIFIED';
      canProceedWithV24Ddl = true;
      requiresBackupRestoration = false;
    } else {
      classification = 'ARCHIVE_INCOMPLETE_RECOVERABLE';
      canProceedWithV24Ddl = false;
      requiresBackupRestoration = false;
    }
  }

  if (reasons.length === 0) {
    reasons.push(`V24 referral history archive verified (${classification}).`);
  }

  return {
    classification,
    v24RecordedInSchemaMigrations,
    v24PartialRunStatus,
    archiveTableExists,
    archiveCurrencyMaxLength: archColMeta.currencyMaxLength,
    hasCompleteMarker,
    hasIncompleteMarker,
    certificationMetadata,
    digestVerified,
    canProceedWithV24Ddl,
    requiresBackupRestoration,
    campaigns,
    referrals,
    conflicts,
    reasons,
  };
}

/**
 * Safely creates/widens `referral_legacy_history_archive`, detects conflicts without overwriting,
 * archives only missing records when all required legacy columns remain intact, and certifies
 * completion deterministically BEFORE any V24 destructive DDL runs.
 */
export async function recoverAndCertifyV24Archive(
  conn: V24SqlQueryable,
  onDdlExecuted?: (sql: string, context: { phase: string; version?: string; order?: number }) => void
): Promise<V24ArchiveRecoveryResult> {
  const createSql = `CREATE TABLE IF NOT EXISTS ${V24_ARCHIVE_TABLE} (
    source_table VARCHAR(40) NOT NULL,
    source_id VARCHAR(128) NOT NULL,
    currency VARCHAR(32) NULL,
    currency_review_status VARCHAR(64) NULL,
    currency_review_notes TEXT NULL,
    bonus_amount_rwf BIGINT NULL,
    min_qualifying_task_reward_rwf BIGINT NULL,
    archived_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (source_table, source_id),
    INDEX idx_referral_legacy_archive_currency (currency),
    INDEX idx_referral_legacy_archive_review (currency_review_status)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`;

  // Inspect BEFORE creating/mutating archive if possible so missing-archive + dropped-cols is detected accurately
  const preReport = await inspectV24ArchiveState(conn);

  if (preReport.conflicts.length > 0) {
    const sample = preReport.conflicts
      .slice(0, 5)
      .map(
        (c) =>
          `${c.sourceTable}#${c.sourceId}.${c.column} (archived=${JSON.stringify(c.archivedValue)}, source=${JSON.stringify(c.sourceValue)})`
      )
      .join('; ');
    throw new V24ArchiveError(
      'V24_ARCHIVE_CONFLICT',
      `[AURUM-REFERRAL-ARCHIVE] Conflicting historical referral data detected between ${V24_ARCHIVE_TABLE} and live source table(s): ${sample}. Halting before destructive V24 DDL; do not overwrite preserved records.`,
      preReport
    );
  }

  if (preReport.requiresBackupRestoration) {
    throw new V24ArchiveError(
      'V24_ARCHIVE_BACKUP_REQUIRED',
      `[AURUM-REFERRAL-ARCHIVE] Cannot certify V24 historical referral archive (${preReport.classification}). ${preReport.reasons.join(' ')} Restore/verify a pre-V24 backup before proceeding with V24 DDL.`,
      preReport
    );
  }

  let widenedArchiveCurrencyColumn = false;
  if (!preReport.archiveTableExists) {
    await conn.query(createSql);
    onDdlExecuted?.(createSql, {
      phase: 'migration_preflight_archive',
      version: V24_MIGRATION_VERSION,
      order: 24,
    });
  } else if (
    preReport.archiveCurrencyMaxLength !== null &&
    preReport.archiveCurrencyMaxLength < 32
  ) {
    const widenSql = `ALTER TABLE ${V24_ARCHIVE_TABLE} MODIFY COLUMN currency VARCHAR(32) NULL`;
    await conn.query(widenSql);
    widenedArchiveCurrencyColumn = true;
    onDdlExecuted?.(widenSql, {
      phase: 'migration_preflight_archive',
      version: V24_MIGRATION_VERSION,
      order: 24,
    });
  }

  if (
    preReport.classification === 'ARCHIVE_COMPLETE_VERIFIED' &&
    preReport.certificationMetadata &&
    preReport.digestVerified === true &&
    !widenedArchiveCurrencyColumn
  ) {
    return {
      action: 'ALREADY_CERTIFIED',
      insertedCampaignRows: 0,
      insertedReferralRows: 0,
      widenedArchiveCurrencyColumn: false,
      report: preReport,
    };
  }

  // Remove any stale completion marker and assert explicit IN_PROGRESS incomplete marker
  // BEFORE inserting any archive records, so any mid-archive crash cannot leave a certified state.
  if (preReport.hasCompleteMarker) {
    const deleteStaleCompleteSql = `DELETE FROM ${V24_ARCHIVE_TABLE} WHERE source_table = ? AND source_id = ?`;
    await conn.query(deleteStaleCompleteSql, [V24_ARCHIVE_STATE_TABLE, V24_ARCHIVE_COMPLETE_ID]);
    onDdlExecuted?.(deleteStaleCompleteSql, {
      phase: 'migration_preflight_archive',
      version: V24_MIGRATION_VERSION,
      order: 24,
    });
  }
  if (!preReport.hasIncompleteMarker) {
    const insertIncompleteSql = `INSERT INTO ${V24_ARCHIVE_TABLE} (
      source_table, source_id, currency, currency_review_status,
      currency_review_notes, bonus_amount_rwf, min_qualifying_task_reward_rwf
    ) VALUES (?, ?, ?, ?, ?, ?, ?)`;
    await conn.query(insertIncompleteSql, [
      V24_ARCHIVE_STATE_TABLE,
      V24_ARCHIVE_INCOMPLETE_ID,
      'IN_PROGRESS',
      'PENDING',
      'V24 archival and SHA-256 digest certification in progress',
      null,
      null,
    ]);
    onDdlExecuted?.(insertIncompleteSql, {
      phase: 'migration_preflight_archive',
      version: V24_MIGRATION_VERSION,
      order: 24,
    });
  }

  let insertedCampaignRows = 0;
  let insertedReferralRows = 0;

  const insertMissingForTable = async (
    assessment: V24TableArchiveAssessment
  ): Promise<number> => {
    if (assessment.unarchivedRowIds.length === 0) return 0;
    if (!assessment.hasAllLegacyColumns) {
      throw new V24ArchiveError(
        'V24_ARCHIVE_BACKUP_REQUIRED',
        `[AURUM-REFERRAL-ARCHIVE] Cannot archive ${assessment.unarchivedRowIds.length} missing row(s) from ${assessment.table}; missing source column(s): ${assessment.missingLegacyColumns.join(', ')}. Restore/verify a pre-V24 backup before proceeding.`,
        preReport
      );
    }

    const selectCols =
      assessment.table === 'referral_campaigns'
        ? [
            'id',
            'currency',
            'currency_review_status',
            'currency_review_notes',
            'bonus_amount_rwf',
            'min_qualifying_task_reward_rwf',
          ]
        : ['id', 'currency', 'currency_review_status', 'currency_review_notes', 'bonus_amount_rwf'];

    const sourceRows = extractQueryRows(
      await conn.query(
        `SELECT ${selectCols.map(formatV24SelectColumn).join(', ')} FROM \`${assessment.table}\` ORDER BY id ASC`
      )
    );
    const missingIdSet = new Set(assessment.unarchivedRowIds);
    let inserted = 0;

    for (const row of sourceRows) {
      const sourceId = String(row.id ?? '');
      if (!missingIdSet.has(sourceId)) continue;

      const rowCtx = `${assessment.table}#${sourceId}`;
      const bonusStr = normalizeExactNullableBigInt(
        row.bonus_amount_rwf,
        `${rowCtx}.bonus_amount_rwf[source]`
      );
      const minRewardStr =
        assessment.table === 'referral_campaigns'
          ? normalizeExactNullableBigInt(
              row.min_qualifying_task_reward_rwf,
              `${rowCtx}.min_qualifying_task_reward_rwf[source]`
            )
          : null;

      const insertSql = `INSERT INTO ${V24_ARCHIVE_TABLE} (
        source_table, source_id, currency, currency_review_status,
        currency_review_notes, bonus_amount_rwf, min_qualifying_task_reward_rwf
      ) VALUES (?, ?, ?, ?, ?, ?, ?)`;
      const params = [
        assessment.table,
        sourceId,
        normalizeNullableString(row.currency),
        normalizeNullableString(row.currency_review_status),
        normalizeNullableString(row.currency_review_notes),
        bonusStr,
        minRewardStr,
      ];
      await conn.query(insertSql, params);
      onDdlExecuted?.(insertSql, {
        phase: 'migration_preflight_archive',
        version: V24_MIGRATION_VERSION,
        order: 24,
      });
      inserted++;
    }
    return inserted;
  };

  insertedCampaignRows = await insertMissingForTable(preReport.campaigns);
  insertedReferralRows = await insertMissingForTable(preReport.referrals);

  // Re-read archive rows and verify completeness & zero conflicts before certification
  const afterDataReport = await inspectV24ArchiveState(conn);
  if (afterDataReport.conflicts.length > 0) {
    throw new V24ArchiveError(
      'V24_ARCHIVE_CONFLICT',
      `[AURUM-REFERRAL-ARCHIVE] Conflict detected during archive verification: ${afterDataReport.reasons.join(' ')}`,
      afterDataReport
    );
  }
  if (
    afterDataReport.campaigns.unarchivedRowIds.length > 0 ||
    afterDataReport.referrals.unarchivedRowIds.length > 0
  ) {
    throw new V24ArchiveError(
      'V24_ARCHIVE_CERTIFICATION_FAILED',
      `[AURUM-REFERRAL-ARCHIVE] Archive verification failed: unarchived source rows remain (${afterDataReport.campaigns.unarchivedRowIds.length} campaigns, ${afterDataReport.referrals.unarchivedRowIds.length} referrals).`,
      afterDataReport
    );
  }

  // Read exact archive rows (CAST BIGINT AS CHAR) for canonical SHA-256 digest computation
  const archiveDataRows = extractQueryRows(
    await conn.query(
      `SELECT source_table, source_id, currency, currency_review_status,
              currency_review_notes,
              CAST(bonus_amount_rwf AS CHAR) AS bonus_amount_rwf,
              CAST(min_qualifying_task_reward_rwf AS CHAR) AS min_qualifying_task_reward_rwf
       FROM ${V24_ARCHIVE_TABLE}
       WHERE source_table COLLATE utf8mb4_unicode_ci IN ('referral_campaigns' COLLATE utf8mb4_unicode_ci, 'referrals' COLLATE utf8mb4_unicode_ci)
       ORDER BY source_table ASC, source_id ASC`
    )
  ) as V24ArchivedRecordRow[];

  const archivedCamps = archiveDataRows.filter((r) => r.source_table === 'referral_campaigns');
  const archivedRefs = archiveDataRows.filter((r) => r.source_table === 'referrals');
  const certMeta: V24ArchiveCertificationMetadata = {
    version: 2,
    campaignsCount: archivedCamps.length,
    referralsCount: archivedRefs.length,
    recordsDigest: computeV24ArchiveRecordsDigest(archivedCamps, archivedRefs),
    certifiedAt: new Date().toISOString().replace('T', ' ').slice(0, 19),
  };

  const upsertMarkerSql = `INSERT INTO ${V24_ARCHIVE_TABLE} (
    source_table, source_id, currency, currency_review_status,
    currency_review_notes, bonus_amount_rwf, min_qualifying_task_reward_rwf
  ) VALUES (?, ?, 'CERTIFIED', 'VERIFIED', ?, ?, ?)
  ON DUPLICATE KEY UPDATE
    currency = VALUES(currency),
    currency_review_status = VALUES(currency_review_status),
    currency_review_notes = VALUES(currency_review_notes),
    bonus_amount_rwf = VALUES(bonus_amount_rwf),
    min_qualifying_task_reward_rwf = VALUES(min_qualifying_task_reward_rwf)`;

  await conn.query(upsertMarkerSql, [
    V24_ARCHIVE_STATE_TABLE,
    V24_ARCHIVE_COMPLETE_ID,
    JSON.stringify(certMeta),
    normalizeExactNullableBigInt(certMeta.campaignsCount, 'V24_ARCHIVE_COMPLETE.campaignsCount'),
    normalizeExactNullableBigInt(certMeta.referralsCount, 'V24_ARCHIVE_COMPLETE.referralsCount'),
  ]);
  onDdlExecuted?.(upsertMarkerSql, {
    phase: 'migration_preflight_archive',
    version: V24_MIGRATION_VERSION,
    order: 24,
  });

  // Clear INCOMPLETE marker ONLY AFTER complete marker + v2 digest metadata are written
  const deleteIncompleteSql = `DELETE FROM ${V24_ARCHIVE_TABLE} WHERE source_table = ? AND source_id = ?`;
  await conn.query(deleteIncompleteSql, [V24_ARCHIVE_STATE_TABLE, V24_ARCHIVE_INCOMPLETE_ID]);
  onDdlExecuted?.(deleteIncompleteSql, {
    phase: 'migration_preflight_archive',
    version: V24_MIGRATION_VERSION,
    order: 24,
  });

  const finalReport = await inspectV24ArchiveState(conn);
  if (
    finalReport.classification !== 'ARCHIVE_COMPLETE_VERIFIED' ||
    !finalReport.canProceedWithV24Ddl ||
    !finalReport.certificationMetadata ||
    finalReport.digestVerified !== true
  ) {
    throw new V24ArchiveError(
      'V24_ARCHIVE_CERTIFICATION_FAILED',
      `[AURUM-REFERRAL-ARCHIVE] Post-archive certification failed (${finalReport.classification}): ${finalReport.reasons.join(' ')}`,
      finalReport
    );
  }

  const wasAlreadyPartial =
    preReport.archiveTableExists &&
    (preReport.campaigns.archivedRowsCount > 0 ||
      preReport.referrals.archivedRowsCount > 0 ||
      preReport.hasCompleteMarker ||
      preReport.hasIncompleteMarker);

  return {
    action:
      insertedCampaignRows === 0 &&
      insertedReferralRows === 0 &&
      preReport.hasCompleteMarker &&
      !preReport.hasIncompleteMarker &&
      Boolean(preReport.certificationMetadata) &&
      preReport.digestVerified === true
        ? 'ALREADY_CERTIFIED'
        : wasAlreadyPartial
          ? 'RECOVERED_AND_CERTIFIED'
          : 'ARCHIVED_AND_CERTIFIED',
    insertedCampaignRows,
    insertedReferralRows,
    widenedArchiveCurrencyColumn,
    report: finalReport,
  };
}
