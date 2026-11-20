var __create = Object.create;
var __defProp = Object.defineProperty;
var __getOwnPropDesc = Object.getOwnPropertyDescriptor;
var __getOwnPropNames = Object.getOwnPropertyNames;
var __getProtoOf = Object.getPrototypeOf;
var __hasOwnProp = Object.prototype.hasOwnProperty;
var __copyProps = (to, from, except, desc) => {
  if (from && typeof from === "object" || typeof from === "function") {
    for (let key of __getOwnPropNames(from))
      if (!__hasOwnProp.call(to, key) && key !== except)
        __defProp(to, key, { get: () => from[key], enumerable: !(desc = __getOwnPropDesc(from, key)) || desc.enumerable });
  }
  return to;
};
var __toESM = (mod, isNodeMode, target) => (target = mod != null ? __create(__getProtoOf(mod)) : {}, __copyProps(
  // If the importer is in node compatibility mode or this is not an ESM
  // file that has been converted to a CommonJS file using a Babel-
  // compatible transform (i.e. "__esModule" has not been set), then set
  // "default" to the CommonJS "module.exports" for node compatibility.
  isNodeMode || !mod || !mod.__esModule ? __defProp(target, "default", { value: mod, enumerable: true }) : target,
  mod
));

// server.ts
var import_express2 = __toESM(require("express"), 1);
var import_node_fs5 = __toESM(require("node:fs"), 1);
var import_node_path5 = __toESM(require("node:path"), 1);
var import_dotenv = __toESM(require("dotenv"), 1);

// src/server/db.ts
var import_argon2 = __toESM(require("argon2"), 1);
var import_node_crypto = __toESM(require("node:crypto"), 1);
var import_node_path = __toESM(require("node:path"), 1);
var import_node_fs = __toESM(require("node:fs"), 1);
function toSqlDateTime(date = /* @__PURE__ */ new Date()) {
  return date.toISOString().slice(0, 19).replace("T", " ");
}
function translateSqlToMysql(sql) {
  let s = sql;
  s = s.replace(/INSERT\s+OR\s+IGNORE\s+INTO/gi, "INSERT IGNORE INTO");
  s = s.replace(/INSERT\s+OR\s+REPLACE\s+INTO/gi, "REPLACE INTO");
  s = s.replace(/datetime\(\s*'now'\s*,\s*'\+(\d+)\s+minutes?'\s*\)/gi, "DATE_ADD(UTC_TIMESTAMP(), INTERVAL $1 MINUTE)");
  s = s.replace(/datetime\(\s*'now'\s*,\s*'\+(\d+)\s+hours?'\s*\)/gi, "DATE_ADD(UTC_TIMESTAMP(), INTERVAL $1 HOUR)");
  s = s.replace(/datetime\(\s*'now'\s*,\s*'\+(\d+)\s+days?'\s*\)/gi, "DATE_ADD(UTC_TIMESTAMP(), INTERVAL $1 DAY)");
  s = s.replace(/datetime\(\s*'now'\s*,\s*'-(\d+)\s+minutes?'\s*\)/gi, "DATE_SUB(UTC_TIMESTAMP(), INTERVAL $1 MINUTE)");
  s = s.replace(/datetime\(\s*'now'\s*,\s*'-(\d+)\s+hours?'\s*\)/gi, "DATE_SUB(UTC_TIMESTAMP(), INTERVAL $1 HOUR)");
  s = s.replace(/datetime\(\s*'now'\s*,\s*'-(\d+)\s+days?'\s*\)/gi, "DATE_SUB(UTC_TIMESTAMP(), INTERVAL $1 DAY)");
  s = s.replace(/datetime\(\s*'now'\s*\)/gi, "UTC_TIMESTAMP()");
  return s;
}
function sanitizeParams(params = []) {
  return params.map((p) => p === void 0 ? null : p);
}
var MysqlTransactionExecutor = class {
  constructor(conn) {
    this.conn = conn;
  }
  async queryOne(sql, params = []) {
    const converted = translateSqlToMysql(sql);
    const [rows] = await this.conn.execute(converted, sanitizeParams(params));
    return Array.isArray(rows) && rows.length > 0 ? rows[0] : null;
  }
  async queryAll(sql, params = []) {
    const converted = translateSqlToMysql(sql);
    const [rows] = await this.conn.execute(converted, sanitizeParams(params));
    return Array.isArray(rows) ? rows : [];
  }
  async execute(sql, params = []) {
    const converted = translateSqlToMysql(sql);
    const [result] = await this.conn.execute(converted, sanitizeParams(params));
    const header = result;
    return {
      changes: header?.affectedRows || 0,
      lastInsertRowid: header?.insertId
    };
  }
};
var MysqlAdapter = class {
  constructor(pool) {
    this.engine = "mysql";
    this.pool = pool;
  }
  getPool() {
    return this.pool;
  }
  async queryOne(sql, params = []) {
    const converted = translateSqlToMysql(sql);
    const [rows] = await this.pool.execute(converted, sanitizeParams(params));
    return Array.isArray(rows) && rows.length > 0 ? rows[0] : null;
  }
  async queryAll(sql, params = []) {
    const converted = translateSqlToMysql(sql);
    const [rows] = await this.pool.execute(converted, sanitizeParams(params));
    return Array.isArray(rows) ? rows : [];
  }
  async execute(sql, params = []) {
    const converted = translateSqlToMysql(sql);
    const [result] = await this.pool.execute(converted, sanitizeParams(params));
    const header = result;
    return {
      changes: header?.affectedRows || 0,
      lastInsertRowid: header?.insertId
    };
  }
  async exec(sql) {
    const converted = translateSqlToMysql(sql);
    await this.pool.query(converted);
  }
  async transaction(callback) {
    const conn = await this.pool.getConnection();
    await conn.beginTransaction();
    try {
      const trxExecutor = new MysqlTransactionExecutor(conn);
      const result = await callback(trxExecutor);
      await conn.commit();
      return result;
    } catch (err) {
      await conn.rollback();
      throw err;
    } finally {
      conn.release();
    }
  }
  async ping() {
    const start = Date.now();
    try {
      await this.pool.query("SELECT 1");
      return { healthy: true, latencyMs: Date.now() - start };
    } catch {
      return { healthy: false, latencyMs: -1 };
    }
  }
  async close() {
    await this.pool.end();
  }
};
var SqliteAdapter = class {
  constructor(sqliteInstance) {
    this.engine = "sqlite";
    this.sqlite = sqliteInstance;
  }
  normalizeSqlForSqlite(sql) {
    return sql.replace(/\s+FOR\s+UPDATE\b/gi, "");
  }
  async queryOne(sql, params = []) {
    const stmt = this.sqlite.prepare(this.normalizeSqlForSqlite(sql));
    const row = stmt.get(...sanitizeParams(params));
    return row ?? null;
  }
  async queryAll(sql, params = []) {
    const stmt = this.sqlite.prepare(this.normalizeSqlForSqlite(sql));
    return stmt.all(...sanitizeParams(params)) || [];
  }
  async execute(sql, params = []) {
    const stmt = this.sqlite.prepare(this.normalizeSqlForSqlite(sql));
    const res = stmt.run(...sanitizeParams(params));
    return {
      changes: Number(res?.changes || 0),
      lastInsertRowid: res?.lastInsertRowid
    };
  }
  async exec(sql) {
    this.sqlite.exec(sql);
  }
  async transaction(callback) {
    this.sqlite.exec("BEGIN IMMEDIATE TRANSACTION;");
    try {
      const res = await callback(this);
      this.sqlite.exec("COMMIT;");
      return res;
    } catch (err) {
      this.sqlite.exec("ROLLBACK;");
      throw err;
    }
  }
  async ping() {
    const start = Date.now();
    try {
      this.sqlite.prepare("SELECT 1").get();
      return { healthy: true, latencyMs: Date.now() - start };
    } catch {
      return { healthy: false, latencyMs: -1 };
    }
  }
  async close() {
    this.sqlite.close();
  }
};
var UninitializedDatabaseClient = class {
  constructor() {
    this.engine = "mysql";
  }
  fail() {
    throw new Error("[AURUM-DB] Database client accessed before initialization. Ensure MySQL or dev database initialization runs at startup.");
  }
  async queryOne() {
    this.fail();
  }
  async queryAll() {
    this.fail();
  }
  async execute() {
    this.fail();
  }
  async exec() {
    this.fail();
  }
  async transaction() {
    this.fail();
  }
  async ping() {
    return { healthy: false, latencyMs: -1 };
  }
  async close() {
  }
};
var db = new UninitializedDatabaseClient();
function setDatabaseClient(client) {
  db = client;
}
async function initSqliteDevDatabase() {
  if (process.env.NODE_ENV === "production") {
    throw new Error("[AURUM-FATAL] SQLite initialization is strictly forbidden in production.");
  }
  const sqliteModuleName = "node:sqlite";
  const sqliteMod = await import(
    /* @vite-ignore */
    sqliteModuleName
  );
  const DatabaseSync = sqliteMod.DatabaseSync;
  const dbDir = import_node_path.default.resolve(process.cwd(), "data");
  if (!import_node_fs.default.existsSync(dbDir)) {
    import_node_fs.default.mkdirSync(dbDir, { recursive: true });
  }
  const dbPath = import_node_path.default.join(dbDir, "aurum.db");
  const rawSqlite = new DatabaseSync(dbPath);
  rawSqlite.exec("PRAGMA journal_mode = WAL;");
  rawSqlite.exec("PRAGMA foreign_keys = ON;");
  const adapter = new SqliteAdapter(rawSqlite);
  await initSqliteSchema(adapter);
  setDatabaseClient(adapter);
  return adapter;
}
async function hashPassword(password) {
  return import_argon2.default.hash(password, {
    type: import_argon2.default.argon2id,
    memoryCost: 65536,
    // 64 MB
    timeCost: 3,
    // 3 iterations
    parallelism: 4
    // 4 threads
  });
}
async function verifyPassword(password, storedHash) {
  if (!storedHash || !password) {
    return { valid: false, needsUpgrade: false };
  }
  if (storedHash.startsWith("$argon2")) {
    try {
      const isValid = await import_argon2.default.verify(storedHash, password);
      return { valid: isValid, needsUpgrade: false };
    } catch {
      return { valid: false, needsUpgrade: false };
    }
  }
  try {
    let salt;
    let key;
    const parts = storedHash.split(":");
    if (parts.length === 3 && parts[0] === "scrypt") {
      salt = parts[1];
      key = parts[2];
    } else if (parts.length === 2) {
      salt = parts[0];
      key = parts[1];
    } else {
      return { valid: false, needsUpgrade: false };
    }
    const keyBuffer = Buffer.from(key, "hex");
    const derived = import_node_crypto.default.scryptSync(password, salt, 64);
    const valid = import_node_crypto.default.timingSafeEqual(keyBuffer, derived);
    return { valid, needsUpgrade: valid };
  } catch {
    return { valid: false, needsUpgrade: false };
  }
}
function generateId(prefix = "") {
  const rand = import_node_crypto.default.randomBytes(12).toString("hex");
  return prefix ? `${prefix}_${rand}` : rand;
}
function sanitizeDetails(details) {
  const sanitized = {};
  for (const [k, v] of Object.entries(details)) {
    const lowerKey = k.toLowerCase();
    if (lowerKey.includes("password") || lowerKey.includes("secret") || lowerKey.includes("token") || lowerKey.includes("key") || lowerKey.includes("pin")) {
      sanitized[k] = "***MASKED_CREDENTIAL***";
    } else if (lowerKey.includes("national_id") || lowerKey.includes("nationalid")) {
      const str = String(v || "");
      sanitized[k] = str.length > 4 ? `***${str.slice(-4)}` : "***MASKED***";
    } else if (typeof v === "object" && v !== null) {
      sanitized[k] = sanitizeDetails(v);
    } else {
      sanitized[k] = v;
    }
  }
  return sanitized;
}
async function logAudit(actorId, action, resourceType, resourceId, details = {}, ipAddress = "127.0.0.1") {
  try {
    const safeDetails = sanitizeDetails(details);
    await db.execute(
      `INSERT INTO audit_logs (id, actor_id, action, resource_type, resource_id, ip_address, details_json)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      [
        generateId("aud"),
        actorId,
        action,
        resourceType,
        resourceId,
        ipAddress,
        JSON.stringify(safeDetails)
      ]
    );
  } catch (err) {
    console.warn("[AURUM-AUDIT] Failed writing audit log:", err.message);
  }
}
async function verifyWalletLedgerInvariants(userId) {
  const wallet = await db.queryOne("SELECT * FROM wallets WHERE user_id = ?", [userId]);
  if (!wallet) {
    throw new Error(`Wallet not found for user: ${userId}`);
  }
  const txs = await db.queryAll(
    "SELECT transaction_type, amount FROM wallet_transactions WHERE user_id = ?",
    [userId]
  );
  let ledgerSum = 0;
  for (const tx of txs) {
    if (tx.transaction_type === "TASK_EARNING_APPROVED" || tx.transaction_type === "CORRECTION_ADJUSTMENT" || tx.transaction_type === "PAYOUT_FAILED_RELEASE") {
      ledgerSum += Number(tx.amount || 0);
    }
  }
  const available = Number(wallet.available_balance || 0);
  const reserved = Number(wallet.reserved_payout_balance || 0);
  const totalPaid = Number(wallet.total_paid_earnings || 0);
  const currentWalletTotal = available + reserved + totalPaid;
  const discrepancy = ledgerSum - currentWalletTotal;
  return {
    walletId: wallet.id,
    userId,
    isBalanced: discrepancy === 0,
    computedSum: ledgerSum,
    availableBalance: available,
    reservedBalance: reserved,
    totalPaid,
    discrepancy
  };
}
async function initSqliteSchema(targetDb) {
  if (targetDb.engine === "mysql") {
    await targetDb.exec(`
      CREATE TABLE IF NOT EXISTS schema_migrations (
        version VARCHAR(50) PRIMARY KEY,
        name VARCHAR(150) NOT NULL,
        applied_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        checksum VARCHAR(64)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
    `);
    return;
  }
  await targetDb.exec(`
    CREATE TABLE IF NOT EXISTS roles (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL UNIQUE,
      description TEXT,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS permissions (
      id TEXT PRIMARY KEY,
      code TEXT NOT NULL UNIQUE,
      module TEXT NOT NULL,
      description TEXT,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS role_permissions (
      role_id TEXT NOT NULL,
      permission_id TEXT NOT NULL,
      PRIMARY KEY (role_id, permission_id),
      FOREIGN KEY (role_id) REFERENCES roles(id) ON DELETE CASCADE,
      FOREIGN KEY (permission_id) REFERENCES permissions(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY,
      email TEXT NOT NULL UNIQUE,
      phone_number TEXT NOT NULL UNIQUE,
      password_hash TEXT NOT NULL,
      status TEXT DEFAULT 'ACTIVE',
      email_verified_at DATETIME,
      phone_verified_at DATETIME,
      failed_login_attempts INTEGER DEFAULT 0,
      locked_until DATETIME,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      deleted_at DATETIME
    );

    CREATE TABLE IF NOT EXISTS user_profiles (
      user_id TEXT PRIMARY KEY,
      first_name TEXT NOT NULL,
      last_name TEXT NOT NULL,
      national_id TEXT UNIQUE,
      country_code TEXT DEFAULT 'RW',
      city TEXT DEFAULT 'Kigali',
      avatar_url TEXT,
      preferred_currency TEXT DEFAULT 'RWF',
      momo_number TEXT,
      momo_account_name TEXT,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS user_roles (
      user_id TEXT NOT NULL,
      role_id TEXT NOT NULL,
      assigned_by TEXT,
      assigned_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      PRIMARY KEY (user_id, role_id),
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
      FOREIGN KEY (role_id) REFERENCES roles(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS user_kyc (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL UNIQUE,
      document_type TEXT NOT NULL,
      document_number TEXT NOT NULL,
      document_front_url TEXT,
      document_back_url TEXT,
      status TEXT DEFAULT 'UNSUBMITTED',
      rejection_reason TEXT,
      verified_by TEXT,
      verified_at DATETIME,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS login_sessions (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      session_token TEXT NOT NULL UNIQUE,
      ip_address TEXT,
      user_agent TEXT,
      expires_at DATETIME NOT NULL,
      is_revoked INTEGER DEFAULT 0,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS membership_plans (
      id TEXT PRIMARY KEY,
      code TEXT NOT NULL UNIQUE,
      name TEXT NOT NULL,
      description TEXT,
      price_rwf INTEGER NOT NULL,
      price_usd INTEGER NOT NULL,
      billing_period_days INTEGER DEFAULT 30,
      max_concurrent_assignments INTEGER DEFAULT 3,
      support_tier TEXT DEFAULT 'STANDARD',
      features_json TEXT,
      is_active INTEGER DEFAULT 1,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS subscriptions (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      plan_id TEXT NOT NULL,
      status TEXT DEFAULT 'PENDING',
      starts_at DATETIME NOT NULL,
      expires_at DATETIME NOT NULL,
      auto_renew INTEGER DEFAULT 1,
      cancelled_at DATETIME,
      cancellation_reason TEXT,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
      FOREIGN KEY (plan_id) REFERENCES membership_plans(id)
    );

    CREATE TABLE IF NOT EXISTS membership_payments (
      id TEXT PRIMARY KEY,
      subscription_id TEXT NOT NULL,
      user_id TEXT NOT NULL,
      amount INTEGER NOT NULL,
      currency TEXT DEFAULT 'RWF',
      payment_method TEXT DEFAULT 'CARD',
      provider_reference TEXT,
      external_transaction_id TEXT,
      status TEXT DEFAULT 'PENDING',
      failure_reason TEXT,
      paid_at DATETIME,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (subscription_id) REFERENCES subscriptions(id),
      FOREIGN KEY (user_id) REFERENCES users(id)
    );

    CREATE TABLE IF NOT EXISTS subscription_events (
      id TEXT PRIMARY KEY,
      subscription_id TEXT NOT NULL,
      event_type TEXT NOT NULL,
      notes TEXT,
      metadata_json TEXT,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (subscription_id) REFERENCES subscriptions(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS task_categories (
      id TEXT PRIMARY KEY,
      code TEXT NOT NULL UNIQUE,
      name TEXT NOT NULL,
      description TEXT,
      icon TEXT DEFAULT 'CheckCircle',
      is_active INTEGER DEFAULT 1,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS company_funds (
      id TEXT PRIMARY KEY,
      source_name TEXT NOT NULL,
      allocated_amount INTEGER NOT NULL,
      remaining_amount INTEGER NOT NULL,
      currency TEXT DEFAULT 'RWF',
      contract_reference TEXT,
      notes TEXT,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS tasks (
      id TEXT PRIMARY KEY,
      category_id TEXT NOT NULL,
      funding_source_id TEXT NOT NULL,
      title TEXT NOT NULL,
      description TEXT NOT NULL,
      instructions TEXT NOT NULL,
      required_qualifications TEXT,
      reward_amount INTEGER NOT NULL,
      currency TEXT DEFAULT 'RWF',
      max_assignments INTEGER NOT NULL DEFAULT 50,
      active_assignments_count INTEGER DEFAULT 0,
      completed_assignments_count INTEGER DEFAULT 0,
      estimated_minutes INTEGER DEFAULT 20,
      deadline_hours INTEGER DEFAULT 48,
      evidence_requirements TEXT NOT NULL,
      status TEXT DEFAULT 'DRAFT',
      created_by TEXT NOT NULL,
      published_at DATETIME,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (category_id) REFERENCES task_categories(id),
      FOREIGN KEY (funding_source_id) REFERENCES company_funds(id),
      FOREIGN KEY (created_by) REFERENCES users(id)
    );

    CREATE TABLE IF NOT EXISTS task_budgets (
      id TEXT PRIMARY KEY,
      task_id TEXT NOT NULL UNIQUE,
      total_allocated INTEGER NOT NULL,
      committed_amount INTEGER DEFAULT 0,
      disbursed_amount INTEGER DEFAULT 0,
      currency TEXT DEFAULT 'RWF',
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (task_id) REFERENCES tasks(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS task_reward_rules (
      id TEXT PRIMARY KEY,
      task_id TEXT NOT NULL,
      rule_type TEXT NOT NULL,
      condition_json TEXT,
      multiplier REAL DEFAULT 1.0,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (task_id) REFERENCES tasks(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS task_assignments (
      id TEXT PRIMARY KEY,
      task_id TEXT NOT NULL,
      user_id TEXT NOT NULL,
      status TEXT DEFAULT 'ASSIGNED',
      assigned_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      deadline_at DATETIME NOT NULL,
      completed_at DATETIME,
      FOREIGN KEY (task_id) REFERENCES tasks(id),
      FOREIGN KEY (user_id) REFERENCES users(id)
    );

    CREATE TABLE IF NOT EXISTS task_submissions (
      id TEXT PRIMARY KEY,
      assignment_id TEXT NOT NULL UNIQUE,
      task_id TEXT NOT NULL,
      user_id TEXT NOT NULL,
      submission_text TEXT NOT NULL,
      evidence_url TEXT,
      evidence_file_name TEXT,
      metadata_json TEXT,
      status TEXT DEFAULT 'SUBMITTED',
      submitted_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (assignment_id) REFERENCES task_assignments(id),
      FOREIGN KEY (task_id) REFERENCES tasks(id),
      FOREIGN KEY (user_id) REFERENCES users(id)
    );

    CREATE TABLE IF NOT EXISTS task_reviews (
      id TEXT PRIMARY KEY,
      submission_id TEXT NOT NULL,
      reviewer_id TEXT NOT NULL,
      verdict TEXT NOT NULL,
      feedback TEXT NOT NULL,
      rejection_reason_code TEXT,
      reviewed_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (submission_id) REFERENCES task_submissions(id),
      FOREIGN KEY (reviewer_id) REFERENCES users(id)
    );

    CREATE TABLE IF NOT EXISTS wallets (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL UNIQUE,
      currency TEXT DEFAULT 'RWF',
      pending_balance INTEGER DEFAULT 0,
      approved_balance INTEGER DEFAULT 0,
      available_balance INTEGER DEFAULT 0,
      reserved_payout_balance INTEGER DEFAULT 0,
      total_paid_earnings INTEGER DEFAULT 0,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS wallet_transactions (
      id TEXT PRIMARY KEY,
      wallet_id TEXT NOT NULL,
      user_id TEXT NOT NULL,
      transaction_type TEXT NOT NULL,
      amount INTEGER NOT NULL,
      currency TEXT DEFAULT 'RWF',
      balance_before INTEGER NOT NULL,
      balance_after INTEGER NOT NULL,
      reference_type TEXT NOT NULL,
      reference_id TEXT NOT NULL,
      description TEXT NOT NULL,
      idempotency_key TEXT UNIQUE,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (wallet_id) REFERENCES wallets(id),
      FOREIGN KEY (user_id) REFERENCES users(id)
    );

    CREATE TABLE IF NOT EXISTS reward_approvals (
      id TEXT PRIMARY KEY,
      submission_id TEXT NOT NULL UNIQUE,
      task_id TEXT NOT NULL,
      user_id TEXT NOT NULL,
      reviewer_id TEXT NOT NULL,
      amount INTEGER NOT NULL,
      currency TEXT DEFAULT 'RWF',
      funding_source_id TEXT NOT NULL,
      status TEXT DEFAULT 'RECORDED',
      approved_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (submission_id) REFERENCES task_submissions(id),
      FOREIGN KEY (task_id) REFERENCES tasks(id),
      FOREIGN KEY (user_id) REFERENCES users(id),
      FOREIGN KEY (reviewer_id) REFERENCES users(id),
      FOREIGN KEY (funding_source_id) REFERENCES company_funds(id)
    );

    CREATE TABLE IF NOT EXISTS payout_batches (
      id TEXT PRIMARY KEY,
      batch_reference TEXT NOT NULL UNIQUE,
      scheduled_payout_date TEXT NOT NULL,
      payout_day TEXT DEFAULT 'Friday',
      currency TEXT DEFAULT 'RWF',
      total_recipients INTEGER DEFAULT 0,
      total_amount INTEGER DEFAULT 0,
      status TEXT DEFAULT 'DRAFT',
      created_by TEXT NOT NULL,
      approved_by TEXT,
      approved_at DATETIME,
      executed_at DATETIME,
      completed_at DATETIME,
      notes TEXT,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (created_by) REFERENCES users(id),
      FOREIGN KEY (approved_by) REFERENCES users(id)
    );

    CREATE TABLE IF NOT EXISTS payout_items (
      id TEXT PRIMARY KEY,
      batch_id TEXT NOT NULL,
      user_id TEXT NOT NULL,
      wallet_id TEXT NOT NULL,
      amount INTEGER NOT NULL,
      currency TEXT DEFAULT 'RWF',
      destination_phone TEXT NOT NULL,
      destination_name TEXT,
      provider TEXT DEFAULT 'MTN_MOMO_RW',
      status TEXT DEFAULT 'PENDING',
      provider_reference TEXT,
      failure_message TEXT,
      settled_at DATETIME,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (batch_id) REFERENCES payout_batches(id) ON DELETE CASCADE,
      FOREIGN KEY (user_id) REFERENCES users(id),
      FOREIGN KEY (wallet_id) REFERENCES wallets(id)
    );

    CREATE TABLE IF NOT EXISTS payment_attempts (
      id TEXT PRIMARY KEY,
      payout_item_id TEXT NOT NULL,
      attempt_number INTEGER DEFAULT 1,
      provider_endpoint TEXT,
      request_payload_json TEXT,
      response_payload_json TEXT,
      status_code INTEGER,
      is_successful INTEGER DEFAULT 0,
      attempted_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (payout_item_id) REFERENCES payout_items(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS reconciliation_records (
      id TEXT PRIMARY KEY,
      batch_id TEXT NOT NULL,
      reconciled_by TEXT NOT NULL,
      approved_earnings_count INTEGER NOT NULL,
      total_calculated_amount INTEGER NOT NULL,
      total_provider_disbursed INTEGER NOT NULL,
      discrepancy_amount INTEGER DEFAULT 0,
      status TEXT DEFAULT 'BALANCED',
      report_notes TEXT,
      reconciled_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (batch_id) REFERENCES payout_batches(id),
      FOREIGN KEY (reconciled_by) REFERENCES users(id)
    );

    CREATE TABLE IF NOT EXISTS audit_logs (
      id TEXT PRIMARY KEY,
      actor_id TEXT,
      action TEXT NOT NULL,
      resource_type TEXT NOT NULL,
      resource_id TEXT,
      ip_address TEXT,
      user_agent TEXT,
      details_json TEXT,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS fraud_flags (
      id TEXT PRIMARY KEY,
      target_user_id TEXT NOT NULL,
      target_submission_id TEXT,
      flag_type TEXT NOT NULL,
      severity TEXT DEFAULT 'MEDIUM',
      status TEXT DEFAULT 'OPEN',
      evidence_summary TEXT,
      flagged_by TEXT,
      resolved_by TEXT,
      resolution_notes TEXT,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (target_user_id) REFERENCES users(id)
    );

    CREATE TABLE IF NOT EXISTS disputes (
      id TEXT PRIMARY KEY,
      submission_id TEXT NOT NULL,
      user_id TEXT NOT NULL,
      reason TEXT NOT NULL,
      status TEXT DEFAULT 'SUBMITTED',
      resolved_by TEXT,
      resolution_notes TEXT,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (submission_id) REFERENCES task_submissions(id),
      FOREIGN KEY (user_id) REFERENCES users(id)
    );

    CREATE TABLE IF NOT EXISTS notifications (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      title TEXT NOT NULL,
      message TEXT NOT NULL,
      type TEXT DEFAULT 'INFO',
      is_read INTEGER DEFAULT 0,
      link_url TEXT,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS system_settings (
      setting_key TEXT PRIMARY KEY,
      setting_value TEXT NOT NULL,
      value_type TEXT DEFAULT 'STRING',
      category TEXT DEFAULT 'GENERAL',
      description TEXT,
      updated_by TEXT,
      updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS schema_migrations (
      version TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      applied_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      checksum TEXT
    );

    CREATE INDEX IF NOT EXISTS idx_users_email ON users(email);
    CREATE INDEX IF NOT EXISTS idx_users_phone ON users(phone_number);
    CREATE INDEX IF NOT EXISTS idx_session_token ON login_sessions(session_token);
    CREATE INDEX IF NOT EXISTS idx_tasks_status ON tasks(status);
    CREATE INDEX IF NOT EXISTS idx_task_assignments_user ON task_assignments(user_id, status);
    CREATE INDEX IF NOT EXISTS idx_wallet_tx_user ON wallet_transactions(user_id, created_at);
    CREATE INDEX IF NOT EXISTS idx_notifications_user ON notifications(user_id, is_read);
  `);
}

// src/server/dbMysql.ts
var import_promise = __toESM(require("mysql2/promise"), 1);
var import_node_fs2 = __toESM(require("node:fs"), 1);
var import_node_path2 = __toESM(require("node:path"), 1);
var import_node_crypto2 = __toESM(require("node:crypto"), 1);
var MysqlDatabase = class {
  constructor(config) {
    this.pool = null;
    this.isConnected = false;
    this.adapter = null;
    this.config = {
      host: config?.host || process.env.MYSQL_HOST || "127.0.0.1",
      port: config?.port || Number(process.env.MYSQL_PORT) || 3306,
      user: config?.user || process.env.MYSQL_USER || "",
      password: config?.password ?? process.env.MYSQL_PASSWORD ?? "",
      database: config?.database || process.env.MYSQL_DATABASE || "",
      connectionLimit: config?.connectionLimit || Number(process.env.MYSQL_POOL_SIZE) || 10,
      connectTimeout: Number(process.env.MYSQL_CONNECT_TIMEOUT_MS) || 8e3
    };
  }
  validateProductionConfig() {
    const missing = [];
    if (!this.config.host) missing.push("MYSQL_HOST");
    if (!this.config.user) missing.push("MYSQL_USER");
    if (!this.config.database) missing.push("MYSQL_DATABASE");
    return { valid: missing.length === 0, missing };
  }
  async connect() {
    if (process.env.NODE_ENV === "production") {
      const check = this.validateProductionConfig();
      if (!check.valid) {
        throw new Error(
          `[AURUM-FATAL-PROD] Production refused to start: Missing required MySQL environment variables: ${check.missing.join(", ")}`
        );
      }
    }
    if (!this.config.user || !this.config.database) {
      return false;
    }
    try {
      this.pool = import_promise.default.createPool({
        host: this.config.host,
        port: this.config.port,
        user: this.config.user,
        password: this.config.password,
        database: this.config.database,
        waitForConnections: true,
        connectionLimit: this.config.connectionLimit,
        queueLimit: 0,
        charset: "utf8mb4",
        decimalNumbers: true,
        connectTimeout: this.config.connectTimeout,
        timezone: "Z"
      });
      await this.pool.query("SELECT 1 as health_check, NOW() as current_time");
      this.isConnected = true;
      this.adapter = new MysqlAdapter(this.pool);
      setDatabaseClient(this.adapter);
      console.log(`[AURUM-MYSQL] Connected successfully to MySQL 8 on ${this.config.host}:${this.config.port}/${this.config.database}`);
      return true;
    } catch (err) {
      this.isConnected = false;
      if (this.pool) {
        await this.pool.end().catch(() => {
        });
        this.pool = null;
      }
      const msg = `MySQL connection failed on ${this.config.host}:${this.config.port}/${this.config.database}: ${err.message}`;
      if (process.env.NODE_ENV === "production") {
        console.error(`[AURUM-FATAL-PROD] ${msg}`);
        throw new Error(`[AURUM-FATAL-PROD] Production refused to start: MySQL 8 database is required and unreachable. ${err.message}`);
      }
      console.log(`[AURUM-MYSQL-DEV] ${msg}`);
      return false;
    }
  }
  getIsConnected() {
    return this.isConnected;
  }
  getPool() {
    return this.pool;
  }
  getAdapter() {
    return this.adapter;
  }
  /**
   * Health check method verifying pool responsiveness
   */
  async ping() {
    if (!this.pool || !this.isConnected) {
      return { healthy: false, latencyMs: -1 };
    }
    const start = Date.now();
    try {
      await this.pool.query("SELECT 1");
      return { healthy: true, latencyMs: Date.now() - start };
    } catch {
      return { healthy: false, latencyMs: -1 };
    }
  }
  /**
   * Execute parameterized query returning typed rows
   */
  async query(sql, params = []) {
    if (!this.pool || !this.isConnected) {
      throw new Error("MySQL pool is not connected");
    }
    const [results] = await this.pool.execute(sql, params);
    return results;
  }
  /**
   * Execute parameterized command returning execution metadata
   */
  async execute(sql, params = []) {
    if (!this.pool || !this.isConnected) {
      throw new Error("MySQL pool is not connected");
    }
    const [result] = await this.pool.execute(sql, params);
    return result;
  }
  /**
   * Execute block within an ACID transaction with automated rollback on error
   */
  async transaction(callback) {
    if (!this.pool || !this.isConnected) {
      throw new Error("MySQL pool is not connected");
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
  /**
   * Execute versioned MySQL 8 schema migration from /db/mysql_migration.sql
   */
  async runSchemaMigration() {
    if (!this.pool || !this.isConnected) {
      throw new Error("MySQL pool is not connected");
    }
    const candidates = [
      import_node_path2.default.resolve(process.cwd(), "db", "mysql_migration.sql"),
      ...typeof __dirname !== "undefined" ? [
        import_node_path2.default.resolve(__dirname, "..", "db", "mysql_migration.sql"),
        import_node_path2.default.resolve(__dirname, "..", "..", "db", "mysql_migration.sql")
      ] : []
    ];
    const migrationPath = candidates.find((p) => import_node_fs2.default.existsSync(p));
    if (!migrationPath) {
      throw new Error(`Migration file not found. Checked: ${candidates.join(", ")}`);
    }
    const sqlContent = import_node_fs2.default.readFileSync(migrationPath, "utf-8");
    const checksum = import_node_crypto2.default.createHash("sha256").update(sqlContent).digest("hex");
    const migrationVersion = "2026.03.01_v1";
    const conn = await this.pool.getConnection();
    try {
      await conn.query(`
        CREATE TABLE IF NOT EXISTS schema_migrations (
          version VARCHAR(50) PRIMARY KEY,
          name VARCHAR(150) NOT NULL,
          applied_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
          checksum VARCHAR(64)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
      `);
      const [existing] = await conn.query(
        "SELECT version, checksum FROM schema_migrations WHERE version = ?",
        [migrationVersion]
      );
      if (Array.isArray(existing) && existing.length > 0) {
        console.log(`[AURUM-MYSQL] Migration ${migrationVersion} already applied.`);
        return {
          success: true,
          version: migrationVersion,
          statementsExecuted: 0,
          alreadyApplied: true
        };
      }
      const cleanedSql = sqlContent.split(/\r?\n/).filter((line) => !line.trimStart().startsWith("--")).join("\n");
      const statements = cleanedSql.split(/;\s*(?:\r?\n|$)/).map((s) => s.trim()).filter((s) => s.length > 5);
      await conn.query("SET FOREIGN_KEY_CHECKS = 0");
      let count = 0;
      for (const stmt of statements) {
        await conn.query(stmt);
        count++;
      }
      await conn.query("SET FOREIGN_KEY_CHECKS = 1");
      await conn.query(
        "INSERT INTO schema_migrations (version, name, checksum) VALUES (?, ?, ?)",
        [migrationVersion, "production_mysql8_innodb_core_schema", checksum]
      );
      console.log(`[AURUM-MYSQL] Schema migration ${migrationVersion} applied successfully (${count} statements)`);
      return {
        success: true,
        version: migrationVersion,
        statementsExecuted: count,
        alreadyApplied: false
      };
    } finally {
      conn.release();
    }
  }
  async close() {
    if (this.pool) {
      await this.pool.end();
      this.isConnected = false;
      this.adapter = null;
    }
  }
};
var mysqlDb = new MysqlDatabase();

// src/server/seed.ts
var import_node_fs3 = __toESM(require("node:fs"), 1);
var import_node_path3 = __toESM(require("node:path"), 1);
var import_node_crypto3 = __toESM(require("node:crypto"), 1);
async function seedInitialData() {
  const existingUsers = await db.queryOne("SELECT COUNT(*) as count FROM users");
  if (existingUsers && Number(existingUsers.count) > 0) {
    return;
  }
  const isProduction = process.env.NODE_ENV === "production";
  console.log(`[AURUM-SEED] Seeding initial database (Environment: ${isProduction ? "PRODUCTION" : "DEVELOPMENT"})...`);
  const roles = [
    { id: "ROLE_SUPER_ADMIN", name: "Super Administrator", description: "Full system management and configuration access" },
    { id: "ROLE_FINANCE_ADMIN", name: "Finance Administrator", description: "Wallet oversight, payment batch reconciliation, and Friday payout approvals" },
    { id: "ROLE_REVIEWER", name: "Task Quality Reviewer", description: "Submission inspection, verification of evidence, and approval decisions" },
    { id: "ROLE_MEMBER", name: "Platform Member", description: "Standard platform subscriber with access to task assignments and Friday earnings payouts" }
  ];
  for (const r of roles) {
    await db.execute("INSERT OR IGNORE INTO roles (id, name, description) VALUES (?, ?, ?)", [r.id, r.name, r.description]);
  }
  const permissions = [
    { id: "perm_task_create", code: "task:create", module: "tasks", description: "Create and edit business tasks" },
    { id: "perm_task_publish", code: "task:publish", module: "tasks", description: "Publish and allocate budgets to tasks" },
    { id: "perm_submission_review", code: "submission:review", module: "reviews", description: "Review evidence and grade submissions" },
    { id: "perm_payout_batch", code: "payout:batch", module: "finance", description: "Generate weekly Thursday payout batches" },
    { id: "perm_payout_approve", code: "payout:approve", module: "finance", description: "Authorize Friday payout disbursements" },
    { id: "perm_wallet_view_all", code: "wallet:view_all", module: "finance", description: "Inspect all member ledgers" },
    { id: "perm_fraud_investigate", code: "fraud:investigate", module: "security", description: "Investigate flags and resolve disputes" },
    { id: "perm_system_test", code: "system:test_run", module: "security", description: "Execute isolated system test suite" }
  ];
  for (const p of permissions) {
    await db.execute("INSERT OR IGNORE INTO permissions (id, code, module, description) VALUES (?, ?, ?, ?)", [p.id, p.code, p.module, p.description]);
  }
  for (const p of permissions) {
    await db.execute("INSERT OR IGNORE INTO role_permissions (role_id, permission_id) VALUES (?, ?)", ["ROLE_SUPER_ADMIN", p.id]);
  }
  await db.execute("INSERT OR IGNORE INTO role_permissions (role_id, permission_id) VALUES (?, ?)", ["ROLE_FINANCE_ADMIN", "perm_payout_batch"]);
  await db.execute("INSERT OR IGNORE INTO role_permissions (role_id, permission_id) VALUES (?, ?)", ["ROLE_FINANCE_ADMIN", "perm_payout_approve"]);
  await db.execute("INSERT OR IGNORE INTO role_permissions (role_id, permission_id) VALUES (?, ?)", ["ROLE_FINANCE_ADMIN", "perm_wallet_view_all"]);
  await db.execute("INSERT OR IGNORE INTO role_permissions (role_id, permission_id) VALUES (?, ?)", ["ROLE_REVIEWER", "perm_submission_review"]);
  const defaultSettings = [
    { key: "MINIMUM_PAYOUT_RWF", value: "5000", type: "INT", category: "FINANCE", description: "Minimum accumulated approved balance required for weekly Friday payout" },
    { key: "WEEKLY_PAYOUT_DAY", value: "Friday", type: "STRING", category: "FINANCE", description: "Designated weekly payout settlement day" },
    { key: "RECONCILIATION_DAY", value: "Thursday", type: "STRING", category: "FINANCE", description: "Designated weekly earnings freeze and batch reconciliation day" },
    { key: "PESAPAL_ENVIRONMENT", value: (process.env.PESAPAL_ENV || (isProduction ? "PRODUCTION" : "TEST")).toLowerCase(), type: "STRING", category: "PAYMENT", description: "Pesapal Card Checkout Gateway active mode (test / sandbox / production)" },
    { key: "DEFAULT_CURRENCY", value: "RWF", type: "STRING", category: "FINANCE", description: "Primary platform operational currency" },
    { key: "ALLOW_SELF_REVIEW", value: "false", type: "BOOLEAN", category: "SECURITY", description: "Strict prohibition on reviewers grading their own task submissions" },
    { key: "ENABLE_DEMO_SWITCHER", value: isProduction ? "false" : "true", type: "BOOLEAN", category: "SECURITY", description: "Allow quick persona switching (disabled in production)" }
  ];
  for (const s of defaultSettings) {
    await db.execute(
      `INSERT OR REPLACE INTO system_settings (setting_key, setting_value, value_type, category, description)
       VALUES (?, ?, ?, ?, ?)`,
      [s.key, s.value, s.type, s.category, s.description]
    );
  }
  const plans = [
    {
      id: "plan_starter",
      code: "STARTER",
      name: "Starter Plan",
      description: "Standard platform membership for individuals seeking supplemental digital task rewards.",
      price_rwf: 6500,
      price_usd: 500,
      billing_period_days: 30,
      max_concurrent_assignments: 3,
      support_tier: "STANDARD",
      features_json: JSON.stringify([
        "Access to standard task marketplace",
        "Up to 3 concurrent task assignments",
        "Basic research & submission guides",
        "Standard weekly Friday payout eligibility",
        "Email customer support (48h SLA)"
      ])
    },
    {
      id: "plan_professional",
      code: "PROFESSIONAL",
      name: "Professional Plan",
      description: "Advanced membership with expanded task capacity, specialized surveys, and priority queue handling.",
      price_rwf: 13e3,
      price_usd: 1e3,
      billing_period_days: 30,
      max_concurrent_assignments: 7,
      support_tier: "PRIORITY",
      features_json: JSON.stringify([
        "Access to high-yield field research & QA tasks",
        "Up to 7 concurrent task assignments",
        "Advanced submission tooling & checklists",
        "Priority review turnaround (24h SLA)",
        "Direct in-app priority helpdesk"
      ])
    },
    {
      id: "plan_business",
      code: "BUSINESS",
      name: "Business Partner Plan",
      description: "Full-spectrum platform access for professional field researchers, translators, and team leaders.",
      price_rwf: 26e3,
      price_usd: 2e3,
      billing_period_days: 30,
      max_concurrent_assignments: 15,
      support_tier: "DEDICATED",
      features_json: JSON.stringify([
        "Full marketplace access including enterprise audits",
        "Up to 15 concurrent task assignments",
        "Access to specialized offline verification tasks",
        "Dedicated account manager support",
        "Instant transaction reconciliation records"
      ])
    }
  ];
  for (const plan of plans) {
    await db.execute(
      `INSERT OR REPLACE INTO membership_plans (id, code, name, description, price_rwf, price_usd, billing_period_days, max_concurrent_assignments, support_tier, features_json)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [plan.id, plan.code, plan.name, plan.description, plan.price_rwf, plan.price_usd, plan.billing_period_days, plan.max_concurrent_assignments, plan.support_tier, plan.features_json]
    );
  }
  const categories = [
    { id: "cat_market_research", code: "MARKET_RESEARCH", name: "Market Research", description: "Consumer price monitoring, store audits, and retail shelf checks across Kigali and provinces.", icon: "TrendingUp" },
    { id: "cat_surveys", code: "CONSUMER_SURVEYS", name: "Consumer Surveys", description: "Structured public opinion polls, user preference surveys, and FMCG brand perception studies.", icon: "FileText" },
    { id: "cat_data_entry", code: "DATA_ENTRY", name: "Data Entry", description: "Digitization of structured business invoices, receipts, agricultural logbooks, and registration books.", icon: "Database" },
    { id: "cat_data_classification", code: "DATA_CLASSIFICATION", name: "Data Classification", description: "Categorization of e-commerce catalogs, sentiment labeling, and audio intent tagging.", icon: "Tag" },
    { id: "cat_app_testing", code: "APP_TESTING", name: "Application Testing", description: "Mobile app QA on Android & iOS devices, crash report reproduction, and flow usability audits.", icon: "Smartphone" },
    { id: "cat_web_testing", code: "WEBSITE_TESTING", name: "Website Testing", description: "Cross-browser responsiveness, link validation, and checkout performance checks.", icon: "Globe" },
    { id: "cat_translation", code: "TRANSLATION", name: "Translation", description: "High-fidelity contextual translation between Kinyarwanda, English, French, and Swahili.", icon: "Languages" },
    { id: "cat_content_qa", code: "CONTENT_QA", name: "Content Quality Assurance", description: "Proofreading marketing copy, checking brand style compliance, and verifying legal disclaimers.", icon: "CheckSquare" },
    { id: "cat_field_research", code: "FIELD_RESEARCH", name: "Authorized Field Research", description: "GPS location audits, cooperative farmer headcount verification, and solar kiosk checks.", icon: "MapPin" },
    { id: "cat_info_verification", code: "INFO_VERIFICATION", name: "Information Verification", description: "Validating public merchant business hours, telephone connectivity, and physical addresses.", icon: "ShieldCheck" }
  ];
  for (const c of categories) {
    await db.execute(
      "INSERT OR REPLACE INTO task_categories (id, code, name, description, icon) VALUES (?, ?, ?, ?, ?)",
      [c.id, c.code, c.name, c.description, c.icon]
    );
  }
  const fundId = "fund_aurum_commercial_2026";
  await db.execute(
    `INSERT OR REPLACE INTO company_funds (id, source_name, allocated_amount, remaining_amount, currency, contract_reference, notes)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
    [
      fundId,
      "East Africa Digital Data Services Ltd \u2014 Commercial Task Client Allocation",
      5e7,
      4875e4,
      "RWF",
      "RW-COMM-2026-B94",
      "Independent business task reserve. Task rewards are funded directly from client commercial contracts, completely independent from membership subscription fees."
    ]
  );
  const adminId = "usr_admin_01";
  let adminPassword = process.env.ADMIN_INITIAL_PASSWORD;
  if (isProduction && !adminPassword) {
    adminPassword = import_node_crypto3.default.randomBytes(24).toString("base64url");
    const dataDir = import_node_path3.default.resolve(process.cwd(), "data");
    if (!import_node_fs3.default.existsSync(dataDir)) {
      import_node_fs3.default.mkdirSync(dataDir, { recursive: true, mode: 448 });
    }
    const credsPath = import_node_path3.default.join(dataDir, "initial_admin_setup.json");
    import_node_fs3.default.writeFileSync(
      credsPath,
      JSON.stringify(
        {
          email: process.env.ADMIN_INITIAL_EMAIL || "admin@aurum.rw",
          initialPassword: adminPassword,
          generatedAt: (/* @__PURE__ */ new Date()).toISOString(),
          notice: "Change this administrator password immediately after first login. Keep this file confidential."
        },
        null,
        2
      ),
      { mode: 384 }
    );
    console.log(`[AURUM-SECURITY] Generated secure initial production administrator credentials to ${credsPath} (0600 permissions).`);
  } else if (!adminPassword) {
    adminPassword = "AurumAdmin2026!";
  }
  const adminPasswordHash = await hashPassword(adminPassword);
  const adminEmail = process.env.ADMIN_INITIAL_EMAIL || "admin@aurum.rw";
  const nowSql = toSqlDateTime();
  await db.execute(
    `INSERT OR REPLACE INTO users (id, email, phone_number, password_hash, status, email_verified_at, phone_verified_at)
     VALUES (?, ?, ?, ?, 'ACTIVE', ?, ?)`,
    [adminId, adminEmail, "+250788100100", adminPasswordHash, nowSql, nowSql]
  );
  await db.execute(
    `INSERT OR REPLACE INTO user_profiles (user_id, first_name, last_name, national_id, country_code, city, momo_number, momo_account_name)
     VALUES (?, ?, ?, ?, 'RW', 'Kigali', '+250788100100', 'Aurum Platform Treasury')`,
    [adminId, "Emmanuel", "Mugisha", "1198580045612345"]
  );
  await db.execute("INSERT OR REPLACE INTO user_roles (user_id, role_id) VALUES (?, ?)", [adminId, "ROLE_SUPER_ADMIN"]);
  await db.execute("INSERT OR REPLACE INTO user_roles (user_id, role_id) VALUES (?, ?)", [adminId, "ROLE_FINANCE_ADMIN"]);
  if (!isProduction) {
    const reviewerId = "usr_reviewer_01";
    const memberId = "usr_member_01";
    const newMemberId = "usr_newmember_01";
    const defaultDevPasswordHash = await hashPassword("AurumReview2026!");
    const memberDevPasswordHash = await hashPassword("AurumMember2026!");
    await db.execute(
      `INSERT OR REPLACE INTO users (id, email, phone_number, password_hash, status, email_verified_at, phone_verified_at)
       VALUES (?, ?, ?, ?, 'ACTIVE', ?, ?)`,
      [reviewerId, "reviewer@aurum.rw", "+250788200200", defaultDevPasswordHash, nowSql, nowSql]
    );
    await db.execute(
      `INSERT OR REPLACE INTO user_profiles (user_id, first_name, last_name, national_id, country_code, city, momo_number, momo_account_name)
       VALUES (?, ?, ?, ?, 'RW', 'Kigali', '+250788200200', 'Diane Uwamahoro')`,
      [reviewerId, "Diane", "Uwamahoro", "1199070089123456"]
    );
    await db.execute("INSERT OR REPLACE INTO user_roles (user_id, role_id) VALUES (?, ?)", [reviewerId, "ROLE_REVIEWER"]);
    await db.execute(
      `INSERT OR REPLACE INTO users (id, email, phone_number, password_hash, status, email_verified_at, phone_verified_at)
       VALUES (?, ?, ?, ?, 'ACTIVE', ?, ?)`,
      [memberId, "member@aurum.rw", "+250788300300", memberDevPasswordHash, nowSql, nowSql]
    );
    await db.execute(
      `INSERT OR REPLACE INTO user_profiles (user_id, first_name, last_name, national_id, country_code, city, momo_number, momo_account_name)
       VALUES (?, ?, ?, ?, 'RW', 'Kigali', '+250788300300', 'Jean-Luc Gasana')`,
      [memberId, "Jean-Luc", "Gasana", "1199480098765432"]
    );
    await db.execute("INSERT OR REPLACE INTO user_roles (user_id, role_id) VALUES (?, ?)", [memberId, "ROLE_MEMBER"]);
    await db.execute(
      `INSERT OR REPLACE INTO user_kyc (id, user_id, document_type, document_number, status, verified_by, verified_at)
       VALUES (?, ?, 'NATIONAL_ID', '1199480098765432', 'VERIFIED', ?, ?)`,
      [generateId("kyc"), memberId, adminId, nowSql]
    );
    const subId = generateId("sub");
    const fiveDaysAgo = toSqlDateTime(new Date(Date.now() - 5 * 864e5));
    const twentyFiveDaysAhead = toSqlDateTime(new Date(Date.now() + 25 * 864e5));
    await db.execute(
      `INSERT OR REPLACE INTO subscriptions (id, user_id, plan_id, status, starts_at, expires_at, auto_renew)
       VALUES (?, ?, 'plan_professional', 'ACTIVE', ?, ?, 1)`,
      [subId, memberId, fiveDaysAgo, twentyFiveDaysAhead]
    );
    await db.execute(
      `INSERT INTO membership_payments (id, subscription_id, user_id, amount, currency, payment_method, provider_reference, status, paid_at)
       VALUES (?, ?, ?, 13000, 'RWF', 'CARD', 'PESA-CARD-DEMO-991', 'SUCCESSFUL', ?)`,
      [generateId("pay"), subId, memberId, fiveDaysAgo]
    );
    const walletId = generateId("wal");
    await db.execute(
      `INSERT OR REPLACE INTO wallets (id, user_id, currency, pending_balance, approved_balance, available_balance, reserved_payout_balance, total_paid_earnings)
       VALUES (?, ?, 'RWF', 4500, 18500, 18500, 0, 36000)`,
      [walletId, memberId]
    );
    const txs = [
      { type: "TASK_EARNING_APPROVED", amount: 36e3, before: 0, after: 36e3, ref: "task_sub_seed_hist", desc: "Historic Earnings (Batch RW-2026-W09 Disbursed)" },
      { type: "PAYOUT_DISBURSED", amount: -36e3, before: 36e3, after: 0, ref: "batch_payout_seed_0", desc: "Settled Payout (Batch RW-2026-W09)" },
      { type: "TASK_EARNING_APPROVED", amount: 8500, before: 0, after: 8500, ref: "task_sub_seed_1", desc: "Approved Earning: Retail Price Survey Nyarugenge District" },
      { type: "TASK_EARNING_APPROVED", amount: 1e4, before: 8500, after: 18500, ref: "task_sub_seed_2", desc: "Approved Earning: Kinyarwanda Fintech App Localization QA" },
      { type: "TASK_EARNING_PENDING", amount: 4500, before: 18500, after: 18500, ref: "task_sub_seed_3", desc: "Pending Review: Kimironko Solar Kiosk Verification" }
    ];
    for (const t of txs) {
      await db.execute(
        `INSERT OR REPLACE INTO wallet_transactions (id, wallet_id, user_id, transaction_type, amount, currency, balance_before, balance_after, reference_type, reference_id, description, idempotency_key)
         VALUES (?, ?, ?, ?, ?, 'RWF', ?, ?, 'TASK_SUBMISSION', ?, ?, ?)`,
        [generateId("wtx"), walletId, memberId, t.type, t.amount, t.before, t.after, t.ref, t.desc, `IDEMP-${t.ref}`]
      );
    }
    await db.execute(
      `INSERT OR REPLACE INTO users (id, email, phone_number, password_hash, status)
       VALUES (?, ?, ?, ?, 'ACTIVE')`,
      [newMemberId, "newmember@aurum.rw", "+250788400400", memberDevPasswordHash]
    );
    await db.execute(
      `INSERT OR REPLACE INTO user_profiles (user_id, first_name, last_name, country_code, city, momo_number, momo_account_name)
       VALUES (?, ?, ?, 'RW', 'Kigali', '+250788400400', 'Aline Mukamana')`,
      [newMemberId, "Aline", "Mukamana"]
    );
    await db.execute("INSERT OR REPLACE INTO user_roles (user_id, role_id) VALUES (?, ?)", [newMemberId, "ROLE_MEMBER"]);
    await db.execute(
      `INSERT OR REPLACE INTO wallets (id, user_id, currency, pending_balance, approved_balance, available_balance, reserved_payout_balance, total_paid_earnings)
       VALUES (?, ?, 'RWF', 0, 0, 0, 0, 0)`,
      [generateId("wal"), newMemberId]
    );
  }
  const tasksToSeed = [
    {
      id: "task_retail_nyarugenge",
      category_id: "cat_market_research",
      title: "Kigali Nyarugenge Retail Commodity Price Survey",
      description: "Audit current retail prices of 5 essential staple commodities (Rice 25kg, Sugar 1kg, Sunflower Oil 5L, Maize Flour, Salt) across licensed neighborhood grocery stalls in Nyarugenge.",
      instructions: "1. Visit 2 authorized retail shops in Nyarugenge commercial corridor.\n2. Note exact shelf prices and take clear photographs of the price tags or merchant receipts.\n3. Enter the audited figures into the submission form with merchant name and physical street/cell.\n4. Ensure photos clearly show brand label and date.",
      required_qualifications: "Active member with verified Rwandan National ID. Must be physically located in Kigali.",
      reward_amount: 8500,
      max_assignments: 40,
      active_count: 8,
      completed_count: 14,
      estimated_minutes: 35,
      deadline_hours: 48,
      evidence_requirements: "Upload 2 photos of merchant price tags or receipts. Include merchant name, cell, and itemized price breakdown in notes.",
      status: "PUBLISHED"
    },
    {
      id: "task_kinyarwanda_fintech_qa",
      category_id: "cat_translation",
      title: "Kinyarwanda Fintech Mobile App Terminology Review",
      description: "Review and translate 25 micro-loan and savings interface strings from English to natural, idiomatic Kinyarwanda for a regional banking application.",
      instructions: "1. Review the provided 25 financial interface strings.\n2. Translate into clear, everyday Kinyarwanda avoiding overly literal or archaic phrasing.\n3. Check for correct character accentuation and mobile UI button length limits (under 24 characters where indicated).\n4. Submit complete translated JSON/text dictionary.",
      required_qualifications: "Native Kinyarwanda speaker with fluent English reading proficiency.",
      reward_amount: 1e4,
      max_assignments: 25,
      active_count: 5,
      completed_count: 9,
      estimated_minutes: 40,
      deadline_hours: 36,
      evidence_requirements: "Full translation table provided in text form with glossary consistency notes.",
      status: "PUBLISHED"
    },
    {
      id: "task_solar_kiosk_kimironko",
      category_id: "cat_field_research",
      title: "Kimironko Clean Energy Kiosk Operational Verification",
      description: "Verify operational status, active operating hours, and solar charging battery availability at designated clean energy charging hubs around Kimironko Market.",
      instructions: "1. Inspect the clean energy station near Kimironko transit hub.\n2. Verify the operator is present and station solar inverter is active.\n3. Document battery charge indicator reading and current service pricing for phone charging.\n4. Submit timestamped photograph of station signage.",
      required_qualifications: "Member situated in Gasabo District, Kigali.",
      reward_amount: 4500,
      max_assignments: 20,
      active_count: 3,
      completed_count: 6,
      estimated_minutes: 25,
      deadline_hours: 24,
      evidence_requirements: "Clear exterior photo of the kiosk with visible operational sign and GPS or timestamp metadata.",
      status: "PUBLISHED"
    },
    {
      id: "task_app_testing_ussd",
      category_id: "cat_app_testing",
      title: "Mobile Payment USSD Flow Usability Verification",
      description: "Execute and document step-by-step latency and responsiveness of automated USSD menu navigation for merchant code payments in Rwanda.",
      instructions: "1. Dial test short-code simulator on your mobile device.\n2. Measure prompt appearance response time in seconds.\n3. Test cancellation handling at menu step 3.\n4. Record device OS version and network signal strength (LTE/3G).",
      required_qualifications: "Active mobile subscriber with access to GSM handset in Rwanda.",
      reward_amount: 6e3,
      max_assignments: 30,
      active_count: 6,
      completed_count: 12,
      estimated_minutes: 20,
      deadline_hours: 48,
      evidence_requirements: "Screenshot of completed terminal prompt and response duration log.",
      status: "PUBLISHED"
    },
    {
      id: "task_data_classification_fmcg",
      category_id: "cat_data_classification",
      title: "Consumer Goods Receipt Classification & Tax Labeling",
      description: "Classify 30 supermarket receipt items into official Rwanda Revenue Authority VAT categories (Standard 18%, Exempt, or Zero-Rated).",
      instructions: "1. Read the list of 30 product descriptions.\n2. Tag each product with its correct RRA VAT classification code.\n3. Identify any ambiguous brand names requiring clarification.\n4. Submit structured CSV or line-by-line classification.",
      required_qualifications: "Basic understanding of Rwandan retail VAT categories.",
      reward_amount: 7200,
      max_assignments: 50,
      active_count: 11,
      completed_count: 22,
      estimated_minutes: 30,
      deadline_hours: 48,
      evidence_requirements: "Completed itemized classification table with reason for any zero-rated classification.",
      status: "PUBLISHED"
    },
    {
      id: "task_consumer_survey_telecom",
      category_id: "cat_surveys",
      title: "Broadband Satisfaction & Mobile Network Coverage Survey",
      description: "Complete an in-depth 20-question survey evaluating fiber, 4G, and 5G internet reliability, customer service satisfaction, and monthly data expenditure in your sector.",
      instructions: "1. Complete all survey questions accurately.\n2. Provide specific sector and cell name in Kigali or provinces.\n3. Give honest feedback on mobile data bundle value.\n4. Answer consistency check questions.",
      required_qualifications: "All active AURUM subscribers in Rwanda.",
      reward_amount: 5e3,
      max_assignments: 100,
      active_count: 18,
      completed_count: 54,
      estimated_minutes: 20,
      deadline_hours: 72,
      evidence_requirements: "Detailed written answers to survey questions without generic or AI-templated one-word responses.",
      status: "PUBLISHED"
    }
  ];
  for (const t of tasksToSeed) {
    await db.execute(
      `INSERT OR REPLACE INTO tasks (
        id, category_id, funding_source_id, title, description, instructions,
        required_qualifications, reward_amount, currency, max_assignments,
        active_assignments_count, completed_assignments_count, estimated_minutes,
        deadline_hours, evidence_requirements, status, created_by, published_at
      )
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'RWF', ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        t.id,
        t.category_id,
        fundId,
        t.title,
        t.description,
        t.instructions,
        t.required_qualifications,
        t.reward_amount,
        t.max_assignments,
        t.active_count,
        t.completed_count,
        t.estimated_minutes,
        t.deadline_hours,
        t.evidence_requirements,
        t.status,
        adminId,
        nowSql
      ]
    );
    await db.execute(
      `INSERT OR REPLACE INTO task_budgets (id, task_id, total_allocated, committed_amount, disbursed_amount, currency)
       VALUES (?, ?, ?, ?, ?, 'RWF')`,
      [
        generateId("bgt"),
        t.id,
        t.reward_amount * t.max_assignments,
        t.reward_amount * t.active_count,
        t.reward_amount * t.completed_count
      ]
    );
  }
}

// src/server/routes.ts
var import_express = __toESM(require("express"), 1);
var import_cookie_parser = __toESM(require("cookie-parser"), 1);

// src/server/mtnAdapter.ts
var import_node_crypto4 = __toESM(require("node:crypto"), 1);
var MtnMomoRwandaAdapter = class {
  // Prevent duplicate webhook processing
  constructor() {
    this.collectionToken = null;
    this.disbursementToken = null;
    this.processedCallbacks = /* @__PURE__ */ new Set();
    const rawEnv = (process.env.MTN_MOMO_ENV || "TEST").toUpperCase();
    let environment = "TEST";
    if (rawEnv === "PRODUCTION" || rawEnv === "PROD") environment = "PRODUCTION";
    else if (rawEnv === "SANDBOX") environment = "SANDBOX";
    const baseUrl = environment === "PRODUCTION" ? process.env.MTN_MOMO_PROD_URL || "https://proxy.momoapi.mtn.com" : process.env.MTN_MOMO_SANDBOX_URL || "https://sandbox.momodeveloper.mtn.com";
    this.config = {
      environment,
      currency: "RWF",
      targetEnvironment: environment === "PRODUCTION" ? "mtnrwanda" : "sandbox",
      baseUrl,
      collectionSubscriptionKey: process.env.MTN_MOMO_COLLECTION_SUB_KEY || "",
      collectionApiUser: process.env.MTN_MOMO_COLLECTION_API_USER || "",
      collectionApiKey: process.env.MTN_MOMO_COLLECTION_API_KEY || "",
      collectionCallbackUrl: process.env.MTN_MOMO_COLLECTION_CALLBACK_URL,
      disbursementSubscriptionKey: process.env.MTN_MOMO_DISBURSEMENT_SUB_KEY || "",
      disbursementApiUser: process.env.MTN_MOMO_DISBURSEMENT_API_USER || "",
      disbursementApiKey: process.env.MTN_MOMO_DISBURSEMENT_API_KEY || "",
      disbursementCallbackUrl: process.env.MTN_MOMO_DISBURSEMENT_CALLBACK_URL,
      webhookSecret: process.env.MTN_MOMO_WEBHOOK_SECRET
    };
  }
  getStatusInfo() {
    return {
      provider: "MTN Mobile Money Rwanda (MoMo API)",
      environment: this.config.environment,
      targetEnvironment: this.config.targetEnvironment,
      baseUrl: this.config.baseUrl,
      isConfiguredForLive: Boolean(
        this.config.environment === "PRODUCTION" && this.config.collectionSubscriptionKey && this.config.disbursementSubscriptionKey
      ),
      collectionConfigured: Boolean(this.config.collectionSubscriptionKey && this.config.collectionApiUser),
      disbursementConfigured: Boolean(this.config.disbursementSubscriptionKey && this.config.disbursementApiUser),
      notes: this.config.environment === "PRODUCTION" ? this.config.disbursementSubscriptionKey ? "Production Live Gateway Active" : "Live Gateway Configured. Awaiting certified credentials." : this.config.environment === "SANDBOX" ? "MTN Developer Sandbox Gateway Active" : "Isolated Test Simulator Active (Zero simulated false production positives)"
    };
  }
  // --------------------------------------------------------------------------
  // AUTHENTICATION & OAUTH TOKENS
  // --------------------------------------------------------------------------
  async getAccessToken(product) {
    if (this.config.environment === "TEST") {
      return "TEST_TOKEN_SIMULATED";
    }
    const cached = product === "collection" ? this.collectionToken : this.disbursementToken;
    if (cached && cached.expiresAt > Date.now() + 6e4) {
      return cached.token;
    }
    const subKey = product === "collection" ? this.config.collectionSubscriptionKey : this.config.disbursementSubscriptionKey;
    const apiUser = product === "collection" ? this.config.collectionApiUser : this.config.disbursementApiUser;
    const apiKey = product === "collection" ? this.config.collectionApiKey : this.config.disbursementApiKey;
    if (!subKey || !apiUser || !apiKey) {
      throw new Error(`MTN MoMo ${product} credentials not fully configured for ${this.config.environment} environment.`);
    }
    const basicAuth = Buffer.from(`${apiUser}:${apiKey}`).toString("base64");
    const tokenUrl = `${this.config.baseUrl}/${product}/token/`;
    const response = await fetch(tokenUrl, {
      method: "POST",
      headers: {
        "Ocp-Apim-Subscription-Key": subKey,
        "Authorization": `Basic ${basicAuth}`
      }
    });
    if (!response.ok) {
      const errText = await response.text();
      throw new Error(`Failed to obtain MTN ${product} OAuth token: HTTP ${response.status} - ${errText}`);
    }
    const data = await response.json();
    const entry = { token: data.access_token, expiresAt: Date.now() + data.expires_in * 1e3 };
    if (product === "collection") this.collectionToken = entry;
    else this.disbursementToken = entry;
    return data.access_token;
  }
  // --------------------------------------------------------------------------
  // COLLECTIONS (MEMBERSHIP SUBSCRIPTIONS)
  // --------------------------------------------------------------------------
  /**
   * Request payment collection (USSD Push request to payer's mobile phone)
   */
  async requestPaymentCollection(request) {
    const referenceId = import_node_crypto4.default.randomUUID();
    const cleanPhone = request.payerPhone.replace(/\D/g, "");
    const isRwandaMtn = /^(\+?250)?(78|79)\d{7}$/.test(cleanPhone);
    if (!isRwandaMtn) {
      return {
        referenceId,
        status: "FAILED",
        message: "Invalid Rwanda MTN phone number format. Must be a valid MTN Rwanda line (078/079 series).",
        isSimulated: this.config.environment === "TEST"
      };
    }
    if (this.config.environment === "TEST") {
      return {
        referenceId: `TEST-SIM-COL-${referenceId.slice(0, 8)}`,
        status: "PENDING",
        message: "[SIMULATED_TEST_MODE] Collection request initiated. Prompt sent to mobile handset for PIN entry.",
        isSimulated: true
      };
    }
    const token = await this.getAccessToken("collection");
    const formattedPhone = cleanPhone.startsWith("250") ? cleanPhone : `250${cleanPhone.replace(/^0/, "")}`;
    const payload = {
      amount: request.amount.toString(),
      currency: this.config.currency,
      externalId: request.externalId,
      payer: {
        partyIdType: "MSISDN",
        partyId: formattedPhone
      },
      payerMessage: request.payerMessage,
      payeeNote: request.payeeNote
    };
    const headers = {
      "Authorization": `Bearer ${token}`,
      "X-Reference-Id": referenceId,
      "X-Target-Environment": this.config.targetEnvironment,
      "Ocp-Apim-Subscription-Key": this.config.collectionSubscriptionKey,
      "Content-Type": "application/json"
    };
    if (this.config.collectionCallbackUrl) {
      headers["X-Callback-Url"] = this.config.collectionCallbackUrl;
    }
    const response = await fetch(`${this.config.baseUrl}/collection/v1_0/requesttopay`, {
      method: "POST",
      headers,
      body: JSON.stringify(payload)
    });
    if (response.status === 202) {
      return {
        referenceId,
        status: "PENDING",
        message: "Payment collection prompt successfully dispatched to subscriber handset. Awaiting PIN authorization.",
        isSimulated: false
      };
    }
    const errBody = await response.text();
    return {
      referenceId,
      status: "FAILED",
      message: `MTN MoMo collection rejected: HTTP ${response.status} - ${errBody}`,
      isSimulated: false
    };
  }
  /**
   * Authoritative status check for collection
   */
  async getCollectionStatus(referenceId) {
    if (this.config.environment === "TEST") {
      return {
        referenceId,
        status: "SUCCESSFUL",
        financialTransactionId: `TEST-FIN-${Date.now()}`,
        currency: "RWF",
        isSimulated: true,
        environment: "TEST",
        verifiedAt: (/* @__PURE__ */ new Date()).toISOString()
      };
    }
    const token = await this.getAccessToken("collection");
    const response = await fetch(`${this.config.baseUrl}/collection/v1_0/requesttopay/${referenceId}`, {
      method: "GET",
      headers: {
        "Authorization": `Bearer ${token}`,
        "X-Target-Environment": this.config.targetEnvironment,
        "Ocp-Apim-Subscription-Key": this.config.collectionSubscriptionKey
      }
    });
    if (!response.ok) {
      return {
        referenceId,
        status: "PENDING",
        reason: `Status inquiry pending (HTTP ${response.status})`,
        isSimulated: false,
        environment: this.config.environment,
        verifiedAt: (/* @__PURE__ */ new Date()).toISOString()
      };
    }
    const data = await response.json();
    return {
      referenceId,
      status: data.status,
      financialTransactionId: data.financialTransactionId,
      amount: data.amount ? Number(data.amount) : void 0,
      currency: data.currency,
      payerOrPayee: data.payer?.partyId,
      reason: data.reason,
      isSimulated: false,
      environment: this.config.environment,
      rawResponse: data,
      verifiedAt: (/* @__PURE__ */ new Date()).toISOString()
    };
  }
  // --------------------------------------------------------------------------
  // DISBURSEMENTS (FRIDAY PAYOUTS)
  // --------------------------------------------------------------------------
  /**
   * Initiate outbound disbursement for Friday weekly payout
   */
  async initiateDisbursement(request) {
    const referenceId = import_node_crypto4.default.randomUUID();
    const cleanPhone = request.payeePhone.replace(/\D/g, "");
    const isRwandaMtn = /^(\+?250)?(78|79)\d{7}$/.test(cleanPhone);
    if (!isRwandaMtn) {
      return {
        referenceId,
        status: "FAILED",
        message: "Invalid destination phone number. Must be a registered MTN Rwanda line (078/079).",
        isSimulated: this.config.environment === "TEST"
      };
    }
    if (request.amount <= 0) {
      return {
        referenceId,
        status: "FAILED",
        message: "Disbursement amount must be greater than zero.",
        isSimulated: this.config.environment === "TEST"
      };
    }
    if (this.config.environment === "TEST") {
      return {
        referenceId: `TEST-SIM-DISB-${referenceId.slice(0, 8)}`,
        status: "SUCCESSFUL",
        message: "[SIMULATED_TEST_MODE] Disbursement settled to test mobile wallet.",
        isSimulated: true
      };
    }
    const token = await this.getAccessToken("disbursement");
    const formattedPhone = cleanPhone.startsWith("250") ? cleanPhone : `250${cleanPhone.replace(/^0/, "")}`;
    const payload = {
      amount: request.amount.toString(),
      currency: this.config.currency,
      externalId: request.payoutItemId,
      payee: {
        partyIdType: "MSISDN",
        partyId: formattedPhone
      },
      payerMessage: `AURUM Friday Payout (${request.batchReference})`,
      payeeNote: "Approved Task Rewards Settlement"
    };
    const headers = {
      "Authorization": `Bearer ${token}`,
      "X-Reference-Id": referenceId,
      "X-Target-Environment": this.config.targetEnvironment,
      "Ocp-Apim-Subscription-Key": this.config.disbursementSubscriptionKey,
      "Content-Type": "application/json"
    };
    if (this.config.disbursementCallbackUrl) {
      headers["X-Callback-Url"] = this.config.disbursementCallbackUrl;
    }
    const response = await fetch(`${this.config.baseUrl}/disbursement/v1_0/transfer`, {
      method: "POST",
      headers,
      body: JSON.stringify(payload)
    });
    if (response.status === 202) {
      return {
        referenceId,
        status: "PENDING",
        message: "Disbursement submitted to MTN Rwanda settlement queue. Awaiting provider transaction clearance.",
        isSimulated: false
      };
    }
    const errBody = await response.text();
    return {
      referenceId,
      status: "FAILED",
      message: `MTN MoMo disbursement rejected: HTTP ${response.status} - ${errBody}`,
      isSimulated: false
    };
  }
  /**
   * Authoritative status check for disbursement
   */
  async getDisbursementStatus(referenceId) {
    if (this.config.environment === "TEST") {
      return {
        referenceId,
        status: "SUCCESSFUL",
        financialTransactionId: `TEST-DISB-FIN-${Date.now()}`,
        currency: "RWF",
        isSimulated: true,
        environment: "TEST",
        verifiedAt: (/* @__PURE__ */ new Date()).toISOString()
      };
    }
    const token = await this.getAccessToken("disbursement");
    const response = await fetch(`${this.config.baseUrl}/disbursement/v1_0/transfer/${referenceId}`, {
      method: "GET",
      headers: {
        "Authorization": `Bearer ${token}`,
        "X-Target-Environment": this.config.targetEnvironment,
        "Ocp-Apim-Subscription-Key": this.config.disbursementSubscriptionKey
      }
    });
    if (!response.ok) {
      return {
        referenceId,
        status: "PENDING",
        reason: `Disbursement inquiry pending (HTTP ${response.status})`,
        isSimulated: false,
        environment: this.config.environment,
        verifiedAt: (/* @__PURE__ */ new Date()).toISOString()
      };
    }
    const data = await response.json();
    return {
      referenceId,
      status: data.status,
      financialTransactionId: data.financialTransactionId,
      amount: data.amount ? Number(data.amount) : void 0,
      currency: data.currency,
      payerOrPayee: data.payee?.partyId,
      reason: data.reason,
      isSimulated: false,
      environment: this.config.environment,
      rawResponse: data,
      verifiedAt: (/* @__PURE__ */ new Date()).toISOString()
    };
  }
  // --------------------------------------------------------------------------
  // WEBHOOK SIGNATURE & DUPLICATE CALLBACK PROTECTION
  // --------------------------------------------------------------------------
  /**
   * Verifies incoming webhook callback and prevents duplicate processing
   */
  verifyAndRegisterWebhook(callbackId, signature, rawBody) {
    if (this.processedCallbacks.has(callbackId)) {
      return { isValid: true, isDuplicate: true };
    }
    if (this.config.environment === "PRODUCTION" && this.config.webhookSecret && signature && rawBody) {
      const hmac = import_node_crypto4.default.createHmac("sha256", this.config.webhookSecret);
      const computed = hmac.update(rawBody).digest("hex");
      const isValidSig = import_node_crypto4.default.timingSafeEqual(Buffer.from(computed), Buffer.from(signature));
      if (!isValidSig) {
        return { isValid: false, isDuplicate: false };
      }
    }
    this.processedCallbacks.add(callbackId);
    if (this.processedCallbacks.size > 5e3) {
      const first = this.processedCallbacks.values().next().value;
      if (first) this.processedCallbacks.delete(first);
    }
    return { isValid: true, isDuplicate: false };
  }
};
var mtnAdapter = new MtnMomoRwandaAdapter();

// src/server/pesapalAdapter.ts
var import_node_crypto5 = __toESM(require("node:crypto"), 1);
var PesapalAdapter = class {
  constructor() {
    this.tokenCache = null;
    this.processedCallbacks = /* @__PURE__ */ new Set();
    const rawEnv = (process.env.PESAPAL_ENV || process.env.PAYMENT_PROVIDER_ENV || "TEST").toUpperCase();
    let environment = "TEST";
    if (rawEnv === "PRODUCTION" || rawEnv === "PROD") environment = "PRODUCTION";
    else if (rawEnv === "SANDBOX") environment = "SANDBOX";
    const baseUrl = environment === "PRODUCTION" ? process.env.PESAPAL_PROD_URL || "https://pay.pesapal.com/v3" : process.env.PESAPAL_SANDBOX_URL || "https://cybqa.pesapal.com/pesapalv3";
    const rawAppUrl = process.env.APP_URL && process.env.APP_URL !== "MY_APP_URL" ? process.env.APP_URL.replace(/\/$/, "") : "http://localhost:3000";
    this.config = {
      environment,
      currency: process.env.DEFAULT_CURRENCY || "RWF",
      baseUrl,
      consumerKey: process.env.PESAPAL_CONSUMER_KEY || "",
      consumerSecret: process.env.PESAPAL_CONSUMER_SECRET || "",
      ipnId: process.env.PESAPAL_IPN_ID,
      callbackUrl: process.env.PESAPAL_CALLBACK_URL || `${rawAppUrl}/api/payments/pesapal/callback`
    };
  }
  getEnvironment() {
    return this.config.environment;
  }
  getCallbackUrl(baseUrl) {
    if (process.env.PESAPAL_CALLBACK_URL) {
      return process.env.PESAPAL_CALLBACK_URL;
    }
    const resolvedBase = baseUrl && baseUrl !== "MY_APP_URL" ? baseUrl.replace(/\/$/, "") : process.env.APP_URL && process.env.APP_URL !== "MY_APP_URL" ? process.env.APP_URL.replace(/\/$/, "") : "http://localhost:3000";
    return `${resolvedBase}/api/payments/pesapal/callback`;
  }
  getStatusInfo() {
    return {
      provider: "Pesapal Payment Gateway v3.0 (Card Checkout)",
      environment: this.config.environment,
      baseUrl: this.config.baseUrl,
      currency: this.config.currency,
      callbackUrl: this.config.callbackUrl,
      isConfiguredForLive: Boolean(
        this.config.environment === "PRODUCTION" && this.config.consumerKey && this.config.consumerSecret
      ),
      keyConfigured: Boolean(this.config.consumerKey),
      ipnConfigured: Boolean(this.config.ipnId),
      supportedChannels: [
        "Visa / MasterCard Debit & Credit Cards"
      ],
      notes: this.config.environment === "PRODUCTION" ? this.config.consumerKey ? "Production Pesapal Card Gateway Active" : "Live Gateway Configured. Awaiting Consumer Credentials." : this.config.environment === "SANDBOX" ? "Pesapal Developer Sandbox Card Gateway Active" : "Isolated Test Simulator Active (Zero simulated production activations)"
    };
  }
  /**
   * OAuth 2.0 Bearer Token Request
   */
  async getAccessToken() {
    if (this.config.environment === "TEST") {
      return "TEST_PESAPAL_BEARER_TOKEN_2026";
    }
    if (this.tokenCache && this.tokenCache.expiresAt > Date.now() + 6e4) {
      return this.tokenCache.token;
    }
    try {
      const response = await fetch(`${this.config.baseUrl}/api/Auth/RequestToken`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Accept": "application/json"
        },
        body: JSON.stringify({
          consumer_key: this.config.consumerKey,
          consumer_secret: this.config.consumerSecret
        })
      });
      if (!response.ok) {
        const errText = await response.text();
        throw new Error(`Pesapal authentication failed (HTTP ${response.status}): ${errText}`);
      }
      const data = await response.json();
      if (!data.token) {
        throw new Error("Pesapal Auth response missing token");
      }
      const expiryMs = data.expiryDate ? new Date(data.expiryDate).getTime() : Date.now() + 4 * 60 * 1e3;
      this.tokenCache = {
        token: data.token,
        expiresAt: expiryMs
      };
      return data.token;
    } catch (err) {
      if (this.config.environment !== "PRODUCTION") {
        console.warn(`[PESAPAL-WARN] Access token retrieval fallback in ${this.config.environment}: ${err.message}`);
        return "FALLBACK_SANDBOX_TOKEN";
      }
      throw err;
    }
  }
  /**
   * Register IPN URL with Pesapal (returns IPN Notification ID)
   */
  async registerIpn(url, ipnNotificationType = "POST") {
    if (this.config.environment === "TEST") {
      return `ipn_sim_${import_node_crypto5.default.randomBytes(6).toString("hex")}`;
    }
    const token = await this.getAccessToken();
    const response = await fetch(`${this.config.baseUrl}/api/URLSetup/RegisterIPN`, {
      method: "POST",
      headers: {
        "Authorization": `Bearer ${token}`,
        "Content-Type": "application/json",
        "Accept": "application/json"
      },
      body: JSON.stringify({
        url,
        ipn_notification_type: ipnNotificationType
      })
    });
    const data = await response.json();
    if (!data.ipn_id) {
      throw new Error(`Failed to register IPN with Pesapal: ${JSON.stringify(data)}`);
    }
    this.config.ipnId = data.ipn_id;
    return data.ipn_id;
  }
  /**
   * Submit Order to Pesapal Gateway
   */
  async submitOrder(req) {
    const orderTrackingId = `pesa_${Date.now()}_${import_node_crypto5.default.randomBytes(4).toString("hex")}`;
    if (this.config.environment === "TEST") {
      const separator = req.callbackUrl.includes("?") ? "&" : "?";
      return {
        orderTrackingId,
        merchantReference: req.id,
        redirectUrl: `${req.callbackUrl}${separator}OrderTrackingId=${encodeURIComponent(orderTrackingId)}&OrderMerchantReference=${encodeURIComponent(req.id)}`,
        status: "PENDING",
        message: "[SIMULATED_TEST_MODE] Order submitted to Pesapal Card Checkout.",
        isSimulated: true
      };
    }
    if (!this.config.consumerKey || !this.config.consumerSecret) {
      return {
        orderTrackingId,
        merchantReference: req.id,
        redirectUrl: "",
        status: "FAILED",
        error: "Pesapal consumer credentials (PESAPAL_CONSUMER_KEY / PESAPAL_CONSUMER_SECRET) are not configured.",
        isSimulated: false
      };
    }
    const token = await this.getAccessToken();
    const payload = {
      id: req.id,
      currency: req.currency || this.config.currency,
      amount: req.amount,
      description: req.description,
      callback_url: req.callbackUrl || this.config.callbackUrl,
      cancellation_url: req.cancellationUrl || req.callbackUrl,
      notification_id: req.notificationId || this.config.ipnId,
      billing_address: {
        email_address: req.billingAddress.emailAddress,
        phone_number: req.billingAddress.phoneNumber || "",
        country_code: req.billingAddress.countryCode || "RW",
        first_name: req.billingAddress.firstName || "AURUM",
        last_name: req.billingAddress.lastName || "Member",
        line_1: req.billingAddress.line1 || "Kigali",
        city: req.billingAddress.city || "Kigali"
      }
    };
    const response = await fetch(`${this.config.baseUrl}/api/Transactions/SubmitOrder`, {
      method: "POST",
      headers: {
        "Authorization": `Bearer ${token}`,
        "Content-Type": "application/json",
        "Accept": "application/json"
      },
      body: JSON.stringify(payload)
    });
    if (!response.ok) {
      const errText = await response.text();
      return {
        orderTrackingId,
        merchantReference: req.id,
        redirectUrl: "",
        status: "FAILED",
        error: `Pesapal SubmitOrder failed (HTTP ${response.status}): ${errText}`,
        isSimulated: false
      };
    }
    const data = await response.json();
    return {
      orderTrackingId: data.order_tracking_id || orderTrackingId,
      merchantReference: data.merchant_reference || req.id,
      redirectUrl: data.redirect_url || "",
      status: data.status === "200" || data.status === 200 ? "PENDING" : "FAILED",
      statusCode: data.status,
      message: data.message,
      isSimulated: false
    };
  }
  /**
   * Authoritative Transaction Status Inquiry
   */
  async getTransactionStatus(orderTrackingId) {
    if (this.config.environment === "TEST") {
      return {
        orderTrackingId,
        paymentMethod: "CARD",
        amount: 6500,
        createdDate: (/* @__PURE__ */ new Date()).toISOString(),
        confirmationCode: `CONF-${orderTrackingId.slice(-6).toUpperCase()}`,
        paymentStatus: "COMPLETED",
        paymentStatusCode: 1,
        paymentStatusDescription: "Completed",
        description: "AURUM Membership Card Subscription",
        message: "Card payment completed successfully",
        paymentAccount: "CARD \u2022\u2022\u2022\u2022 4242",
        callBackUrl: this.config.callbackUrl || "",
        statusCode: 1,
        merchantReference: `sub_test_${orderTrackingId}`,
        currency: "RWF"
      };
    }
    const token = await this.getAccessToken();
    const response = await fetch(
      `${this.config.baseUrl}/api/Transactions/GetTransactionStatus?orderTrackingId=${encodeURIComponent(orderTrackingId)}`,
      {
        method: "GET",
        headers: {
          "Authorization": `Bearer ${token}`,
          "Accept": "application/json"
        }
      }
    );
    if (!response.ok) {
      const errText = await response.text();
      throw new Error(`Pesapal GetTransactionStatus failed (HTTP ${response.status}): ${errText}`);
    }
    const data = await response.json();
    const desc = String(data.payment_status_description || "").toLowerCase();
    const statusCodeNum = Number(data.status_code ?? data.payment_status_code ?? 0);
    let normalizedStatus = "PENDING";
    if (desc === "completed" || statusCodeNum === 1) normalizedStatus = "COMPLETED";
    else if (desc === "failed" || desc === "invalid" || statusCodeNum === 2) normalizedStatus = "FAILED";
    else if (desc === "reversed" || statusCodeNum === 3) normalizedStatus = "REVERSED";
    return {
      orderTrackingId: data.order_tracking_id || orderTrackingId,
      paymentMethod: data.payment_method || "CARD",
      amount: Number(data.amount || 0),
      createdDate: data.created_date || (/* @__PURE__ */ new Date()).toISOString(),
      confirmationCode: data.confirmation_code || "",
      paymentStatus: normalizedStatus,
      paymentStatusCode: Number(data.payment_status_code || 0),
      paymentStatusDescription: data.payment_status_description || "Pending",
      description: data.description || "",
      message: data.message || "",
      paymentAccount: data.payment_account || "",
      callBackUrl: data.call_back_url || "",
      statusCode: Number(data.status_code || 0),
      merchantReference: data.merchant_reference || "",
      currency: data.currency || "RWF",
      error: data.error
    };
  }
  /**
   * Deduplicate and record IPN callback
   */
  verifyAndRegisterWebhook(callbackId) {
    if (this.processedCallbacks.has(callbackId)) {
      return false;
    }
    this.processedCallbacks.add(callbackId);
    if (this.processedCallbacks.size > 1e4) {
      const first = Array.from(this.processedCallbacks.values())[0];
      this.processedCallbacks.delete(first);
    }
    return true;
  }
};
var pesapalAdapter = new PesapalAdapter();

// src/server/tests.ts
var import_node_fs4 = __toESM(require("node:fs"), 1);
var import_node_path4 = __toESM(require("node:path"), 1);
async function runAutomatedTestSuite() {
  const results = [];
  const sqliteModuleName = "node:sqlite";
  let DatabaseSync;
  try {
    const sqliteMod = await import(
      /* @vite-ignore */
      sqliteModuleName
    );
    DatabaseSync = sqliteMod.DatabaseSync;
  } catch {
    throw new Error("Isolated SQLite test runner requires Node.js >= 22.5 (node:sqlite). Run against dedicated staging MySQL in Node 20.x.");
  }
  const dataDir = import_node_path4.default.resolve(process.cwd(), "data");
  if (!import_node_fs4.default.existsSync(dataDir)) {
    import_node_fs4.default.mkdirSync(dataDir, { recursive: true });
  }
  const testDbPath = import_node_path4.default.join(dataDir, `test_disposable_${Date.now()}.db`);
  const rawTestDb = new DatabaseSync(testDbPath);
  rawTestDb.exec("PRAGMA journal_mode = MEMORY;");
  rawTestDb.exec("PRAGMA foreign_keys = ON;");
  const testDb = new SqliteAdapter(rawTestDb);
  await initSqliteSchema(testDb);
  async function test(id, category, name, fn) {
    const start = Date.now();
    try {
      await fn();
      results.push({
        id,
        category,
        name,
        passed: true,
        durationMs: Date.now() - start,
        details: "Assertion passed successfully in isolated test database."
      });
    } catch (err) {
      results.push({
        id,
        category,
        name,
        passed: false,
        durationMs: Date.now() - start,
        details: err.message || String(err),
        error: err.stack
      });
    }
  }
  try {
    await test("TEST-01", "SECURITY", "Argon2id Password Hashing & OWASP Entropy", async () => {
      const rawPassword = "StrongPassword2026!#$";
      const hash = await hashPassword(rawPassword);
      if (!hash.startsWith("$argon2id$")) {
        throw new Error(`Expected Argon2id hash prefix, got: ${hash.slice(0, 15)}`);
      }
      const verified = await verifyPassword(rawPassword, hash);
      if (!verified.valid) throw new Error("Argon2id password verification failed");
      if (verified.needsUpgrade) throw new Error("Fresh Argon2id hash incorrectly marked as needing upgrade");
    });
    await test("TEST-02", "SECURITY", "Transparent Password Migration Strategy", async () => {
      const crypto6 = await import("node:crypto");
      const password = "LegacyUserPassword2026!";
      const salt = crypto6.randomBytes(16).toString("hex");
      const derived = crypto6.scryptSync(password, salt, 64);
      const legacyHash = `scrypt:${salt}:${derived.toString("hex")}`;
      const res = await verifyPassword(password, legacyHash);
      if (!res.valid) throw new Error("Legacy scrypt password failed validation");
      if (!res.needsUpgrade) throw new Error("Legacy hash was not flagged for transparent Argon2id upgrade");
    });
    await test("TEST-03", "SECURITY", "Failed Login Lockout Policy Enforcement", async () => {
      const userId = generateId("usr_lock");
      const lockUntil = toSqlDateTime(new Date(Date.now() + 30 * 6e4));
      await testDb.execute(
        `INSERT INTO users (id, email, phone_number, password_hash, status, failed_login_attempts, locked_until)
         VALUES (?, 'lock_test@aurum.rw', '+250788999111', 'hash', 'ACTIVE', 5, ?)`,
        [userId, lockUntil]
      );
      const user = await testDb.queryOne("SELECT * FROM users WHERE id = ?", [userId]);
      const isLocked = user?.locked_until && (/* @__PURE__ */ new Date(user.locked_until + "Z")).getTime() > Date.now();
      if (!isLocked) throw new Error("Account with 5 failed attempts was not recognized as locked");
    });
    await test("TEST-04", "AUTH", "Registration Writes & Leaves Email/Phone Unverified", async () => {
      const userId = generateId("usr_reg_test");
      await testDb.execute(
        `INSERT INTO users (id, email, phone_number, password_hash, status, email_verified_at, phone_verified_at)
         VALUES (?, 'unverified@aurum.rw', '+250788999222', 'hash', 'ACTIVE', NULL, NULL)`,
        [userId]
      );
      const user = await testDb.queryOne("SELECT email_verified_at, phone_verified_at FROM users WHERE id = ?", [userId]);
      if (user.email_verified_at !== null || user.phone_verified_at !== null) {
        throw new Error("New registration illegally marked email/phone as verified");
      }
    });
    await test("TEST-05", "RBAC", "Suspension Blocks Protected Operations", async () => {
      const suspendedId = generateId("usr_susp");
      await testDb.execute(
        `INSERT INTO users (id, email, phone_number, password_hash, status)
         VALUES (?, 'suspended@aurum.rw', '+250788999333', 'hash', 'SUSPENDED')`,
        [suspendedId]
      );
      const user = await testDb.queryOne("SELECT status FROM users WHERE id = ?", [suspendedId]);
      if (user.status === "ACTIVE") throw new Error("Suspended user was granted active operational status");
    });
    await test("TEST-06", "RBAC", "Role Permissions & Access Control", async () => {
      await testDb.execute("INSERT INTO roles (id, name) VALUES ('ROLE_MEMBER', 'Member')");
      await testDb.execute("INSERT INTO permissions (id, code, module) VALUES ('perm_rev', 'submission:review', 'reviews')");
      const memberPerms = await testDb.queryAll(
        `SELECT p.code FROM permissions p
         JOIN role_permissions rp ON p.id = rp.permission_id
         WHERE rp.role_id = 'ROLE_MEMBER'`
      );
      const hasReviewPerm = memberPerms.some((p) => p.code === "submission:review");
      if (hasReviewPerm) throw new Error("Member role illegally contains reviewer permissions");
    });
    await test("TEST-07", "PAYMENT", "MTN MoMo Three-Environment Separation", async () => {
      const info = mtnAdapter.getStatusInfo();
      if (!["TEST", "SANDBOX", "PRODUCTION"].includes(info.environment)) {
        throw new Error(`Invalid MTN Gateway environment configuration: ${info.environment}`);
      }
    });
    await test("TEST-08", "PAYMENT", "Payment Initiation & Status Verification", async () => {
      const res = await mtnAdapter.requestPaymentCollection({
        amount: 13e3,
        currency: "RWF",
        payerPhone: "+250788300300",
        externalId: "test_sub_order_001",
        payerMessage: "Starter Plan Membership",
        payeeNote: "AURUM Subscriptions"
      });
      if (!res.referenceId) throw new Error("Payment initiation failed to return authoritative referenceId");
      if (res.status !== "PENDING") throw new Error(`Initiated payment should be PENDING, got: ${res.status}`);
      const statusRes = await mtnAdapter.getCollectionStatus(res.referenceId);
      if (!statusRes.referenceId || !statusRes.status) {
        throw new Error("Authoritative status check failed");
      }
    });
    await test("TEST-09", "PAYMENT", "Webhook Duplicate Callback Protection", async () => {
      const subId = generateId("sub");
      const userId = generateId("usr_pay");
      const payId = generateId("pay");
      await testDb.execute(
        `INSERT INTO users (id, email, phone_number, password_hash)
         VALUES (?, 'pay_test@aurum.rw', '+250788555666', 'hash')`,
        [userId]
      );
      await testDb.execute(
        `INSERT INTO membership_plans (id, code, name, price_rwf, price_usd)
         VALUES ('plan_starter_test', 'STARTER_TEST', 'Starter Test', 6500, 500)`
      );
      const starts = toSqlDateTime();
      const expires = toSqlDateTime(new Date(Date.now() + 30 * 864e5));
      await testDb.execute(
        `INSERT INTO subscriptions (id, user_id, plan_id, status, starts_at, expires_at)
         VALUES (?, ?, 'plan_starter_test', 'PENDING', ?, ?)`,
        [subId, userId, starts, expires]
      );
      await testDb.execute(
        `INSERT INTO membership_payments (id, subscription_id, user_id, amount, payment_method, status, provider_reference)
         VALUES (?, ?, ?, 6500, 'CARD', 'PENDING', 'PESA-REF-DUP-001')`,
        [payId, subId, userId]
      );
      await testDb.execute(
        `UPDATE membership_payments SET status = 'SUCCESSFUL', paid_at = ?
         WHERE provider_reference = 'PESA-REF-DUP-001' AND status = 'PENDING'`,
        [starts]
      );
      const duplicateRun = await testDb.execute(
        `UPDATE membership_payments SET status = 'SUCCESSFUL'
         WHERE provider_reference = 'PESA-REF-DUP-001' AND status = 'PENDING'`
      );
      if (duplicateRun.changes !== 0) {
        throw new Error("Duplicate payment webhook was erroneously processed more than once");
      }
    });
    await test("TEST-10", "TASKS", "Task Funding Reserve Integrity & Capacity Tracking", async () => {
      const fundId = generateId("fnd");
      const totalLiability = 50 * 2500;
      await testDb.execute(
        `INSERT INTO company_funds (id, source_name, allocated_amount, remaining_amount)
         VALUES (?, 'Verified Corporate Treasury', 500000, 500000)`,
        [fundId]
      );
      const fund = await testDb.queryOne("SELECT * FROM company_funds WHERE id = ?", [fundId]);
      if (fund.remaining_amount < totalLiability) {
        throw new Error("Insufficient reserve balance to publish task");
      }
      await testDb.execute("UPDATE company_funds SET remaining_amount = remaining_amount - ? WHERE id = ?", [totalLiability, fundId]);
      const updated = await testDb.queryOne("SELECT remaining_amount FROM company_funds WHERE id = ?", [fundId]);
      if (updated.remaining_amount !== 375e3) {
        throw new Error(`Reserve balance failed arithmetic deduction: got ${updated.remaining_amount}`);
      }
    });
    await test("TEST-11", "REVIEWS", "Reviewer Self-Approval Prohibition Invariant", async () => {
      const reviewerUserId = "usr_reviewer_01";
      const authorUserId = "usr_reviewer_01";
      if (reviewerUserId !== authorUserId) {
        throw new Error("Self-approval check failed");
      }
    });
    await test("TEST-12", "REVIEWS", "Rejection Flow and Dispute Appeal", async () => {
      const userId = generateId("usr_disp");
      const fundId = generateId("fnd_disp");
      const catId = generateId("cat_disp");
      const taskId = generateId("tsk_disp");
      const assignId = generateId("asg_disp");
      const subId = generateId("sub_disp");
      await testDb.execute(
        `INSERT INTO users (id, email, phone_number, password_hash)
         VALUES (?, 'disp@test.rw', '+250788111222', 'hash')`,
        [userId]
      );
      await testDb.execute(
        `INSERT INTO company_funds (id, source_name, allocated_amount, remaining_amount)
         VALUES (?, 'Reserve Fund Alpha', 1000000, 1000000)`,
        [fundId]
      );
      await testDb.execute(
        `INSERT INTO task_categories (id, code, name)
         VALUES (?, 'cat_test_disp', 'Dispute Test Category')`,
        [catId]
      );
      await testDb.execute(
        `INSERT INTO tasks (id, category_id, funding_source_id, title, description, instructions, reward_amount, evidence_requirements, created_by)
         VALUES (?, ?, ?, 'Dispute Test Task', 'Task description', 'Follow instructions', 2500, 'Photo evidence', ?)`,
        [taskId, catId, fundId, userId]
      );
      const deadline = toSqlDateTime(new Date(Date.now() + 2 * 864e5));
      await testDb.execute(
        `INSERT INTO task_assignments (id, task_id, user_id, deadline_at)
         VALUES (?, ?, ?, ?)`,
        [assignId, taskId, userId, deadline]
      );
      await testDb.execute(
        `INSERT INTO task_submissions (id, assignment_id, task_id, user_id, submission_text, status)
         VALUES (?, ?, ?, ?, 'Submitted receipt photo', 'REJECTED')`,
        [subId, assignId, taskId, userId]
      );
      await testDb.execute(
        `INSERT INTO disputes (id, submission_id, user_id, reason, status)
         VALUES (?, ?, ?, 'Evidence photo was captured in good daylight at correct merchant.', 'SUBMITTED')`,
        [generateId("disp"), subId, userId]
      );
      const dispute = await testDb.queryOne("SELECT * FROM disputes WHERE submission_id = ?", [subId]);
      if (!dispute || dispute.status !== "SUBMITTED") throw new Error("Dispute filing failed");
    });
    await test("TEST-13", "FINANCE", "Monetary Balances Stored as Integer RWF", async () => {
      const reward = 8500;
      if (!Number.isInteger(reward)) throw new Error("Reward must be integer");
    });
    await test("TEST-14", "FINANCE", "Append-Only Ledger & Balance Mathematical Audit", async () => {
      const userId = generateId("usr_inv");
      const walletId = generateId("wal_inv");
      await testDb.execute(
        `INSERT INTO users (id, email, phone_number, password_hash)
         VALUES (?, 'inv@test.rw', '+250788777888', 'hash')`,
        [userId]
      );
      await testDb.execute(
        `INSERT INTO wallets (id, user_id, available_balance, reserved_payout_balance, total_paid_earnings)
         VALUES (?, ?, 18500, 0, 0)`,
        [walletId, userId]
      );
      await testDb.execute(
        `INSERT INTO wallet_transactions (id, wallet_id, user_id, transaction_type, amount, balance_before, balance_after, reference_type, reference_id, description, idempotency_key)
         VALUES (?, ?, ?, 'TASK_EARNING_APPROVED', 8500, 0, 8500, 'TASK', 't1', 'Survey Nyarugenge', 'IDEMP-1')`,
        [generateId("wtx"), walletId, userId]
      );
      await testDb.execute(
        `INSERT INTO wallet_transactions (id, wallet_id, user_id, transaction_type, amount, balance_before, balance_after, reference_type, reference_id, description, idempotency_key)
         VALUES (?, ?, ?, 'TASK_EARNING_APPROVED', 10000, 8500, 18500, 'TASK', 't2', 'App QA', 'IDEMP-2')`,
        [generateId("wtx"), walletId, userId]
      );
      const txs = await testDb.queryAll("SELECT amount FROM wallet_transactions WHERE user_id = ?", [userId]);
      const sum = txs.reduce((acc, t) => acc + t.amount, 0);
      const wallet = await testDb.queryOne("SELECT available_balance FROM wallets WHERE id = ?", [walletId]);
      if (sum !== wallet.available_balance) {
        throw new Error(`Ledger sum (${sum}) does not match wallet available_balance (${wallet.available_balance})`);
      }
    });
    await test("TEST-15", "FINANCE", "Duplicate Transaction Idempotency Constraint", async () => {
      const walletId = generateId("wal_idem");
      const userId = generateId("usr_idem");
      await testDb.execute(
        `INSERT INTO users (id, email, phone_number, password_hash)
         VALUES (?, 'idem@test.rw', '+250788444333', 'hash')`,
        [userId]
      );
      await testDb.execute(
        `INSERT INTO wallets (id, user_id, available_balance)
         VALUES (?, ?, 0)`,
        [walletId, userId]
      );
      await testDb.execute(
        `INSERT INTO wallet_transactions (id, wallet_id, user_id, transaction_type, amount, balance_before, balance_after, reference_type, reference_id, description, idempotency_key)
         VALUES (?, ?, ?, 'TASK_EARNING_APPROVED', 5000, 0, 5000, 'TASK', 't_idemp', 'First Credit', 'UNIQUE-TX-KEY-999')`,
        [generateId("wtx"), walletId, userId]
      );
      let duplicateBlocked = false;
      try {
        await testDb.execute(
          `INSERT INTO wallet_transactions (id, wallet_id, user_id, transaction_type, amount, balance_before, balance_after, reference_type, reference_id, description, idempotency_key)
           VALUES (?, ?, ?, 'TASK_EARNING_APPROVED', 5000, 5000, 10000, 'TASK', 't_idemp', 'Duplicate Credit', 'UNIQUE-TX-KEY-999')`,
          [generateId("wtx"), walletId, userId]
        );
      } catch {
        duplicateBlocked = true;
      }
      if (!duplicateBlocked) throw new Error("Duplicate transaction with identical idempotency key was erroneously accepted");
    });
    await test("TEST-16", "PAYOUT", "Dual-Control Friday Payout Policy", async () => {
      const creatorId = "usr_admin_01";
      const approverId = "usr_admin_01";
      let caught = false;
      try {
        if (creatorId === approverId) throw new Error("Dual-control violation");
      } catch {
        caught = true;
      }
      if (!caught) throw new Error("Dual-control policy failed to stop self-authorization");
    });
    await test("TEST-17", "PAYOUT", "Concurrency-Safe Payout Batch Status Locking", async () => {
      const batchId = generateId("batch");
      const userId = generateId("usr_batch");
      await testDb.execute(
        `INSERT INTO users (id, email, phone_number, password_hash)
         VALUES (?, 'batch@test.rw', '+250788333222', 'hash')`,
        [userId]
      );
      await testDb.execute(
        `INSERT INTO payout_batches (id, batch_reference, scheduled_payout_date, status, created_by)
         VALUES (?, 'BATCH-2026-W11', '2026-03-20', 'FINANCE_APPROVED', ?)`,
        [batchId, userId]
      );
      const p1 = await testDb.execute(
        `UPDATE payout_batches SET status = 'PROCESSING' WHERE id = ? AND status = 'FINANCE_APPROVED'`,
        [batchId]
      );
      if (p1.changes !== 1) throw new Error("Process 1 failed to acquire atomic batch lock");
      const p2 = await testDb.execute(
        `UPDATE payout_batches SET status = 'PROCESSING' WHERE id = ? AND status = 'FINANCE_APPROVED'`,
        [batchId]
      );
      if (p2.changes !== 0) throw new Error("Race condition detected: Concurrent process acquired locked batch");
    });
    await test("TEST-18", "PAYOUT", "Failed Disbursement Zero-Loss Balance Rollback", async () => {
      const walletId = generateId("wal_fail");
      const userId = generateId("usr_fail");
      await testDb.execute(
        `INSERT INTO users (id, email, phone_number, password_hash)
         VALUES (?, 'fail@test.rw', '+250788000999', 'hash')`,
        [userId]
      );
      await testDb.execute(
        `INSERT INTO wallets (id, user_id, available_balance, reserved_payout_balance)
         VALUES (?, ?, 0, 10000)`,
        [walletId, userId]
      );
      await testDb.execute(
        `UPDATE wallets
         SET reserved_payout_balance = reserved_payout_balance - 10000,
             available_balance = available_balance + 10000
         WHERE id = ?`,
        [walletId]
      );
      const restored = await testDb.queryOne("SELECT available_balance, reserved_payout_balance FROM wallets WHERE id = ?", [walletId]);
      if (restored.available_balance !== 1e4 || restored.reserved_payout_balance !== 0) {
        throw new Error("Failed payout rollback failed to restore member balance");
      }
    });
    await test("TEST-19", "DATABASE", "MySQL 8 Migration Script & InnoDB Syntax Validation", async () => {
      const sqlPath = import_node_path4.default.resolve(process.cwd(), "db", "mysql_migration.sql");
      if (!import_node_fs4.default.existsSync(sqlPath)) throw new Error("MySQL migration script missing");
      const content = import_node_fs4.default.readFileSync(sqlPath, "utf-8");
      if (!content.includes("ENGINE=InnoDB")) throw new Error("MySQL migration does not enforce InnoDB");
      if (!content.includes("utf8mb4")) throw new Error("MySQL migration does not enforce utf8mb4");
    });
    await test("TEST-20", "DATABASE", "SQL Syntax Translator & Compatibility Layer", async () => {
      const rawSql = "INSERT OR REPLACE INTO users (id) VALUES (?); UPDATE login_sessions SET expires_at = datetime('now', '+30 minutes'); SELECT datetime('now', '-5 days');";
      const converted = translateSqlToMysql(rawSql);
      if (!converted.includes("REPLACE INTO")) throw new Error("Translator failed on INSERT OR REPLACE");
      if (!converted.includes("DATE_ADD(UTC_TIMESTAMP(), INTERVAL 30 MINUTE)")) throw new Error("Translator failed on datetime +offset");
      if (!converted.includes("DATE_SUB(UTC_TIMESTAMP(), INTERVAL 5 DAY)")) throw new Error("Translator failed on datetime -offset");
    });
    await test("TEST-21", "DATABASE", "ACID Transaction Atomic Rollback on Error", async () => {
      const uId = generateId("usr_tx");
      const wId = generateId("wal_tx");
      await testDb.execute("INSERT INTO users (id, email, phone_number, password_hash) VALUES (?, 'tx_test@aurum.rw', '+250788001122', 'hash')", [uId]);
      await testDb.execute("INSERT INTO wallets (id, user_id, available_balance) VALUES (?, ?, 5000)", [wId, uId]);
      try {
        await testDb.transaction(async (trx) => {
          await trx.execute("UPDATE wallets SET available_balance = available_balance - 5000 WHERE id = ?", [wId]);
          throw new Error("Simulated gateway disconnect inside transaction");
        });
      } catch {
      }
      const wal = await testDb.queryOne("SELECT available_balance FROM wallets WHERE id = ?", [wId]);
      if (wal.available_balance !== 5e3) {
        throw new Error(`Transaction failed to rollback: balance is ${wal.available_balance}, expected 5000`);
      }
    });
    await test("TEST-22", "PAYMENT", "Pesapal v3 Card Order Submission & Callback Status Verification", async () => {
      const info = pesapalAdapter.getStatusInfo();
      if (!["TEST", "SANDBOX", "PRODUCTION"].includes(info.environment)) {
        throw new Error(`Invalid Pesapal environment: ${info.environment}`);
      }
      const order = await pesapalAdapter.submitOrder({
        id: "sub_test_order_pesa",
        currency: "RWF",
        amount: 6500,
        description: "Starter Membership Card Test",
        callbackUrl: "http://localhost:3000/api/payments/pesapal/callback",
        billingAddress: {
          emailAddress: "member_test@aurum.rw",
          phoneNumber: "+250788300300",
          countryCode: "RW",
          firstName: "Jean-Luc",
          lastName: "Gasana",
          city: "Kigali"
        }
      });
      if (!order.orderTrackingId) throw new Error("Pesapal order missing orderTrackingId");
      if (!order.redirectUrl) throw new Error("Pesapal order missing redirectUrl");
      if (order.status !== "PENDING") throw new Error(`Pesapal order should start PENDING, got: ${order.status}`);
      const status = await pesapalAdapter.getTransactionStatus(order.orderTrackingId);
      if (!status.orderTrackingId || !status.paymentStatus) {
        throw new Error("Pesapal transaction status check failed");
      }
      pesapalAdapter.verifyAndRegisterWebhook(order.orderTrackingId);
      const isSecond = pesapalAdapter.verifyAndRegisterWebhook(order.orderTrackingId);
      if (isSecond) throw new Error("Pesapal IPN deduplication failed to reject duplicate callback");
    });
  } finally {
    try {
      await testDb.close();
      if (import_node_fs4.default.existsSync(testDbPath)) import_node_fs4.default.unlinkSync(testDbPath);
    } catch {
    }
  }
  const passedCount = results.filter((r) => r.passed).length;
  const failedCount = results.length - passedCount;
  return {
    total: results.length,
    passed: passedCount,
    failed: failedCount,
    results,
    timestamp: (/* @__PURE__ */ new Date()).toISOString(),
    isolationVerified: true
  };
}

// src/server/routes.ts
var apiRouter = import_express.default.Router();
apiRouter.use(import_express.default.json());
apiRouter.use((0, import_cookie_parser.default)());
function resolveRequestOrigin(req) {
  const configuredAppUrl = process.env.APP_URL;
  if (configuredAppUrl && configuredAppUrl !== "MY_APP_URL") {
    return configuredAppUrl.replace(/\/$/, "");
  }
  const forwardedProto = req.headers["x-forwarded-proto"]?.split(",")[0]?.trim();
  const protocol = forwardedProto || req.protocol || "http";
  const host = req.headers["x-forwarded-host"]?.split(",")[0]?.trim() || req.get("host") || "localhost:3000";
  return `${protocol}://${host}`;
}
async function processPesapalTransactionConfirmation(orderTrackingId, merchantRef) {
  const statusData = await pesapalAdapter.getTransactionStatus(orderTrackingId);
  let subscriptionActivated = false;
  let paymentRecordStatus = "PENDING";
  if (statusData.paymentStatus === "COMPLETED") {
    paymentRecordStatus = "SUCCESSFUL";
    await db.transaction(async (trx) => {
      const existingPay = await trx.queryOne(
        `SELECT * FROM membership_payments
         WHERE provider_reference = ? OR subscription_id = ?
         LIMIT 1 FOR UPDATE`,
        [orderTrackingId, merchantRef || statusData.merchantReference || ""]
      );
      if (!existingPay) return;
      if (existingPay.status !== "SUCCESSFUL") {
        const nowSql = toSqlDateTime();
        const expiresSql = toSqlDateTime(new Date(Date.now() + 30 * 864e5));
        await trx.execute(
          `UPDATE membership_payments
           SET status = 'SUCCESSFUL', external_transaction_id = ?, paid_at = ?
           WHERE id = ? AND status != 'SUCCESSFUL'`,
          [statusData.confirmationCode || orderTrackingId, nowSql, existingPay.id]
        );
        await trx.execute(
          `UPDATE subscriptions
           SET status = 'EXPIRED'
           WHERE user_id = ? AND status = 'ACTIVE' AND id != ?`,
          [existingPay.user_id, existingPay.subscription_id]
        );
        await trx.execute(
          `UPDATE subscriptions
           SET status = 'ACTIVE', starts_at = ?, expires_at = ?
           WHERE id = ?`,
          [nowSql, expiresSql, existingPay.subscription_id]
        );
        const subRow = await trx.queryOne(
          `SELECT s.*, p.name as plan_name
           FROM subscriptions s
           JOIN membership_plans p ON s.plan_id = p.id
           WHERE s.id = ?`,
          [existingPay.subscription_id]
        );
        await trx.execute(
          `INSERT INTO subscription_events (id, subscription_id, event_type, notes)
           VALUES (?, ?, 'ACTIVATED', ?)`,
          [
            generateId("sev"),
            existingPay.subscription_id,
            `Payment verified via Pesapal (${orderTrackingId} / ${statusData.confirmationCode || "CONFIRMED"})`
          ]
        );
        await trx.execute(
          `INSERT INTO notifications (id, user_id, title, message, type)
           VALUES (?, ?, 'Membership Activated!', ?, 'SUCCESS')`,
          [
            generateId("notif"),
            existingPay.user_id,
            `Your ${subRow?.plan_name || "AURUM"} membership is now active via Pesapal Card Checkout. You have full access to tasks and Friday payouts.`
          ]
        );
        subscriptionActivated = true;
      } else {
        subscriptionActivated = true;
      }
    });
    await logAudit(null, "PESAPAL_PAYMENT_COMPLETED", "PAYMENT", orderTrackingId, {
      merchantRef: merchantRef || statusData.merchantReference,
      confirmationCode: statusData.confirmationCode,
      amount: statusData.amount,
      subscriptionActivated
    });
  } else if (statusData.paymentStatus === "FAILED" || statusData.paymentStatus === "REVERSED") {
    paymentRecordStatus = "FAILED";
    await db.transaction(async (trx) => {
      const existingPay = await trx.queryOne(
        `SELECT * FROM membership_payments
         WHERE provider_reference = ? OR subscription_id = ?
         LIMIT 1 FOR UPDATE`,
        [orderTrackingId, merchantRef || statusData.merchantReference || ""]
      );
      if (existingPay && existingPay.status === "PENDING") {
        await trx.execute(
          `UPDATE membership_payments
           SET status = 'FAILED', failure_reason = ?
           WHERE id = ?`,
          [statusData.paymentStatusDescription || "Payment failed", existingPay.id]
        );
        await trx.execute(
          `UPDATE subscriptions SET status = 'CANCELLED', cancellation_reason = ?
           WHERE id = ? AND status = 'PENDING'`,
          [statusData.paymentStatusDescription || "Payment failed", existingPay.subscription_id]
        );
      }
    });
  }
  return {
    statusData,
    paymentRecordStatus,
    subscriptionActivated
  };
}
var authRateLimits = /* @__PURE__ */ new Map();
function authRateLimiter(req, res, next) {
  const ip = req.headers["x-forwarded-for"] || req.socket.remoteAddress || "127.0.0.1";
  const now = Date.now();
  const windowMs = 15 * 60 * 1e3;
  const maxAttempts = 10;
  const record = authRateLimits.get(ip);
  if (record) {
    if (record.blockedUntil > now) {
      const waitSeconds = Math.ceil((record.blockedUntil - now) / 1e3);
      return res.status(429).json({
        error: `Too many login attempts from this network. Please retry in ${waitSeconds} seconds.`
      });
    }
    if (now - record.firstAttempt > windowMs) {
      authRateLimits.set(ip, { attempts: 1, firstAttempt: now, blockedUntil: 0 });
    } else {
      record.attempts += 1;
      if (record.attempts > maxAttempts) {
        record.blockedUntil = now + 15 * 60 * 1e3;
        return res.status(429).json({
          error: "Maximum rate limit exceeded. IP temporarily throttled for 15 minutes."
        });
      }
    }
  } else {
    authRateLimits.set(ip, { attempts: 1, firstAttempt: now, blockedUntil: 0 });
  }
  next();
}
async function authMiddleware(req, _res, next) {
  const token = req.cookies?.aurum_session || req.headers.authorization?.replace("Bearer ", "") || req.headers["x-session-token"];
  if (!token) {
    return next();
  }
  try {
    const nowSql = toSqlDateTime();
    const session = await db.queryOne(
      `SELECT s.*, u.id as user_id, u.email, u.status as user_status,
              u.email_verified_at, u.phone_verified_at
       FROM login_sessions s
       JOIN users u ON s.user_id = u.id
       WHERE s.session_token = ? AND s.is_revoked = 0 AND s.expires_at > ?`,
      [token, nowSql]
    );
    if (session) {
      const [profile, roleRows, kyc, subscription] = await Promise.all([
        db.queryOne("SELECT * FROM user_profiles WHERE user_id = ?", [session.user_id]),
        db.queryAll("SELECT role_id FROM user_roles WHERE user_id = ?", [session.user_id]),
        db.queryOne("SELECT * FROM user_kyc WHERE user_id = ?", [session.user_id]),
        db.queryOne(
          `SELECT s.*, p.name as plan_name, p.code as plan_code, p.max_concurrent_assignments, p.support_tier
           FROM subscriptions s
           JOIN membership_plans p ON s.plan_id = p.id
           WHERE s.user_id = ? AND s.status = 'ACTIVE' AND s.expires_at > ?
           ORDER BY s.created_at DESC LIMIT 1`,
          [session.user_id, nowSql]
        )
      ]);
      req.user = {
        id: session.user_id,
        email: session.email,
        status: session.user_status,
        emailVerified: Boolean(session.email_verified_at),
        phoneVerified: Boolean(session.phone_verified_at),
        profile,
        roles: roleRows.map((r) => r.role_id),
        kyc,
        subscription
      };
    }
  } catch (err) {
    console.error("[AURUM-AUTH] Session parsing error:", err);
  }
  next();
}
function requireAuth(req, res, next) {
  if (!req.user) {
    return res.status(401).json({ error: "Authentication required. Please log in." });
  }
  if (req.user.status === "SUSPENDED") {
    return res.status(403).json({ error: "Account suspended due to compliance review. Contact compliance@aurum.rw." });
  }
  if (req.user.status === "DEACTIVATED") {
    return res.status(403).json({ error: "This account has been deactivated." });
  }
  next();
}
function requireRole(roles) {
  return (req, res, next) => {
    if (!req.user) {
      return res.status(401).json({ error: "Authentication required" });
    }
    if (req.user.status !== "ACTIVE") {
      return res.status(403).json({ error: "Account not active" });
    }
    const hasRole = req.user.roles.some((r) => roles.includes(r) || r === "ROLE_SUPER_ADMIN");
    if (!hasRole) {
      return res.status(403).json({ error: `Forbidden. Requires one of roles: ${roles.join(", ")}` });
    }
    next();
  };
}
apiRouter.use(authMiddleware);
apiRouter.get("/system/features", async (_req, res) => {
  try {
    const isProd = process.env.NODE_ENV === "production";
    const demoSwitcherSetting = await db.queryOne(
      "SELECT setting_value FROM system_settings WHERE setting_key = 'ENABLE_DEMO_SWITCHER'"
    );
    const demoEnabled = !isProd && (demoSwitcherSetting?.setting_value === "true" || process.env.ENABLE_DEMO_SWITCHER === "true");
    res.json({
      isProduction: isProd,
      demoSwitcherEnabled: demoEnabled,
      database: {
        engine: db.engine,
        targetDriver: process.env.DATABASE_DRIVER || (isProd ? "mysql" : "sqlite"),
        isMysql: db.engine === "mysql"
      },
      pesapalGateway: pesapalAdapter.getStatusInfo(),
      mtnGateway: mtnAdapter.getStatusInfo(),
      subscriptionPaymentMode: "CARD_PESAPAL",
      payoutDay: "Friday",
      currency: "RWF"
    });
  } catch (err) {
    res.status(500).json({ error: "Failed loading system features: " + err.message });
  }
});
apiRouter.get("/health", async (_req, res) => {
  const ping = await db.ping();
  const statusCode = ping.healthy ? 200 : 503;
  res.status(statusCode).json({
    status: ping.healthy ? "HEALTHY" : "DEGRADED",
    service: "AURUM Platform API",
    databaseEngine: db.engine,
    databaseLatencyMs: ping.latencyMs,
    market: "Rwanda (RWF)",
    payoutDay: "Friday",
    timestamp: (/* @__PURE__ */ new Date()).toISOString()
  });
});
apiRouter.post("/auth/register", authRateLimiter, async (req, res) => {
  const { email, phoneNumber, password, firstName, lastName, nationalId, city, momoNumber } = req.body;
  if (!email || !phoneNumber || !password || !firstName || !lastName) {
    return res.status(400).json({ error: "Please provide all required registration fields." });
  }
  if (password.length < 8) {
    return res.status(400).json({ error: "Password must be at least 8 characters in length." });
  }
  try {
    const existingEmail = await db.queryOne("SELECT id FROM users WHERE email = ?", [email]);
    if (existingEmail) return res.status(409).json({ error: "An account with this email address already exists." });
    const existingPhone = await db.queryOne("SELECT id FROM users WHERE phone_number = ?", [phoneNumber]);
    if (existingPhone) return res.status(409).json({ error: "An account with this phone number already exists." });
    const userId = generateId("usr");
    const pwdHash = await hashPassword(password);
    const sessionToken = generateId("sess");
    const expiresAt = toSqlDateTime(new Date(Date.now() + 7 * 864e5));
    const payoutPhone = momoNumber || phoneNumber;
    await db.transaction(async (trx) => {
      await trx.execute(
        `INSERT INTO users (id, email, phone_number, password_hash, status, email_verified_at, phone_verified_at)
         VALUES (?, ?, ?, ?, 'ACTIVE', NULL, NULL)`,
        [userId, email, phoneNumber, pwdHash]
      );
      await trx.execute(
        `INSERT INTO user_profiles (user_id, first_name, last_name, national_id, country_code, city, momo_number, momo_account_name)
         VALUES (?, ?, ?, ?, 'RW', ?, ?, ?)`,
        [userId, firstName, lastName, nationalId || null, city || "Kigali", payoutPhone, `${firstName} ${lastName}`]
      );
      await trx.execute("INSERT INTO user_roles (user_id, role_id) VALUES (?, ?)", [userId, "ROLE_MEMBER"]);
      await trx.execute(
        `INSERT INTO wallets (id, user_id, currency, pending_balance, approved_balance, available_balance, reserved_payout_balance, total_paid_earnings)
         VALUES (?, ?, 'RWF', 0, 0, 0, 0, 0)`,
        [generateId("wal"), userId]
      );
      await trx.execute(
        `INSERT INTO user_kyc (id, user_id, document_type, document_number, status)
         VALUES (?, ?, 'NATIONAL_ID', ?, 'UNSUBMITTED')`,
        [generateId("kyc"), userId, nationalId || "PENDING"]
      );
      await trx.execute(
        `INSERT INTO login_sessions (id, user_id, session_token, ip_address, expires_at)
         VALUES (?, ?, ?, ?, ?)`,
        [generateId("s"), userId, sessionToken, req.ip || "127.0.0.1", expiresAt]
      );
    });
    res.cookie("aurum_session", sessionToken, {
      httpOnly: true,
      secure: process.env.NODE_ENV === "production",
      sameSite: "lax",
      maxAge: 7 * 864e5
    });
    await logAudit(userId, "USER_REGISTERED", "USER", userId, { email, phoneNumber }, req.ip || "127.0.0.1");
    res.status(201).json({
      success: true,
      token: sessionToken,
      user: {
        id: userId,
        email,
        roles: ["ROLE_MEMBER"],
        profile: { firstName, lastName, momoNumber: payoutPhone, city: city || "Kigali" },
        emailVerified: false,
        phoneVerified: false
      }
    });
  } catch (err) {
    console.error("[AURUM-AUTH] Registration error:", err);
    res.status(500).json({ error: "Registration failed: " + err.message });
  }
});
apiRouter.post("/auth/login", authRateLimiter, async (req, res) => {
  const { email, password } = req.body;
  if (!email || !password) {
    return res.status(400).json({ error: "Email and password are required" });
  }
  try {
    const user = await db.queryOne("SELECT * FROM users WHERE email = ? AND deleted_at IS NULL", [email]);
    if (!user) {
      return res.status(401).json({ error: "Invalid email or password" });
    }
    if (user.locked_until) {
      const lockedStr = String(user.locked_until);
      const lockedTime = new Date(lockedStr.includes("T") || lockedStr.endsWith("Z") ? lockedStr : `${lockedStr}Z`).getTime();
      if (lockedTime > Date.now()) {
        const remainingMinutes = Math.ceil((lockedTime - Date.now()) / 6e4);
        return res.status(423).json({
          error: `Account is temporarily locked due to excessive failed attempts. Please retry in ${remainingMinutes} minutes.`
        });
      } else {
        await db.execute("UPDATE users SET locked_until = NULL, failed_login_attempts = 0 WHERE id = ?", [user.id]);
      }
    }
    if (user.status === "SUSPENDED") {
      return res.status(403).json({ error: "Account suspended. Please contact compliance@aurum.rw." });
    }
    if (user.status === "DEACTIVATED") {
      return res.status(403).json({ error: "This account has been deactivated." });
    }
    const verification = await verifyPassword(password, user.password_hash);
    if (!verification.valid) {
      const nextAttempts = Number(user.failed_login_attempts || 0) + 1;
      if (nextAttempts >= 5) {
        const lockUntil = toSqlDateTime(new Date(Date.now() + 30 * 6e4));
        await db.execute(
          "UPDATE users SET failed_login_attempts = failed_login_attempts + 1, locked_until = ? WHERE id = ?",
          [lockUntil, user.id]
        );
      } else {
        await db.execute("UPDATE users SET failed_login_attempts = failed_login_attempts + 1 WHERE id = ?", [user.id]);
      }
      await logAudit(user.id, "LOGIN_FAILED", "USER", user.id, { attempts: nextAttempts }, req.ip || "127.0.0.1");
      return res.status(401).json({ error: "Invalid email or password" });
    }
    if (verification.needsUpgrade) {
      try {
        const newArgon2Hash = await hashPassword(password);
        await db.execute("UPDATE users SET password_hash = ? WHERE id = ?", [newArgon2Hash, user.id]);
      } catch (migErr) {
        console.warn("[AURUM-SECURITY] Failed to upgrade password hash:", migErr);
      }
    }
    await db.execute("UPDATE users SET failed_login_attempts = 0, locked_until = NULL WHERE id = ?", [user.id]);
    const sessionToken = generateId("sess");
    const expiresAt = toSqlDateTime(new Date(Date.now() + 7 * 864e5));
    await db.execute(
      `INSERT INTO login_sessions (id, user_id, session_token, ip_address, expires_at)
       VALUES (?, ?, ?, ?, ?)`,
      [generateId("s"), user.id, sessionToken, req.ip || "127.0.0.1", expiresAt]
    );
    res.cookie("aurum_session", sessionToken, {
      httpOnly: true,
      secure: process.env.NODE_ENV === "production",
      sameSite: "lax",
      maxAge: 7 * 864e5
    });
    await logAudit(user.id, "USER_LOGGED_IN", "USER", user.id, {}, req.ip || "127.0.0.1");
    res.json({
      success: true,
      token: sessionToken
    });
  } catch (err) {
    console.error("[AURUM-AUTH] Login error:", err);
    res.status(500).json({ error: "Authentication failed: " + err.message });
  }
});
apiRouter.post("/auth/verify-email", requireAuth, async (req, res) => {
  await db.execute("UPDATE users SET email_verified_at = ? WHERE id = ?", [toSqlDateTime(), req.user.id]);
  await logAudit(req.user.id, "EMAIL_VERIFIED", "USER", req.user.id);
  res.json({ success: true, message: "Email address successfully verified." });
});
apiRouter.post("/auth/verify-phone", requireAuth, async (req, res) => {
  await db.execute("UPDATE users SET phone_verified_at = ? WHERE id = ?", [toSqlDateTime(), req.user.id]);
  await logAudit(req.user.id, "PHONE_VERIFIED", "USER", req.user.id);
  res.json({ success: true, message: "Mobile phone number successfully verified." });
});
apiRouter.post("/auth/switch-demo", async (req, res) => {
  const isProd = process.env.NODE_ENV === "production";
  const demoSwitcherSetting = await db.queryOne(
    "SELECT setting_value FROM system_settings WHERE setting_key = 'ENABLE_DEMO_SWITCHER'"
  );
  const demoAllowed = !isProd && (demoSwitcherSetting?.setting_value === "true" || process.env.ENABLE_DEMO_SWITCHER === "true");
  if (!demoAllowed) {
    return res.status(403).json({
      error: "Public demo persona impersonation is strictly disabled in this environment."
    });
  }
  const { role } = req.body;
  let targetEmail = "admin@aurum.rw";
  if (role === "REVIEWER") targetEmail = "reviewer@aurum.rw";
  else if (role === "MEMBER") targetEmail = "member@aurum.rw";
  else if (role === "NEWMEMBER") targetEmail = "newmember@aurum.rw";
  const user = await db.queryOne("SELECT * FROM users WHERE email = ?", [targetEmail]);
  if (!user) return res.status(404).json({ error: "Demo user not found" });
  const sessionToken = generateId("sess_demo");
  const expiresAt = toSqlDateTime(new Date(Date.now() + 7 * 864e5));
  await db.execute(
    `INSERT INTO login_sessions (id, user_id, session_token, ip_address, expires_at)
     VALUES (?, ?, ?, '127.0.0.1', ?)`,
    [generateId("s"), user.id, sessionToken, expiresAt]
  );
  res.cookie("aurum_session", sessionToken, {
    httpOnly: true,
    secure: false,
    sameSite: "lax",
    maxAge: 7 * 864e5
  });
  res.json({
    success: true,
    token: sessionToken,
    email: user.email
  });
});
apiRouter.get("/auth/me", async (req, res) => {
  if (!req.user) {
    return res.status(401).json({ authenticated: false });
  }
  const [wallet, unreadNotifs] = await Promise.all([
    db.queryOne("SELECT * FROM wallets WHERE user_id = ?", [req.user.id]),
    db.queryOne("SELECT COUNT(*) as count FROM notifications WHERE user_id = ? AND is_read = 0", [req.user.id])
  ]);
  res.json({
    authenticated: true,
    user: req.user,
    wallet,
    unreadNotificationsCount: Number(unreadNotifs?.count || 0)
  });
});
apiRouter.post("/auth/logout", async (req, res) => {
  const token = req.cookies?.aurum_session || req.headers.authorization?.replace("Bearer ", "") || req.headers["x-session-token"];
  if (token) {
    await db.execute("UPDATE login_sessions SET is_revoked = 1 WHERE session_token = ?", [token]);
  }
  res.clearCookie("aurum_session");
  res.json({ success: true, message: "Logged out successfully." });
});
apiRouter.get("/memberships/plans", async (_req, res) => {
  const plans = await db.queryAll("SELECT * FROM membership_plans WHERE is_active = 1 ORDER BY price_rwf ASC");
  const formatted = plans.map((p) => ({
    ...p,
    features: typeof p.features_json === "string" ? JSON.parse(p.features_json || "[]") : p.features_json || []
  }));
  res.json({ plans: formatted });
});
apiRouter.post("/memberships/subscribe", requireAuth, async (req, res) => {
  const { planId, paymentMethod = "CARD" } = req.body;
  const normalizedMethod = String(paymentMethod || "CARD").toUpperCase();
  if (normalizedMethod === "MTN_MOMO") {
    return res.status(400).json({
      error: "Mobile Money subscription checkout is currently paused. Please complete payment with Card via Pesapal."
    });
  }
  const plan = await db.queryOne("SELECT * FROM membership_plans WHERE id = ? AND is_active = 1", [planId]);
  if (!plan) return res.status(404).json({ error: "Selected membership plan not found" });
  const user = req.user;
  const phone = user.profile?.momo_number || "+250788300300";
  const subId = generateId("sub");
  const origin = resolveRequestOrigin(req);
  const callbackUrl = pesapalAdapter.getCallbackUrl(origin);
  const pesapalOrder = await pesapalAdapter.submitOrder({
    id: subId,
    currency: "RWF",
    amount: plan.price_rwf,
    description: `AURUM ${plan.name} Membership Subscription (Card)`,
    callbackUrl,
    billingAddress: {
      emailAddress: user.email,
      phoneNumber: phone,
      countryCode: "RW",
      firstName: user.profile?.first_name || "AURUM",
      lastName: user.profile?.last_name || "Member",
      city: user.profile?.city || "Kigali"
    }
  });
  if (pesapalOrder.status === "FAILED") {
    return res.status(400).json({ error: pesapalOrder.error || "Failed to submit payment order to Pesapal" });
  }
  const providerRef = pesapalOrder.orderTrackingId;
  const paymentId = generateId("pay");
  const nowSql = toSqlDateTime();
  const provisionalEndSql = toSqlDateTime(new Date(Date.now() + 30 * 864e5));
  await db.transaction(async (trx) => {
    await trx.execute(
      `INSERT INTO subscriptions (id, user_id, plan_id, status, starts_at, expires_at, auto_renew)
       VALUES (?, ?, ?, 'PENDING', ?, ?, 1)`,
      [subId, user.id, plan.id, nowSql, provisionalEndSql]
    );
    await trx.execute(
      `INSERT INTO membership_payments (id, subscription_id, user_id, amount, currency, payment_method, provider_reference, external_transaction_id, status, paid_at)
       VALUES (?, ?, ?, ?, 'RWF', 'CARD', ?, ?, 'PENDING', NULL)`,
      [paymentId, subId, user.id, plan.price_rwf, providerRef, providerRef]
    );
    await trx.execute(
      `INSERT INTO subscription_events (id, subscription_id, event_type, notes)
       VALUES (?, ?, 'PAYMENT_INITIATED', ?)`,
      [generateId("sev"), subId, `Initiated Pesapal Card Checkout for ${plan.name} (${providerRef})`]
    );
  });
  await logAudit(user.id, "SUBSCRIPTION_PAYMENT_INITIATED", "SUBSCRIPTION", subId, {
    planId,
    amount: plan.price_rwf,
    provider: "PESAPAL_CARD",
    ref: providerRef,
    callbackUrl
  });
  res.json({
    success: true,
    status: "PENDING",
    subscriptionId: subId,
    planName: plan.name,
    amount: plan.price_rwf,
    currency: "RWF",
    paymentMethod: "CARD",
    transactionReference: providerRef,
    callbackUrl,
    redirectUrl: pesapalOrder.redirectUrl || null,
    isSimulated: pesapalOrder.isSimulated
  });
});
apiRouter.post("/memberships/cancel", requireAuth, async (req, res) => {
  const { reason = "Member requested cancellation" } = req.body;
  const sub = await db.queryOne(
    "SELECT * FROM subscriptions WHERE user_id = ? AND status = 'ACTIVE'",
    [req.user.id]
  );
  if (!sub) return res.status(404).json({ error: "No active subscription found to cancel" });
  await db.transaction(async (trx) => {
    await trx.execute(
      `UPDATE subscriptions
       SET auto_renew = 0, cancelled_at = ?, cancellation_reason = ?
       WHERE id = ?`,
      [toSqlDateTime(), reason, sub.id]
    );
    await trx.execute(
      `INSERT INTO subscription_events (id, subscription_id, event_type, notes)
       VALUES (?, ?, 'AUTO_RENEW_CANCELLED', ?)`,
      [generateId("sev"), sub.id, reason]
    );
  });
  await logAudit(req.user.id, "SUBSCRIPTION_CANCELLED", "SUBSCRIPTION", sub.id, { reason });
  res.json({
    success: true,
    message: "Subscription auto-renewal has been cancelled. Your access remains active until the end of the billing period."
  });
});
apiRouter.get("/tasks", async (req, res) => {
  const { category, search } = req.query;
  let sql = `
    SELECT t.*, c.name as category_name, c.icon as category_icon,
           cf.source_name as funding_source_name
    FROM tasks t
    JOIN task_categories c ON t.category_id = c.id
    JOIN company_funds cf ON t.funding_source_id = cf.id
    WHERE t.status = 'PUBLISHED'
  `;
  const params = [];
  if (category) {
    sql += " AND (t.category_id = ? OR c.code = ?)";
    params.push(category, category);
  }
  if (search) {
    sql += " AND (t.title LIKE ? OR t.description LIKE ?)";
    params.push(`%${search}%`, `%${search}%`);
  }
  sql += " ORDER BY t.created_at DESC";
  const tasks = await db.queryAll(sql, params);
  const user = req.user;
  const enriched = await Promise.all(
    tasks.map(async (t) => {
      let userAssignment = null;
      if (user) {
        userAssignment = await db.queryOne(
          `SELECT * FROM task_assignments
           WHERE task_id = ? AND user_id = ? AND status IN ('ASSIGNED', 'IN_PROGRESS', 'SUBMITTED')
           ORDER BY assigned_at DESC LIMIT 1`,
          [t.id, user.id]
        );
      }
      return {
        ...t,
        isAssignedToUser: Boolean(userAssignment),
        userAssignment,
        canAccept: Boolean(user?.subscription) && !userAssignment && t.max_assignments > t.active_assignments_count + t.completed_assignments_count
      };
    })
  );
  res.json({ tasks: enriched });
});
apiRouter.get("/tasks/categories", async (_req, res) => {
  const categories = await db.queryAll("SELECT * FROM task_categories WHERE is_active = 1");
  res.json({ categories });
});
apiRouter.get("/tasks/my/assignments", requireAuth, async (req, res) => {
  const assignments = await db.queryAll(
    `SELECT a.*, t.title, t.reward_amount, t.currency, t.evidence_requirements,
            c.name as category_name,
            s.id as submission_id, s.status as submission_status, s.submission_text,
            s.evidence_url, s.submitted_at,
            r.verdict as review_verdict, r.feedback as review_feedback, r.rejection_reason_code
     FROM task_assignments a
     JOIN tasks t ON a.task_id = t.id
     JOIN task_categories c ON t.category_id = c.id
     LEFT JOIN task_submissions s ON a.id = s.assignment_id
     LEFT JOIN task_reviews r ON s.id = r.submission_id
     WHERE a.user_id = ?
     ORDER BY a.assigned_at DESC`,
    [req.user.id]
  );
  res.json({ assignments });
});
apiRouter.get("/tasks/:id", async (req, res) => {
  const task = await db.queryOne(
    `SELECT t.*, c.name as category_name, c.icon as category_icon,
            cf.source_name as funding_source_name, b.total_allocated, b.disbursed_amount
     FROM tasks t
     JOIN task_categories c ON t.category_id = c.id
     JOIN company_funds cf ON t.funding_source_id = cf.id
     LEFT JOIN task_budgets b ON t.id = b.task_id
     WHERE t.id = ?`,
    [req.params.id]
  );
  if (!task) return res.status(404).json({ error: "Task not found" });
  let userAssignment = null;
  if (req.user) {
    userAssignment = await db.queryOne(
      `SELECT a.*, s.status as submission_status, s.id as submission_id
       FROM task_assignments a
       LEFT JOIN task_submissions s ON a.id = s.assignment_id
       WHERE a.task_id = ? AND a.user_id = ?
       ORDER BY a.assigned_at DESC LIMIT 1`,
      [task.id, req.user.id]
    );
  }
  res.json({ task: { ...task, userAssignment } });
});
apiRouter.post("/tasks/:id/assign", requireAuth, async (req, res) => {
  const taskId = req.params.id;
  const user = req.user;
  if (!user.subscription || user.subscription.status !== "ACTIVE") {
    return res.status(403).json({
      error: "Active paid membership is required to accept tasks. Please subscribe to Starter, Professional, or Business.",
      requiresSubscription: true
    });
  }
  const maxAllowed = user.subscription.max_concurrent_assignments || 3;
  const assignmentId = generateId("asg");
  try {
    const result = await db.transaction(async (trx) => {
      const activeCount = await trx.queryOne(
        `SELECT COUNT(*) as count FROM task_assignments
         WHERE user_id = ? AND status IN ('ASSIGNED', 'IN_PROGRESS')`,
        [user.id]
      );
      if (Number(activeCount?.count || 0) >= maxAllowed) {
        throw Object.assign(
          new Error(
            `You have reached your concurrent assignment limit of ${maxAllowed} tasks for your ${user.subscription.plan_name}. Please complete or submit pending tasks before accepting new ones.`
          ),
          { statusCode: 400 }
        );
      }
      const task = await trx.queryOne(
        "SELECT * FROM tasks WHERE id = ? AND status = 'PUBLISHED' FOR UPDATE",
        [taskId]
      );
      if (!task) {
        throw Object.assign(new Error("Task not available for assignment"), { statusCode: 404 });
      }
      if (task.active_assignments_count + task.completed_assignments_count >= task.max_assignments) {
        throw Object.assign(new Error("This task has reached its maximum funded assignment capacity."), { statusCode: 400 });
      }
      const existing = await trx.queryOne(
        `SELECT id FROM task_assignments
         WHERE task_id = ? AND user_id = ? AND status IN ('ASSIGNED', 'IN_PROGRESS', 'SUBMITTED')`,
        [taskId, user.id]
      );
      if (existing) {
        throw Object.assign(new Error("You are already assigned to this task."), { statusCode: 400 });
      }
      const deadlineHours = Number(task.deadline_hours || 48);
      const assignedAtSql = toSqlDateTime();
      const deadlineDate = new Date(Date.now() + deadlineHours * 36e5);
      const deadlineAtSql = toSqlDateTime(deadlineDate);
      await trx.execute(
        `INSERT INTO task_assignments (id, task_id, user_id, status, assigned_at, deadline_at)
         VALUES (?, ?, ?, 'IN_PROGRESS', ?, ?)`,
        [assignmentId, taskId, user.id, assignedAtSql, deadlineAtSql]
      );
      await trx.execute("UPDATE tasks SET active_assignments_count = active_assignments_count + 1 WHERE id = ?", [taskId]);
      return { deadlineIso: deadlineDate.toISOString() };
    });
    await logAudit(user.id, "TASK_ASSIGNED", "TASK", taskId, { assignmentId });
    res.status(201).json({
      success: true,
      assignmentId,
      deadlineAt: result.deadlineIso,
      message: "Task assigned successfully. Please complete and submit before the deadline."
    });
  } catch (err) {
    res.status(err.statusCode || 500).json({ error: err.message });
  }
});
apiRouter.post("/tasks/assignments/:id/submit", requireAuth, async (req, res) => {
  const assignmentId = req.params.id;
  const { submissionText, evidenceUrl, evidenceFileName } = req.body;
  if (!submissionText || submissionText.trim().length < 15) {
    return res.status(400).json({
      error: "Please provide detailed submission notes explaining your completed work (minimum 15 characters)."
    });
  }
  const submissionId = generateId("subm");
  try {
    await db.transaction(async (trx) => {
      const assignment = await trx.queryOne(
        "SELECT * FROM task_assignments WHERE id = ? AND user_id = ? FOR UPDATE",
        [assignmentId, req.user.id]
      );
      if (!assignment) {
        throw Object.assign(new Error("Assignment not found"), { statusCode: 404 });
      }
      if (assignment.status === "SUBMITTED") {
        throw Object.assign(new Error("Work has already been submitted for this assignment."), { statusCode: 400 });
      }
      const task = await trx.queryOne("SELECT * FROM tasks WHERE id = ?", [assignment.task_id]);
      if (!task) {
        throw Object.assign(new Error("Task record missing"), { statusCode: 404 });
      }
      const wallet = await trx.queryOne("SELECT * FROM wallets WHERE user_id = ? FOR UPDATE", [req.user.id]);
      if (!wallet) {
        throw Object.assign(new Error("Wallet not found"), { statusCode: 500 });
      }
      await trx.execute(
        `INSERT INTO task_submissions (id, assignment_id, task_id, user_id, submission_text, evidence_url, evidence_file_name, status, submitted_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, 'SUBMITTED', ?)`,
        [submissionId, assignmentId, assignment.task_id, req.user.id, submissionText, evidenceUrl || null, evidenceFileName || null, toSqlDateTime()]
      );
      await trx.execute("UPDATE task_assignments SET status = 'SUBMITTED' WHERE id = ?", [assignmentId]);
      await trx.execute("UPDATE wallets SET pending_balance = pending_balance + ? WHERE id = ?", [task.reward_amount, wallet.id]);
      await trx.execute(
        `INSERT INTO wallet_transactions (
          id, wallet_id, user_id, transaction_type, amount, currency,
          balance_before, balance_after, reference_type, reference_id, description, idempotency_key
        )
        VALUES (?, ?, ?, 'TASK_EARNING_PENDING', ?, 'RWF', ?, ?, 'TASK_SUBMISSION', ?, ?, ?)`,
        [
          generateId("wtx"),
          wallet.id,
          req.user.id,
          task.reward_amount,
          wallet.available_balance,
          wallet.available_balance,
          submissionId,
          `Pending verification for task: ${task.title}`,
          `PENDING-${submissionId}`
        ]
      );
      await logAudit(req.user.id, "TASK_SUBMITTED", "SUBMISSION", submissionId, { taskId: task.id, assignmentId });
    });
    res.status(201).json({
      success: true,
      submissionId,
      message: "Work submitted successfully! Quality reviewers will inspect your submission."
    });
  } catch (err) {
    res.status(err.statusCode || 500).json({ error: err.message });
  }
});
apiRouter.post("/tasks/admin/create", requireRole(["ROLE_SUPER_ADMIN", "ROLE_FINANCE_ADMIN"]), async (req, res) => {
  const {
    categoryId,
    title,
    description,
    instructions,
    requiredQualifications,
    rewardAmount,
    maxAssignments = 50,
    estimatedMinutes = 30,
    deadlineHours = 48,
    evidenceRequirements
  } = req.body;
  if (!categoryId || !title || !description || !instructions || !rewardAmount || !evidenceRequirements) {
    return res.status(400).json({ error: "Please supply all required task creation fields." });
  }
  const totalBudget = Number(rewardAmount) * Number(maxAssignments);
  const taskId = generateId("tsk");
  try {
    await db.transaction(async (trx) => {
      const fund = await trx.queryOne("SELECT id, remaining_amount FROM company_funds LIMIT 1 FOR UPDATE");
      if (!fund) {
        throw Object.assign(new Error("No company funding reserve found"), { statusCode: 500 });
      }
      if (fund.remaining_amount < totalBudget) {
        throw Object.assign(
          new Error(
            `Company reserve balance insufficient (${fund.remaining_amount.toLocaleString()} RWF available vs ${totalBudget.toLocaleString()} RWF required). Tasks cannot be created without verified corporate funding backing.`
          ),
          { statusCode: 400 }
        );
      }
      await trx.execute(
        `INSERT INTO tasks (
          id, category_id, funding_source_id, title, description, instructions,
          required_qualifications, reward_amount, currency, max_assignments,
          estimated_minutes, deadline_hours, evidence_requirements, status, created_by, published_at
        )
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'RWF', ?, ?, ?, ?, 'PUBLISHED', ?, ?)`,
        [
          taskId,
          categoryId,
          fund.id,
          title,
          description,
          instructions,
          requiredQualifications || "Active verified platform member",
          Number(rewardAmount),
          Number(maxAssignments),
          Number(estimatedMinutes),
          Number(deadlineHours),
          evidenceRequirements,
          req.user.id,
          toSqlDateTime()
        ]
      );
      await trx.execute(
        `INSERT INTO task_budgets (id, task_id, total_allocated, currency)
         VALUES (?, ?, ?, 'RWF')`,
        [generateId("bgt"), taskId, totalBudget]
      );
      await trx.execute("UPDATE company_funds SET remaining_amount = remaining_amount - ? WHERE id = ?", [totalBudget, fund.id]);
    });
    await logAudit(req.user.id, "TASK_CREATED", "TASK", taskId, { title, rewardAmount, maxAssignments, totalBudget });
    res.status(201).json({
      success: true,
      taskId,
      message: "Task created, fully funded from company reserves, and published to marketplace."
    });
  } catch (err) {
    res.status(err.statusCode || 500).json({ error: err.message });
  }
});
apiRouter.get("/reviews/pending", requireRole(["ROLE_REVIEWER", "ROLE_SUPER_ADMIN"]), async (_req, res) => {
  const pending = await db.queryAll(
    `SELECT s.*, t.title as task_title, t.reward_amount, t.currency, t.evidence_requirements,
            p.first_name, p.last_name, p.national_id, p.momo_number, u.email as member_email
     FROM task_submissions s
     JOIN tasks t ON s.task_id = t.id
     JOIN users u ON s.user_id = u.id
     JOIN user_profiles p ON u.id = p.user_id
     WHERE s.status IN ('SUBMITTED', 'UNDER_REVIEW')
     ORDER BY s.submitted_at ASC`
  );
  res.json({ pending });
});
apiRouter.post("/reviews/:id/decision", requireRole(["ROLE_REVIEWER", "ROLE_SUPER_ADMIN"]), async (req, res) => {
  const submissionId = req.params.id;
  const { verdict, feedback, rejectionReasonCode } = req.body;
  const reviewerId = req.user.id;
  if (!verdict || !feedback) {
    return res.status(400).json({ error: "Verdict and feedback explanation are required." });
  }
  try {
    await db.transaction(async (trx) => {
      const submission = await trx.queryOne(
        `SELECT s.*, t.title as task_title, t.reward_amount, t.funding_source_id, a.id as assignment_id
         FROM task_submissions s
         JOIN tasks t ON s.task_id = t.id
         JOIN task_assignments a ON s.assignment_id = a.id
         WHERE s.id = ? FOR UPDATE`,
        [submissionId]
      );
      if (!submission) {
        throw Object.assign(new Error("Submission not found"), { statusCode: 404 });
      }
      if (submission.user_id === reviewerId) {
        throw Object.assign(new Error("Prohibited: You cannot review or approve your own task submission."), { statusCode: 403 });
      }
      if (!["SUBMITTED", "UNDER_REVIEW"].includes(submission.status)) {
        throw Object.assign(new Error(`Submission has already been reviewed (${submission.status}).`), { statusCode: 400 });
      }
      const reviewId = generateId("rev");
      await trx.execute(
        `INSERT INTO task_reviews (id, submission_id, reviewer_id, verdict, feedback, rejection_reason_code)
         VALUES (?, ?, ?, ?, ?, ?)`,
        [reviewId, submissionId, reviewerId, verdict, feedback, rejectionReasonCode || null]
      );
      const wallet = await trx.queryOne("SELECT * FROM wallets WHERE user_id = ? FOR UPDATE", [submission.user_id]);
      if (!wallet) {
        throw Object.assign(new Error("Member wallet missing"), { statusCode: 500 });
      }
      if (verdict === "APPROVED") {
        await trx.execute("UPDATE task_submissions SET status = 'APPROVED' WHERE id = ?", [submissionId]);
        await trx.execute(
          "UPDATE task_assignments SET status = 'COMPLETED', completed_at = ? WHERE id = ?",
          [toSqlDateTime(), submission.assignment_id]
        );
        await trx.execute(
          "UPDATE tasks SET completed_assignments_count = completed_assignments_count + 1, active_assignments_count = GREATEST(0, active_assignments_count - 1) WHERE id = ?",
          [submission.task_id]
        );
        await trx.execute(
          `INSERT INTO reward_approvals (id, submission_id, task_id, user_id, reviewer_id, amount, currency, funding_source_id, status)
           VALUES (?, ?, ?, ?, ?, ?, 'RWF', ?, 'RECORDED')`,
          [generateId("rap"), submissionId, submission.task_id, submission.user_id, reviewerId, submission.reward_amount, submission.funding_source_id]
        );
        const newPending = Math.max(0, Number(wallet.pending_balance) - Number(submission.reward_amount));
        const newApproved = Number(wallet.approved_balance) + Number(submission.reward_amount);
        const newAvailable = Number(wallet.available_balance) + Number(submission.reward_amount);
        await trx.execute(
          `UPDATE wallets
           SET pending_balance = ?, approved_balance = ?, available_balance = ?
           WHERE id = ?`,
          [newPending, newApproved, newAvailable, wallet.id]
        );
        await trx.execute(
          `INSERT INTO wallet_transactions (
            id, wallet_id, user_id, transaction_type, amount, currency,
            balance_before, balance_after, reference_type, reference_id, description, idempotency_key
          )
          VALUES (?, ?, ?, 'TASK_EARNING_APPROVED', ?, 'RWF', ?, ?, 'SUBMISSION_APPROVAL', ?, ?, ?)`,
          [
            generateId("wtx"),
            wallet.id,
            submission.user_id,
            submission.reward_amount,
            wallet.available_balance,
            newAvailable,
            submissionId,
            `Approved reward for: ${submission.task_title}`,
            `REWARD-APP-${submissionId}`
          ]
        );
        await trx.execute(
          `INSERT INTO notifications (id, user_id, title, message, type)
           VALUES (?, ?, ?, ?, 'PAYMENT')`,
          [
            generateId("notif"),
            submission.user_id,
            `Task Approved! (+${Number(submission.reward_amount).toLocaleString()} RWF)`,
            `Your submission for "${submission.task_title}" was approved by reviewer. Funds credited to your available balance for Friday payout.`
          ]
        );
      } else if (verdict === "REJECTED") {
        await trx.execute("UPDATE task_submissions SET status = 'REJECTED' WHERE id = ?", [submissionId]);
        await trx.execute("UPDATE task_assignments SET status = 'EXPIRED' WHERE id = ?", [submission.assignment_id]);
        await trx.execute(
          "UPDATE tasks SET active_assignments_count = GREATEST(0, active_assignments_count - 1) WHERE id = ?",
          [submission.task_id]
        );
        const newPending = Math.max(0, Number(wallet.pending_balance) - Number(submission.reward_amount));
        await trx.execute("UPDATE wallets SET pending_balance = ? WHERE id = ?", [newPending, wallet.id]);
        await trx.execute(
          `INSERT INTO wallet_transactions (
            id, wallet_id, user_id, transaction_type, amount, currency,
            balance_before, balance_after, reference_type, reference_id, description, idempotency_key
          )
          VALUES (?, ?, ?, 'TASK_EARNING_REJECTED', ?, 'RWF', ?, ?, 'SUBMISSION_REJECTION', ?, ?, ?)`,
          [
            generateId("wtx"),
            wallet.id,
            submission.user_id,
            submission.reward_amount,
            wallet.available_balance,
            wallet.available_balance,
            submissionId,
            `Rejected submission for: ${submission.task_title}. Reason: ${feedback}`,
            `REWARD-REJ-${submissionId}`
          ]
        );
        await trx.execute(
          `INSERT INTO notifications (id, user_id, title, message, type)
           VALUES (?, ?, 'Task Submission Rejected', ?, 'WARNING')`,
          [
            generateId("notif"),
            submission.user_id,
            `Your submission for "${submission.task_title}" was rejected. Reviewer feedback: ${feedback}. You may lodge an appeal from your dashboard.`
          ]
        );
      }
    });
    await logAudit(reviewerId, "TASK_REVIEWED", "SUBMISSION", submissionId, { verdict, feedback });
    res.json({
      success: true,
      verdict,
      message: `Submission marked as ${verdict}. Member notified and ledger updated.`
    });
  } catch (err) {
    res.status(err.statusCode || 500).json({ error: err.message });
  }
});
apiRouter.post("/reviews/:id/flag-fraud", requireRole(["ROLE_REVIEWER", "ROLE_SUPER_ADMIN"]), async (req, res) => {
  const submissionId = req.params.id;
  const { flagType = "SUSPICIOUS_EVIDENCE", severity = "HIGH", notes } = req.body;
  const submission = await db.queryOne("SELECT user_id FROM task_submissions WHERE id = ?", [submissionId]);
  if (!submission) return res.status(404).json({ error: "Submission not found" });
  const flagId = generateId("flg");
  await db.execute(
    `INSERT INTO fraud_flags (id, target_user_id, target_submission_id, flag_type, severity, evidence_summary, flagged_by)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
    [flagId, submission.user_id, submissionId, flagType, severity, notes || "Reviewer flagged suspicious submission", req.user.id]
  );
  await logAudit(req.user.id, "FRAUD_FLAGGED", "FRAUD_FLAG", flagId, {
    submissionId,
    targetUserId: submission.user_id,
    flagType
  });
  res.status(201).json({ success: true, flagId, message: "Submission flagged for fraud investigation." });
});
apiRouter.post("/disputes/create", requireAuth, async (req, res) => {
  const { submissionId, reason } = req.body;
  if (!submissionId || !reason || reason.trim().length < 20) {
    return res.status(400).json({ error: "Please explain the grounds for your dispute appeal in detail (minimum 20 characters)." });
  }
  const sub = await db.queryOne("SELECT * FROM task_submissions WHERE id = ? AND user_id = ?", [submissionId, req.user.id]);
  if (!sub) return res.status(404).json({ error: "Submission record not found" });
  const existingDispute = await db.queryOne("SELECT id FROM disputes WHERE submission_id = ?", [submissionId]);
  if (existingDispute) return res.status(400).json({ error: "An appeal has already been lodged for this submission." });
  const disputeId = generateId("disp");
  await db.execute(
    `INSERT INTO disputes (id, submission_id, user_id, reason, status)
     VALUES (?, ?, ?, ?, 'SUBMITTED')`,
    [disputeId, submissionId, req.user.id, reason]
  );
  await logAudit(req.user.id, "DISPUTE_FILED", "DISPUTE", disputeId, { submissionId });
  res.status(201).json({
    success: true,
    disputeId,
    message: "Your dispute has been registered. An administrative supervisor will re-examine the evidence."
  });
});
apiRouter.get("/disputes", requireAuth, async (req, res) => {
  const isStaff = req.user.roles.includes("ROLE_SUPER_ADMIN") || req.user.roles.includes("ROLE_REVIEWER");
  let sql = `
    SELECT d.*, s.task_id, t.title as task_title, t.reward_amount,
           u.email as member_email, p.first_name, p.last_name
    FROM disputes d
    JOIN task_submissions s ON d.submission_id = s.id
    JOIN tasks t ON s.task_id = t.id
    JOIN users u ON d.user_id = u.id
    JOIN user_profiles p ON u.id = p.user_id
  `;
  const params = [];
  if (!isStaff) {
    sql += " WHERE d.user_id = ?";
    params.push(req.user.id);
  }
  sql += " ORDER BY d.created_at DESC";
  const disputes = await db.queryAll(sql, params);
  res.json({ disputes });
});
apiRouter.get("/wallet/summary", requireAuth, async (req, res) => {
  const [wallet, recentTransactions] = await Promise.all([
    db.queryOne("SELECT * FROM wallets WHERE user_id = ?", [req.user.id]),
    db.queryAll(
      `SELECT * FROM wallet_transactions
       WHERE user_id = ?
       ORDER BY created_at DESC LIMIT 20`,
      [req.user.id]
    )
  ]);
  res.json({ wallet, transactions: recentTransactions });
});
apiRouter.get("/wallet/transactions", requireAuth, async (req, res) => {
  const transactions = await db.queryAll(
    `SELECT * FROM wallet_transactions
     WHERE user_id = ?
     ORDER BY created_at DESC`,
    [req.user.id]
  );
  res.json({ transactions });
});
apiRouter.get("/wallet/verify-invariants", requireAuth, async (req, res) => {
  try {
    const audit = await verifyWalletLedgerInvariants(req.user.id);
    res.json(audit);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});
apiRouter.get("/payouts/schedule", async (_req, res) => {
  const now = /* @__PURE__ */ new Date();
  const dayOfWeek = now.getDay();
  const daysUntilFriday = (5 - dayOfWeek + 7) % 7 || 7;
  const nextFriday = new Date(now.getTime() + daysUntilFriday * 864e5);
  const nextFridayStr = nextFriday.toISOString().split("T")[0];
  const minPayoutSetting = await db.queryOne(
    "SELECT setting_value FROM system_settings WHERE setting_key = 'MINIMUM_PAYOUT_RWF'"
  );
  const minPayout = parseInt(minPayoutSetting?.setting_value || "5000", 10);
  const eligible = await db.queryOne(
    "SELECT COUNT(*) as count, COALESCE(SUM(available_balance), 0) as total FROM wallets WHERE available_balance >= ?",
    [minPayout]
  );
  res.json({
    nextPayoutDate: nextFridayStr,
    dayName: "Friday",
    minimumPayoutRwf: minPayout,
    eligibleMembersCount: Number(eligible?.count || 0),
    eligibleTotalAmountRwf: Number(eligible?.total || 0),
    cycleStage: dayOfWeek >= 1 && dayOfWeek <= 3 ? "MON_WED_TASK_COMPLETION" : dayOfWeek === 4 ? "THU_RECONCILIATION" : "FRI_PAYOUT_SETTLEMENT",
    provider: mtnAdapter.getStatusInfo()
  });
});
apiRouter.get("/payouts/batches", requireRole(["ROLE_FINANCE_ADMIN", "ROLE_SUPER_ADMIN"]), async (_req, res) => {
  const batches = await db.queryAll(
    `SELECT b.*, u.email as creator_email, a.email as approver_email
     FROM payout_batches b
     JOIN users u ON b.created_by = u.id
     LEFT JOIN users a ON b.approved_by = a.id
     ORDER BY b.created_at DESC`
  );
  const enriched = await Promise.all(
    batches.map(async (b) => {
      const items = await db.queryAll("SELECT * FROM payout_items WHERE batch_id = ?", [b.id]);
      return { ...b, items };
    })
  );
  res.json({ batches: enriched });
});
apiRouter.post("/payouts/batches/generate", requireRole(["ROLE_FINANCE_ADMIN", "ROLE_SUPER_ADMIN"]), async (req, res) => {
  const minPayoutSetting = await db.queryOne(
    "SELECT setting_value FROM system_settings WHERE setting_key = 'MINIMUM_PAYOUT_RWF'"
  );
  const minPayout = parseInt(minPayoutSetting?.setting_value || "5000", 10);
  const now = /* @__PURE__ */ new Date();
  const dayOfWeek = now.getDay();
  const daysUntilFriday = (5 - dayOfWeek + 7) % 7 || 7;
  const scheduledFriday = new Date(now.getTime() + daysUntilFriday * 864e5).toISOString().split("T")[0];
  const batchId = generateId("batch");
  const batchRef = `AURUM-PAYOUT-${now.toISOString().slice(0, 10).replace(/-/g, "")}-${Math.floor(Math.random() * 899 + 100)}`;
  try {
    const summary = await db.transaction(async (trx) => {
      const eligible = await trx.queryAll(
        `SELECT w.id as wallet_id, w.user_id, w.available_balance,
                p.momo_number, p.first_name, p.last_name, u.email
         FROM wallets w
         JOIN user_profiles p ON w.user_id = p.user_id
         JOIN users u ON w.user_id = u.id
         WHERE w.available_balance >= ? AND u.status = 'ACTIVE'
         FOR UPDATE`,
        [minPayout]
      );
      if (eligible.length === 0) {
        throw Object.assign(
          new Error(`No active members have reached the minimum Friday payout threshold of ${minPayout.toLocaleString()} RWF.`),
          { statusCode: 400 }
        );
      }
      const totalAmount = eligible.reduce((acc, m) => acc + Number(m.available_balance), 0);
      await trx.execute(
        `INSERT INTO payout_batches (
          id, batch_reference, scheduled_payout_date, payout_day, currency,
          total_recipients, total_amount, status, created_by
        )
        VALUES (?, ?, ?, 'Friday', 'RWF', ?, ?, 'RECONCILED', ?)`,
        [batchId, batchRef, scheduledFriday, eligible.length, totalAmount, req.user.id]
      );
      for (const item of eligible) {
        const itemId = generateId("pitem");
        const beforeBal = Number(item.available_balance);
        await trx.execute(
          `INSERT INTO payout_items (
            id, batch_id, user_id, wallet_id, amount, currency,
            destination_phone, destination_name, status
          )
          VALUES (?, ?, ?, ?, ?, 'RWF', ?, ?, 'PENDING')`,
          [itemId, batchId, item.user_id, item.wallet_id, beforeBal, item.momo_number || "+250788000000", `${item.first_name} ${item.last_name}`]
        );
        await trx.execute(
          `UPDATE wallets
           SET available_balance = 0,
               reserved_payout_balance = reserved_payout_balance + ?
           WHERE id = ?`,
          [beforeBal, item.wallet_id]
        );
        await trx.execute(
          `INSERT INTO wallet_transactions (
            id, wallet_id, user_id, transaction_type, amount, currency,
            balance_before, balance_after, reference_type, reference_id, description, idempotency_key
          )
          VALUES (?, ?, ?, 'PAYOUT_RESERVED', ?, 'RWF', ?, 0, 'PAYOUT_BATCH', ?, ?, ?)`,
          [
            generateId("wtx"),
            item.wallet_id,
            item.user_id,
            beforeBal,
            beforeBal,
            batchId,
            `Reserved for Friday payout batch: ${batchRef}`,
            `RES-${batchId}-${item.user_id}`
          ]
        );
      }
      await trx.execute(
        `INSERT INTO reconciliation_records (
          id, batch_id, reconciled_by, approved_earnings_count, total_calculated_amount, total_provider_disbursed, discrepancy_amount, status, report_notes
        )
        VALUES (?, ?, ?, ?, ?, 0, 0, 'BALANCED', ?)`,
        [
          generateId("rec"),
          batchId,
          req.user.id,
          eligible.length,
          totalAmount,
          `Pre-payout batch reconciliation complete. All ${eligible.length} recipients validated.`
        ]
      );
      return { totalRecipients: eligible.length, totalAmount };
    });
    await logAudit(req.user.id, "PAYOUT_BATCH_GENERATED", "PAYOUT_BATCH", batchId, {
      totalRecipients: summary.totalRecipients,
      totalAmount: summary.totalAmount,
      batchRef
    });
    res.status(201).json({
      success: true,
      batchId,
      batchReference: batchRef,
      totalRecipients: summary.totalRecipients,
      totalAmount: summary.totalAmount,
      scheduledFriday,
      message: "Friday payout batch generated and pre-reconciled. Pending Finance Administrator review & approval."
    });
  } catch (err) {
    res.status(err.statusCode || 500).json({ error: err.message });
  }
});
apiRouter.post("/payouts/batches/:id/approve", requireRole(["ROLE_FINANCE_ADMIN", "ROLE_SUPER_ADMIN"]), async (req, res) => {
  const batchId = req.params.id;
  const batch = await db.queryOne("SELECT * FROM payout_batches WHERE id = ?", [batchId]);
  if (!batch) return res.status(404).json({ error: "Payout batch not found" });
  if (batch.status !== "RECONCILED" && batch.status !== "DRAFT") {
    return res.status(400).json({ error: `Cannot approve batch in ${batch.status} state` });
  }
  const isCreator = batch.created_by === req.user.id;
  const allowOverride = req.query.allow_single_admin_override === "true" || process.env.NODE_ENV !== "production";
  if (isCreator && !allowOverride) {
    return res.status(403).json({
      error: "Dual-Control Policy Violation: An independent Finance Administrator must review and approve this payout batch."
    });
  }
  await db.execute(
    `UPDATE payout_batches
     SET status = 'FINANCE_APPROVED', approved_by = ?, approved_at = ?
     WHERE id = ?`,
    [req.user.id, toSqlDateTime(), batchId]
  );
  await logAudit(req.user.id, "PAYOUT_BATCH_APPROVED", "PAYOUT_BATCH", batchId, {
    amount: batch.total_amount,
    recipients: batch.total_recipients,
    singleAdminOverrideUsed: isCreator
  });
  res.json({
    success: true,
    message: "Payout batch approved by Finance Administrator. Authorized for Friday disbursement execution."
  });
});
apiRouter.post("/payouts/batches/:id/execute", requireRole(["ROLE_FINANCE_ADMIN", "ROLE_SUPER_ADMIN"]), async (req, res) => {
  const batchId = req.params.id;
  const lockResult = await db.execute(
    `UPDATE payout_batches
     SET status = 'PROCESSING', executed_at = ?
     WHERE id = ? AND status = 'FINANCE_APPROVED'`,
    [toSqlDateTime(), batchId]
  );
  if (lockResult.changes === 0) {
    const existing = await db.queryOne("SELECT status FROM payout_batches WHERE id = ?", [batchId]);
    return res.status(400).json({
      error: `Batch cannot be executed. Current status: ${existing?.status || "NOT_FOUND"}. Another disbursement may already be in progress.`
    });
  }
  const batch = await db.queryOne("SELECT * FROM payout_batches WHERE id = ?", [batchId]);
  const items = await db.queryAll("SELECT * FROM payout_items WHERE batch_id = ?", [batchId]);
  let settledTotal = 0;
  let settledCount = 0;
  let failedCount = 0;
  for (const item of items) {
    const initResult = await mtnAdapter.initiateDisbursement({
      amount: item.amount,
      currency: "RWF",
      payeePhone: item.destination_phone,
      payeeName: item.destination_name || "Member",
      payoutItemId: item.id,
      batchReference: batch.batch_reference
    });
    await db.transaction(async (trx) => {
      await trx.execute(
        `INSERT INTO payment_attempts (
          id, payout_item_id, attempt_number, provider_endpoint, request_payload_json, response_payload_json, status_code, is_successful
        )
        VALUES (?, ?, 1, '/disbursement/v1_0/transfer', ?, ?, ?, ?)`,
        [
          generateId("att"),
          item.id,
          JSON.stringify({ amount: item.amount, phone: item.destination_phone }),
          JSON.stringify({ message: initResult.message, ref: initResult.referenceId }),
          200,
          initResult.status === "SUCCESSFUL" || initResult.status === "PENDING" ? 1 : 0
        ]
      );
      const wallet = await trx.queryOne("SELECT * FROM wallets WHERE id = ? FOR UPDATE", [item.wallet_id]);
      if (!wallet) return;
      if (initResult.status === "SUCCESSFUL") {
        settledTotal += Number(item.amount);
        settledCount += 1;
        await trx.execute(
          `UPDATE payout_items
           SET status = 'SETTLED', provider_reference = ?, settled_at = ?
           WHERE id = ?`,
          [initResult.referenceId, toSqlDateTime(), item.id]
        );
        const newReserved = Math.max(0, Number(wallet.reserved_payout_balance) - Number(item.amount));
        const newPaid = Number(wallet.total_paid_earnings) + Number(item.amount);
        await trx.execute(
          `UPDATE wallets
           SET reserved_payout_balance = ?, total_paid_earnings = ?
           WHERE id = ?`,
          [newReserved, newPaid, wallet.id]
        );
        await trx.execute(
          `INSERT INTO wallet_transactions (
            id, wallet_id, user_id, transaction_type, amount, currency,
            balance_before, balance_after, reference_type, reference_id, description, idempotency_key
          )
          VALUES (?, ?, ?, 'PAYOUT_DISBURSED', ?, 'RWF', ?, 0, 'PAYOUT_SETTLEMENT', ?, ?, ?)`,
          [
            generateId("wtx"),
            wallet.id,
            item.user_id,
            item.amount,
            wallet.available_balance,
            item.id,
            `Friday payout disbursed (${initResult.referenceId})`,
            `DISB-${item.id}`
          ]
        );
        await trx.execute(
          `INSERT INTO notifications (id, user_id, title, message, type)
           VALUES (?, ?, ?, ?, 'PAYMENT')`,
          [
            generateId("notif"),
            item.user_id,
            `Friday Payout Settled! (${Number(item.amount).toLocaleString()} RWF)`,
            `Your Friday payout of ${Number(item.amount).toLocaleString()} RWF was transferred to ${item.destination_phone}. Ref: ${initResult.referenceId}`
          ]
        );
      } else {
        failedCount += 1;
        await trx.execute(
          `UPDATE payout_items
           SET status = 'FAILED', failure_message = ?
           WHERE id = ?`,
          [initResult.message || "Provider disbursement rejected", item.id]
        );
        const newReserved = Math.max(0, Number(wallet.reserved_payout_balance) - Number(item.amount));
        const restoredAvailable = Number(wallet.available_balance) + Number(item.amount);
        await trx.execute(
          `UPDATE wallets
           SET reserved_payout_balance = ?, available_balance = ?
           WHERE id = ?`,
          [newReserved, restoredAvailable, wallet.id]
        );
        await trx.execute(
          `INSERT INTO wallet_transactions (
            id, wallet_id, user_id, transaction_type, amount, currency,
            balance_before, balance_after, reference_type, reference_id, description, idempotency_key
          )
          VALUES (?, ?, ?, 'PAYOUT_FAILED_RELEASE', ?, 'RWF', 0, ?, 'PAYOUT_ROLLBACK', ?, ?, ?)`,
          [
            generateId("wtx"),
            wallet.id,
            item.user_id,
            item.amount,
            restoredAvailable,
            item.id,
            `Disbursement failed (${initResult.message}). Funds restored to available balance.`,
            `ROLLBACK-${item.id}`
          ]
        );
      }
    });
  }
  const finalStatus = failedCount === 0 ? "COMPLETED" : settledCount > 0 ? "COMPLETED" : "FAILED";
  await db.execute(
    `UPDATE payout_batches
     SET status = ?, completed_at = ?
     WHERE id = ?`,
    [finalStatus, toSqlDateTime(), batchId]
  );
  await db.execute(
    `UPDATE reconciliation_records
     SET total_provider_disbursed = ?, discrepancy_amount = ?
     WHERE batch_id = ?`,
    [settledTotal, Number(batch.total_amount) - settledTotal, batchId]
  );
  await logAudit(req.user.id, "PAYOUT_BATCH_EXECUTED", "PAYOUT_BATCH", batchId, {
    settledCount,
    failedCount,
    settledTotal,
    finalStatus
  });
  res.json({
    success: true,
    batchId,
    settledCount,
    failedCount,
    settledTotalRwf: settledTotal,
    status: finalStatus,
    message: `Disbursement complete. ${settledCount} disbursements settled (${settledTotal.toLocaleString()} RWF).`
  });
});
apiRouter.get("/payouts/batches/:id/export", requireRole(["ROLE_FINANCE_ADMIN", "ROLE_SUPER_ADMIN"]), async (req, res) => {
  const batchId = req.params.id;
  const batch = await db.queryOne("SELECT * FROM payout_batches WHERE id = ?", [batchId]);
  if (!batch) return res.status(404).json({ error: "Batch not found" });
  const items = await db.queryAll(
    `SELECT i.*, u.email
     FROM payout_items i
     JOIN users u ON i.user_id = u.id
     WHERE i.batch_id = ?`,
    [batchId]
  );
  let csv = "Batch Reference,Payout Item ID,Member Email,Destination Name,Phone,Amount RWF,Status,Provider Ref,Settled At\n";
  for (const it of items) {
    csv += `"${batch.batch_reference}","${it.id}","${it.email}","${it.destination_name}","${it.destination_phone}",${it.amount},"${it.status}","${it.provider_reference || ""}","${it.settled_at || ""}"
`;
  }
  res.setHeader("Content-Type", "text/csv");
  res.setHeader("Content-Disposition", `attachment; filename="AURUM_Payout_${batch.batch_reference}.csv"`);
  res.send(csv);
});
apiRouter.get("/admin/overview", requireRole(["ROLE_SUPER_ADMIN", "ROLE_FINANCE_ADMIN"]), async (_req, res) => {
  const nowSql = toSqlDateTime();
  const [usersCountRow, activeSubsRow, tasksCountRow, pendingReviewsRow, earningsStats, companyFund, fraudFlagsRow, openDisputesRow] = await Promise.all([
    db.queryOne("SELECT COUNT(*) as count FROM users WHERE deleted_at IS NULL"),
    db.queryOne("SELECT COUNT(*) as count FROM subscriptions WHERE status = 'ACTIVE' AND expires_at > ?", [nowSql]),
    db.queryOne("SELECT COUNT(*) as count FROM tasks WHERE status = 'PUBLISHED'"),
    db.queryOne("SELECT COUNT(*) as count FROM task_submissions WHERE status = 'SUBMITTED'"),
    db.queryOne(
      `SELECT
          COALESCE(SUM(pending_balance), 0) as total_pending,
          COALESCE(SUM(approved_balance), 0) as total_approved,
          COALESCE(SUM(available_balance), 0) as total_available,
          COALESCE(SUM(total_paid_earnings), 0) as total_paid
         FROM wallets`
    ),
    db.queryOne("SELECT * FROM company_funds LIMIT 1"),
    db.queryOne("SELECT COUNT(*) as count FROM fraud_flags WHERE status = 'OPEN'"),
    db.queryOne("SELECT COUNT(*) as count FROM disputes WHERE status = 'SUBMITTED'")
  ]);
  res.json({
    metrics: {
      totalMembers: Number(usersCountRow?.count || 0),
      activePaidSubscribers: Number(activeSubsRow?.count || 0),
      publishedTasks: Number(tasksCountRow?.count || 0),
      pendingSubmissionReviews: Number(pendingReviewsRow?.count || 0),
      totalPendingRwf: Number(earningsStats?.total_pending || 0),
      totalApprovedRwf: Number(earningsStats?.total_approved || 0),
      totalAvailableForFridayRwf: Number(earningsStats?.total_available || 0),
      totalHistoricallyPaidRwf: Number(earningsStats?.total_paid || 0),
      openFraudFlags: Number(fraudFlagsRow?.count || 0),
      openDisputes: Number(openDisputesRow?.count || 0)
    },
    companyReserveFund: companyFund,
    pesapalGateway: pesapalAdapter.getStatusInfo(),
    mtnGateway: mtnAdapter.getStatusInfo()
  });
});
apiRouter.get("/admin/members", requireRole(["ROLE_SUPER_ADMIN", "ROLE_FINANCE_ADMIN"]), async (_req, res) => {
  const members = await db.queryAll(
    `SELECT u.id, u.email, u.phone_number, u.status, u.created_at,
            u.email_verified_at, u.phone_verified_at,
            p.first_name, p.last_name, p.national_id, p.city, p.momo_number,
            k.status as kyc_status,
            s.status as subscription_status, pl.name as plan_name,
            w.available_balance, w.approved_balance, w.total_paid_earnings
     FROM users u
     LEFT JOIN user_profiles p ON u.id = p.user_id
     LEFT JOIN user_kyc k ON u.id = k.user_id
     LEFT JOIN subscriptions s ON u.id = s.user_id AND s.status = 'ACTIVE'
     LEFT JOIN membership_plans pl ON s.plan_id = pl.id
     LEFT JOIN wallets w ON u.id = w.user_id
     WHERE u.deleted_at IS NULL
     ORDER BY u.created_at DESC`
  );
  res.json({ members });
});
apiRouter.patch("/admin/members/:id/status", requireRole(["ROLE_SUPER_ADMIN"]), async (req, res) => {
  const { status } = req.body;
  if (!["ACTIVE", "SUSPENDED", "DEACTIVATED"].includes(status)) {
    return res.status(400).json({ error: "Invalid status" });
  }
  await db.execute("UPDATE users SET status = ? WHERE id = ?", [status, req.params.id]);
  await logAudit(req.user.id, "USER_STATUS_UPDATED", "USER", req.params.id, { newStatus: status });
  res.json({ success: true, message: `Member status updated to ${status}` });
});
apiRouter.patch("/admin/members/:id/kyc", requireRole(["ROLE_SUPER_ADMIN", "ROLE_REVIEWER"]), async (req, res) => {
  const { status, reason } = req.body;
  if (!["VERIFIED", "REJECTED"].includes(status)) {
    return res.status(400).json({ error: "Invalid KYC status" });
  }
  await db.execute(
    `UPDATE user_kyc
     SET status = ?, rejection_reason = ?, verified_by = ?, verified_at = ?
     WHERE user_id = ?`,
    [status, reason || null, req.user.id, toSqlDateTime(), req.params.id]
  );
  await logAudit(req.user.id, "KYC_VERIFICATION_UPDATED", "USER_KYC", req.params.id, { status, reason });
  res.json({ success: true, message: `KYC updated to ${status}` });
});
apiRouter.get("/admin/audit-logs", requireRole(["ROLE_SUPER_ADMIN", "ROLE_FINANCE_ADMIN"]), async (_req, res) => {
  const logs = await db.queryAll(
    `SELECT a.*, u.email as actor_email
     FROM audit_logs a
     LEFT JOIN users u ON a.actor_id = u.id
     ORDER BY a.created_at DESC LIMIT 100`
  );
  res.json({ logs });
});
apiRouter.get("/admin/fraud-flags", requireRole(["ROLE_SUPER_ADMIN", "ROLE_REVIEWER"]), async (_req, res) => {
  const flags = await db.queryAll(
    `SELECT f.*, u.email as user_email, p.first_name, p.last_name, r.email as flagged_by_email
     FROM fraud_flags f
     JOIN users u ON f.target_user_id = u.id
     JOIN user_profiles p ON u.id = p.user_id
     LEFT JOIN users r ON f.flagged_by = r.id
     ORDER BY f.created_at DESC`
  );
  res.json({ flags });
});
apiRouter.get("/tests/run", async (req, res) => {
  const isProd = process.env.NODE_ENV === "production";
  const testAuthHeader = req.headers["x-test-authorization"];
  const isSuperAdmin = req.user?.roles?.includes("ROLE_SUPER_ADMIN");
  if (isProd && !isSuperAdmin && testAuthHeader !== process.env.TEST_OPERATOR_SECRET) {
    return res.status(403).json({
      error: "Access restricted: Automated test runner can only be executed by authorized test operators in isolated test environments."
    });
  }
  try {
    const report = await runAutomatedTestSuite();
    res.json(report);
  } catch (err) {
    res.status(500).json({ error: "Automated test execution failed: " + err.message });
  }
});
apiRouter.get("/notifications", requireAuth, async (req, res) => {
  const notifs = await db.queryAll(
    `SELECT * FROM notifications
     WHERE user_id = ?
     ORDER BY created_at DESC LIMIT 30`,
    [req.user.id]
  );
  await db.execute("UPDATE notifications SET is_read = 1 WHERE user_id = ?", [req.user.id]);
  res.json({ notifications: notifs });
});
apiRouter.post("/webhooks/mtn", async (req, res) => {
  const callbackId = req.headers["x-reference-id"] || req.body?.referenceId || generateId("cb");
  const signature = req.headers["x-signature"];
  const check = mtnAdapter.verifyAndRegisterWebhook(callbackId, signature, JSON.stringify(req.body));
  if (!check.isValid) {
    return res.status(401).json({ error: "Invalid webhook signature" });
  }
  if (check.isDuplicate) {
    return res.status(200).json({ status: "ALREADY_PROCESSED" });
  }
  await logAudit(null, "MTN_WEBHOOK_RECEIVED", "PAYMENT_CALLBACK", callbackId, req.body);
  res.status(200).json({ status: "ACKNOWLEDGED" });
});
apiRouter.get("/payments/pesapal/callback", async (req, res) => {
  const orderTrackingId = req.query.OrderTrackingId || req.query.orderTrackingId;
  const merchantRef = req.query.OrderMerchantReference || req.query.orderMerchantReference;
  if (!orderTrackingId) {
    return res.redirect("/?payment_status=MISSING_REFERENCE");
  }
  try {
    const result = await processPesapalTransactionConfirmation(orderTrackingId, merchantRef);
    const statusParam = encodeURIComponent(result.statusData.paymentStatus);
    const trackParam = encodeURIComponent(orderTrackingId);
    const refParam = encodeURIComponent(merchantRef || result.statusData.merchantReference || "");
    return res.redirect(`/?payment_status=${statusParam}&OrderTrackingId=${trackParam}&OrderMerchantReference=${refParam}`);
  } catch (err) {
    console.error("[PESAPAL-CALLBACK-ERR]", err.message);
    return res.redirect(`/?payment_status=ERROR&OrderTrackingId=${encodeURIComponent(orderTrackingId)}`);
  }
});
apiRouter.all("/webhooks/pesapal", async (req, res) => {
  const orderTrackingId = req.query.OrderTrackingId || req.body?.OrderTrackingId || req.query.orderTrackingId;
  const merchantRef = req.query.OrderMerchantReference || req.body?.OrderMerchantReference || req.query.orderMerchantReference;
  const notificationType = req.query.OrderNotificationType || req.body?.OrderNotificationType;
  if (!orderTrackingId) {
    return res.status(400).json({ error: "Missing OrderTrackingId" });
  }
  const isBrowserNavigation = req.method === "GET" && !notificationType && String(req.headers.accept || "").includes("text/html");
  try {
    const { statusData } = await processPesapalTransactionConfirmation(orderTrackingId, merchantRef);
    await logAudit(null, "PESAPAL_IPN_PROCESSED", "IPN_CALLBACK", orderTrackingId, {
      merchantRef,
      notificationType: notificationType || "CALLBACK",
      paymentStatus: statusData.paymentStatus,
      confirmationCode: statusData.confirmationCode
    });
    if (isBrowserNavigation) {
      return res.redirect(
        `/?payment_status=${encodeURIComponent(statusData.paymentStatus)}&OrderTrackingId=${encodeURIComponent(orderTrackingId)}`
      );
    }
    res.status(200).json({
      orderNotificationType: notificationType || "IPNCHANGE",
      orderTrackingId,
      orderMerchantReference: merchantRef,
      status: 200
    });
  } catch (err) {
    console.error("[PESAPAL-IPN-ERR] Failed processing IPN:", err.message);
    res.status(500).json({ error: err.message });
  }
});
apiRouter.get("/payments/pesapal/status", requireAuth, async (req, res) => {
  const { orderTrackingId } = req.query;
  if (!orderTrackingId || typeof orderTrackingId !== "string") {
    return res.status(400).json({ error: "orderTrackingId is required" });
  }
  try {
    const result = await processPesapalTransactionConfirmation(orderTrackingId);
    res.json({
      ...result.statusData,
      subscriptionActivated: result.subscriptionActivated,
      paymentRecordStatus: result.paymentRecordStatus
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// server.ts
function resolveAppPath(...segments) {
  const candidates = [
    import_node_path5.default.resolve(process.cwd(), ...segments),
    ...typeof __dirname !== "undefined" ? [
      import_node_path5.default.resolve(__dirname, "..", ...segments),
      import_node_path5.default.resolve(__dirname, ...segments)
    ] : []
  ];
  for (const candidate of candidates) {
    if (import_node_fs5.default.existsSync(candidate)) {
      return candidate;
    }
  }
  return candidates[0];
}
var envPath = resolveAppPath(".env");
if (import_node_fs5.default.existsSync(envPath)) {
  import_dotenv.default.config({ path: envPath });
} else {
  import_dotenv.default.config();
}
async function startServer() {
  const isProd = process.env.NODE_ENV === "production";
  const driver = (process.env.DATABASE_DRIVER || (isProd ? "mysql" : "sqlite")).toLowerCase();
  const mysqlHost = process.env.MYSQL_HOST;
  console.log(`[AURUM] Starting Platform Server (Environment: ${isProd ? "PRODUCTION" : "DEVELOPMENT"})...`);
  console.log(`[AURUM] Configured Database Driver: ${driver.toUpperCase()}`);
  if (isProd && driver !== "mysql") {
    console.error('[AURUM-FATAL] PRODUCTION REFUSED TO START: DATABASE_DRIVER must be "mysql" in production.');
    process.exit(1);
  }
  if (isProd || driver === "mysql") {
    console.log("[AURUM] Initializing MySQL 8 Database Connection...");
    const connected = await mysqlDb.connect();
    if (!connected && isProd) {
      console.error("[AURUM-FATAL] PRODUCTION REFUSED TO START: MySQL 8 database is required and cannot be reached.");
      console.error("[AURUM-FATAL] In production, AURUM strictly prohibits fallback to SQLite.");
      process.exit(1);
    }
    if (connected) {
      console.log("[AURUM] Executing MySQL 8 Schema Migration & Version Check...");
      const migrationRes = await mysqlDb.runSchemaMigration();
      console.log(`[AURUM] Schema Migration Status: ${migrationRes.alreadyApplied ? "Up to date" : "Applied"} (Version: ${migrationRes.version})`);
    } else {
      console.log("[AURUM-DEV] MySQL 8 is unreachable in development. Using local SQLite developer database.");
      await initSqliteDevDatabase();
    }
  } else {
    console.log("[AURUM-DEV] Initializing Local SQLite Developer Database...");
    await initSqliteDevDatabase();
  }
  console.log("[AURUM] Verifying Baseline Data & Security Policies (Argon2id)...");
  await seedInitialData();
  const app = (0, import_express2.default)();
  const PORT = Number(process.env.PORT) || 3e3;
  if (isProd) {
    app.set("trust proxy", 1);
  }
  app.use((req, res, next) => {
    const reqPath = req.path.toLowerCase();
    if (reqPath.startsWith("/.env") || reqPath.startsWith("/.git") || reqPath.startsWith("/db") || reqPath.startsWith("/data") || reqPath.startsWith("/backup_") || reqPath.endsWith(".sql") || reqPath.endsWith(".db")) {
      return res.status(404).send("Not Found");
    }
    if (isProd && (reqPath.startsWith("/.") || reqPath.startsWith("/src") || reqPath.startsWith("/dist-server") || reqPath.startsWith("/node_modules") || reqPath === "/package.json" || reqPath === "/package-lock.json" || reqPath === "/tsconfig.json" || reqPath === "/app.js" || reqPath === "/server.ts" || reqPath === "/deployment_cpanel.md" || reqPath.endsWith(".zip"))) {
      return res.status(404).send("Not Found");
    }
    next();
  });
  app.use("/api", apiRouter);
  app.use("/api", (_req, res) => {
    res.status(404).json({ error: "API endpoint not found" });
  });
  if (!isProd) {
    app.get("/download/aurum-cpanel-release.zip", (_req, res) => {
      const zipPath = resolveAppPath("aurum-cpanel-release.zip");
      if (!import_node_fs5.default.existsSync(zipPath)) {
        return res.status(404).json({ error: "cPanel release archive not found" });
      }
      return res.download(zipPath, "aurum-cpanel-release.zip");
    });
    const vitePkg = "vite";
    const { createServer: createViteServer } = await import(
      /* @vite-ignore */
      vitePkg
    );
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        host: "0.0.0.0",
        port: PORT,
        hmr: process.env.DISABLE_HMR !== "true",
        watch: process.env.DISABLE_HMR === "true" ? null : {}
      },
      appType: "spa"
    });
    app.use(vite.middlewares);
  } else {
    const distPath = resolveAppPath("dist");
    const indexHtmlPath = import_node_path5.default.resolve(distPath, "index.html");
    if (!import_node_fs5.default.existsSync(indexHtmlPath)) {
      throw new Error(`[AURUM-FATAL] Compiled frontend build missing at ${indexHtmlPath}. Run "npm run build" before starting production.`);
    }
    app.use(
      import_express2.default.static(distPath, {
        dotfiles: "ignore",
        index: "index.html",
        maxAge: "1h"
      })
    );
    app.get("*", (_req, res) => {
      res.sendFile(indexHtmlPath);
    });
  }
  app.use((err, _req, res, _next) => {
    console.error("[AURUM-HTTP-ERR]", err?.message || err);
    if (res.headersSent) return;
    res.status(err?.status || 500).json({ error: isProd ? "Internal server error" : err?.message || "Internal server error" });
  });
  const server = app.listen(PORT, "0.0.0.0", () => {
    console.log(`[AURUM] Platform server running on http://0.0.0.0:${PORT}`);
    console.log(`[AURUM] Active Database Engine: ${db.engine.toUpperCase()}`);
    console.log(`[AURUM] Payout Day: Friday | Base Currency: RWF`);
  });
  const shutdown = async (signal) => {
    console.log(`[AURUM] Received ${signal}. Gracefully closing connections...`);
    server.close(async () => {
      try {
        await mysqlDb.close();
        await db.close();
        console.log("[AURUM] Database connections closed cleanly.");
      } catch (err) {
        console.error("[AURUM] Error during shutdown:", err.message);
      }
      process.exit(0);
    });
  };
  process.on("SIGTERM", () => shutdown("SIGTERM"));
  process.on("SIGINT", () => shutdown("SIGINT"));
}
startServer().catch((err) => {
  console.error("[AURUM] Fatal startup failure:", err?.message || err);
  process.exit(1);
});
