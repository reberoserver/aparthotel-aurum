import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import express from 'express';
import {
  generateId,
  getDatabaseClient,
  hashPassword,
  initSqliteSchema,
  openSqliteSyncOrWasm,
  setDatabaseClient,
  SqliteAdapter,
  toSqlDateTime,
  verifyWalletLedgerInvariants,
} from './db.ts';
import {
  RBAC_DEFAULT_ROLE_PERMISSION_MAP,
  RBAC_GRANULAR_PERMISSIONS,
  RBAC_SYSTEM_ROLES,
} from './rbacCatalog.ts';
import { invalidateUserPermissionsCache } from './rbacService.ts';
import {
  decideWalletAdjustment,
  getWalletGovernanceConfig,
} from './walletService.ts';
import { apiRouter } from './routes.ts';

test('AURUM Super Admin Single / Dual Manual Wallet Credit Approval Control', async (t) => {
  const dataDir = path.resolve(process.cwd(), 'data');
  fs.mkdirSync(dataDir, { recursive: true });
  const testDbPath = path.join(dataDir, `credit_approval_mode_${Date.now()}.db`);
  const rawDb = await openSqliteSyncOrWasm(testDbPath);
  rawDb.exec('PRAGMA journal_mode = MEMORY;');
  rawDb.exec('PRAGMA foreign_keys = ON;');
  const testDb = new SqliteAdapter(rawDb);
  await initSqliteSchema(testDb);

  const prevDb = getDatabaseClient();
  setDatabaseClient(testDb);

  const app = express();
  app.use('/api', apiRouter);
  const httpServer = http.createServer(app);
  await new Promise<void>((resolve) => httpServer.listen(0, '127.0.0.1', resolve));
  const port = (httpServer.address() as { port: number }).port;
  const baseUrl = `http://127.0.0.1:${port}/api`;

  t.after(async () => {
    setDatabaseClient(prevDb);
    httpServer.closeAllConnections?.();
    await new Promise<void>((resolve) => httpServer.close(() => resolve()));
    await testDb.close();
    for (const suffix of ['', '-wal', '-shm']) {
      if (fs.existsSync(`${testDbPath}${suffix}`)) fs.unlinkSync(`${testDbPath}${suffix}`);
    }
  });

  let ipSeq = 1;
  async function apiCall(
    method: string,
    route: string,
    opts?: { token?: string; body?: unknown; headers?: Record<string, string> }
  ) {
    ipSeq += 1;
    const headers: Record<string, string> = {
      'X-Forwarded-For': `10.242.0.${ipSeq}`,
      ...(opts?.headers || {}),
    };
    if (opts?.body !== undefined) headers['Content-Type'] = 'application/json';
    if (opts?.token) headers['Authorization'] = `Bearer ${opts.token}`;
    const res = await fetch(`${baseUrl}${route}`, {
      method,
      headers,
      body: opts?.body !== undefined ? JSON.stringify(opts.body) : undefined,
    });
    const text = await res.text();
    let data: any = null;
    try {
      data = text ? JSON.parse(text) : null;
    } catch {
      data = { raw: text };
    }
    return { status: res.status, data };
  }

  // Seed RBAC roles & permissions
  for (const r of RBAC_SYSTEM_ROLES) {
    await testDb.execute(
      `INSERT OR IGNORE INTO roles (id, role_code, role_name, name, description, is_system_role, is_active)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      [r.id, r.roleCode, r.name, r.name, r.description, r.isSystemRole ? 1 : 0, r.isActive ? 1 : 0]
    );
  }
  for (const gp of RBAC_GRANULAR_PERMISSIONS) {
    await testDb.execute(
      `INSERT OR IGNORE INTO permissions (id, code, permission_code, permission_name, module, description, is_active)
       VALUES (?, ?, ?, ?, ?, ?, 1)`,
      [gp.id, gp.code, gp.code, gp.name, gp.module, gp.description]
    );
  }
  const permIdByCode = new Map<string, string>(RBAC_GRANULAR_PERMISSIONS.map((gp) => [gp.code, gp.id]));
  for (const [roleId, codes] of Object.entries(RBAC_DEFAULT_ROLE_PERMISSION_MAP)) {
    for (const code of codes) {
      const permId = permIdByCode.get(code);
      if (!permId) continue;
      await testDb.execute(
        `INSERT OR IGNORE INTO role_permissions (id, role_id, permission_id, granted_by)
         VALUES (?, ?, ?, 'TEST_SEED')`,
        [`rp_${roleId}_${permId}`, roleId, permId]
      );
    }
  }
  invalidateUserPermissionsCache();

  const pwdHash = await hashPassword('AurumGovPass#2026!');
  const expSql = toSqlDateTime(new Date(Date.now() + 30 * 86400_000));

  async function seedActor(tag: string, roleId: string, opts?: { isDemo?: boolean }) {
    const id = generateId(`usr_${tag}`);
    const token = generateId(`tok_${tag}`);
    const email = `${tag}_${Date.now()}_${Math.floor(Math.random() * 1000)}@aurum.test`;
    const phone = `+24381${String(Math.floor(1000000 + Math.random() * 8999999))}`;
    await testDb.execute(
      `INSERT INTO users (id, email, phone_number, password_hash, status, is_demo)
       VALUES (?, ?, ?, ?, 'ACTIVE', ?)`,
      [id, email, phone, pwdHash, opts?.isDemo ? 1 : 0]
    );
    await testDb.execute(
      `INSERT INTO user_profiles (user_id, first_name, last_name, country_code, city, momo_number)
       VALUES (?, 'Gov', ?, 'CD', 'Kinshasa', ?)`,
      [id, tag, phone]
    );
    await testDb.execute(`INSERT INTO user_roles (user_id, role_id) VALUES (?, ?)`, [id, roleId]);
    await testDb.execute(`INSERT INTO wallets (id, user_id, currency) VALUES (?, ?, 'USD')`, [generateId('wal'), id]);
    await testDb.execute(
      `INSERT INTO login_sessions (id, user_id, session_token, expires_at) VALUES (?, ?, ?, ?)`,
      [generateId('ls'), id, token, expSql]
    );
    return { id, token, email, phone };
  }

  const superAdmin = await seedActor('superadm', 'ROLE_SUPER_ADMIN');
  const financeAdmin1 = await seedActor('finadm1', 'ROLE_FINANCE_ADMIN');
  const financeAdmin2 = await seedActor('finadm2', 'ROLE_FINANCE_ADMIN');
  const platformAdmin = await seedActor('platadm', 'ROLE_ADMIN');
  const reviewer = await seedActor('rev', 'ROLE_REVIEWER');
  const memberTarget = await seedActor('member', 'ROLE_MEMBER');

  await t.test('CAM-01: Default WALLET_CREDIT_APPROVAL_MODE is DUAL and migration 026 SQL preserves existing settings', async () => {
    const row = await testDb.queryOne<any>(
      `SELECT setting_value FROM system_settings WHERE setting_key = 'WALLET_CREDIT_APPROVAL_MODE'`
    );
    assert.equal(row?.setting_value, 'DUAL');

    const cfg = await getWalletGovernanceConfig(testDb);
    assert.equal(cfg.creditApprovalMode, 'DUAL');
    assert.equal(cfg.dualApprovalThresholdUsdCents, 5000);
    assert.equal(cfg.reversalRequiresDualApproval, true);

    const ovRes = await apiCall('GET', '/admin/wallets/overview', { token: financeAdmin1.token });
    assert.equal(ovRes.status, 200);
    assert.equal(ovRes.data?.overview?.creditApprovalMode, 'DUAL');

    // Verify migration 026 SQL syntax uses INSERT IGNORE (non-overwriting)
    const migSql = fs.readFileSync(
      path.resolve(process.cwd(), 'db', 'migrations', '026_wallet_credit_approval_mode.sql'),
      'utf8'
    );
    assert.match(migSql, /INSERT\s+IGNORE\s+INTO\s+system_settings/i);
    assert.match(migSql, /WALLET_CREDIT_APPROVAL_MODE/i);
    assert.match(migSql, /2026\.11\.29_v26_wallet_credit_approval_mode/);
  });

  await t.test('CAM-02: Only active Super Admin can view or update WALLET_CREDIT_APPROVAL_MODE', async () => {
    assert.equal((await apiCall('GET', '/admin/wallets/settings/credit-approval-mode')).status, 401);
    assert.equal((await apiCall('PUT', '/admin/wallets/settings/credit-approval-mode', { body: { mode: 'SINGLE' } })).status, 401);

    // Finance Admin has wallets.approve + wallets.credit + wallets.debit, yet MUST be 403 here
    for (const actor of [financeAdmin1, platformAdmin, reviewer, memberTarget]) {
      const g = await apiCall('GET', '/admin/wallets/settings/credit-approval-mode', { token: actor.token });
      assert.equal(g.status, 403, `Expected 403 GET for ${actor.email}, got ${g.status}`);

      const p = await apiCall('PUT', '/admin/wallets/settings/credit-approval-mode', {
        token: actor.token,
        body: { mode: 'SINGLE' },
      });
      assert.equal(p.status, 403, `Expected 403 PUT for ${actor.email}, got ${p.status}`);
    }

    // Invalid mode rejected 400 for Super Admin
    const badMode = await apiCall('PUT', '/admin/wallets/settings/credit-approval-mode', {
      token: superAdmin.token,
      body: { mode: 'AUTO_APPROVE' },
    });
    assert.equal(badMode.status, 400);

    // Super Admin GET succeeds
    const okGet = await apiCall('GET', '/admin/wallets/settings/credit-approval-mode', {
      token: superAdmin.token,
    });
    assert.equal(okGet.status, 200);
    assert.equal(okGet.data?.settingKey, 'WALLET_CREDIT_APPROVAL_MODE');
    assert.equal(okGet.data?.mode, 'DUAL');
    assert.equal(okGet.data?.appliesTo, 'MANUAL_CREDIT');
  });

  await t.test('CAM-03: DUAL mode requires secondary admin approval for MANUAL_CREDIT > threshold and preserves audit & ledger', async () => {
    const ts = Date.now();
    // <= threshold ($50.00 = 5000 cents) still posts immediately
    const directRes = await apiCall('POST', `/admin/wallets/${memberTarget.id}/topup`, {
      token: financeAdmin1.token,
      body: {
        amount: 2000,
        classification: 'PAYMENT_CORRECTION',
        reason: 'Direct credit at or below $50 threshold',
        idempotencyKey: `CAM-DIRECT-DUAL-${ts}`,
      },
    });
    assert.equal(directRes.status, 201);
    assert.equal(directRes.data?.requiresDualApproval, false);

    // > threshold ($65.00 = 6500 cents) queues in DUAL mode
    const queuedRes = await apiCall('POST', `/admin/wallets/${memberTarget.id}/topup`, {
      token: financeAdmin1.token,
      body: {
        amount: 6500,
        classification: 'REFUND',
        reason: 'Dual-mode queued manual credit test',
        idempotencyKey: `CAM-QUEUE-DUAL-${ts}`,
      },
    });
    assert.equal(queuedRes.status, 202);
    assert.equal(queuedRes.data?.requiresDualApproval, true);
    assert.equal(queuedRes.data?.approvalMode, 'DUAL');
    const reqId = queuedRes.data?.adjustmentRequest?.id;
    assert.ok(reqId);
    assert.equal(Number(queuedRes.data?.adjustmentRequest?.requires_dual_approval), 1);

    // Initiating admin self-approval MUST fail 403
    const selfDecision = await apiCall('POST', `/admin/wallets/adjustments/${reqId}/decision`, {
      token: financeAdmin1.token,
      body: { decision: 'APPROVE', notes: 'Attempting self approval in DUAL mode' },
    });
    assert.equal(selfDecision.status, 403);

    // Secondary authorized admin approves
    const secondDecision = await apiCall('POST', `/admin/wallets/adjustments/${reqId}/decision`, {
      token: financeAdmin2.token,
      body: { decision: 'APPROVE', notes: 'Secondary admin approval verified' },
    });
    assert.equal(secondDecision.status, 200);
    assert.equal(secondDecision.data?.approvalMode, 'DUAL');
    assert.equal(secondDecision.data?.requiresDualApproval, true);
    assert.equal(secondDecision.data?.request?.requested_by, financeAdmin1.id);
    assert.equal(secondDecision.data?.request?.approved_by, financeAdmin2.id);

    const inv = await verifyWalletLedgerInvariants(memberTarget.id);
    assert.equal(inv.isBalanced, true, `Invariant drift: ${inv.discrepancies.join('; ')}`);
    const w = await testDb.queryOne<any>('SELECT available_balance FROM wallets WHERE user_id = ?', [memberTarget.id]);
    assert.equal(Number(w.available_balance), 8500);
  });

  await t.test('CAM-04: SINGLE mode blocks initiator self-approval (403) and beneficiary self-approval (403) while allowing another authorized admin to approve queued MANUAL_CREDIT', async () => {
    // Super Admin switches WALLET_CREDIT_APPROVAL_MODE -> SINGLE
    const putSingle = await apiCall('PUT', '/admin/wallets/settings/credit-approval-mode', {
      token: superAdmin.token,
      body: { mode: 'SINGLE', reason: 'Temporary single-admin approval window' },
    });
    assert.equal(putSingle.status, 200);
    assert.equal(putSingle.data?.previousMode, 'DUAL');
    assert.equal(putSingle.data?.mode, 'SINGLE');

    const auditMode = await testDb.queryOne<any>(
      `SELECT * FROM audit_logs
       WHERE action = 'WALLET_CREDIT_APPROVAL_MODE_UPDATED' AND resource_id = 'WALLET_CREDIT_APPROVAL_MODE'
       ORDER BY created_at DESC LIMIT 1`
    );
    assert.ok(auditMode);
    assert.equal(auditMode.actor_id, superAdmin.id);
    const parsedAudit = JSON.parse(auditMode.details_json);
    assert.equal(parsedAudit.previousMode, 'DUAL');
    assert.equal(parsedAudit.newMode, 'SINGLE');

    const ts = Date.now();
    const idemKey = `CAM-SINGLE-IDEM-${ts}`;
    // > threshold ($75.00 = 7500 cents) STILL respects WALLET_DUAL_APPROVAL_THRESHOLD_USD_CENTS (queues 202)
    const queueSingle = await apiCall('POST', `/admin/wallets/${memberTarget.id}/topup`, {
      token: financeAdmin1.token,
      body: {
        amount: 7500,
        classification: 'PAYMENT_CORRECTION',
        reason: 'Single-mode queued manual credit above threshold',
        idempotencyKey: idemKey,
      },
    });
    assert.equal(queueSingle.status, 202);
    assert.equal(queueSingle.data?.requiresDualApproval, false);
    assert.equal(queueSingle.data?.approvalMode, 'SINGLE');
    assert.equal(Number(queueSingle.data?.adjustmentRequest?.requires_dual_approval), 0);
    const reqId = queueSingle.data?.adjustmentRequest?.id;

    // Idempotent replay with same key & payload returns 200 without duplicate row
    const replayRes = await apiCall('POST', `/admin/wallets/${memberTarget.id}/topup`, {
      token: financeAdmin1.token,
      body: {
        amount: 7500,
        classification: 'PAYMENT_CORRECTION',
        reason: 'Single-mode queued manual credit above threshold',
        idempotencyKey: idemKey,
      },
    });
    assert.equal(replayRes.status, 200);
    assert.equal(replayRes.data?.idempotentReplay, true);
    assert.equal(replayRes.data?.requiresDualApproval, false);
    assert.equal(replayRes.data?.adjustmentRequest?.id, reqId);

    // Same key + different amount -> 409 conflict
    const conflictRes = await apiCall('POST', `/admin/wallets/${memberTarget.id}/topup`, {
      token: financeAdmin1.token,
      body: {
        amount: 7600,
        classification: 'PAYMENT_CORRECTION',
        reason: 'Single-mode queued manual credit above threshold',
        idempotencyKey: idemKey,
      },
    });
    assert.equal(conflictRes.status, 409);

    // Initiating admin MUST receive HTTP 403 when attempting to APPROVE or REJECT own request in SINGLE mode
    const initiatorSelfApprove = await apiCall('POST', `/admin/wallets/adjustments/${reqId}/decision`, {
      token: financeAdmin1.token,
      body: { decision: 'APPROVE', notes: 'Attempting self-approval in SINGLE mode' },
    });
    assert.equal(initiatorSelfApprove.status, 403);

    const initiatorSelfReject = await apiCall('POST', `/admin/wallets/adjustments/${reqId}/decision`, {
      token: financeAdmin1.token,
      body: { decision: 'REJECT', notes: 'Attempting self-rejection in SINGLE mode' },
    });
    assert.equal(initiatorSelfReject.status, 403);

    // Direct service check also enforces 403 for initiating administrator in SINGLE mode
    await assert.rejects(
      () => decideWalletAdjustment(testDb, { id: financeAdmin1.id, roles: ['ROLE_FINANCE_ADMIN'] }, {
        requestId: reqId,
        decision: 'APPROVE',
        notes: 'Direct service self-approve check',
      }),
      (err: any) => err?.statusCode === 403
    );

    // Another authorized administrator (not requester, not beneficiary) CAN approve and post in SINGLE mode
    const singleApprove = await apiCall('POST', `/admin/wallets/adjustments/${reqId}/decision`, {
      token: financeAdmin2.token,
      body: { decision: 'APPROVE', notes: 'Independent single-admin credit verification complete' },
    });
    assert.equal(singleApprove.status, 200);
    assert.equal(singleApprove.data?.decision, 'APPROVED');
    assert.equal(singleApprove.data?.approvalMode, 'SINGLE');
    assert.equal(singleApprove.data?.requiresDualApproval, false);
    assert.equal(singleApprove.data?.request?.requested_by, financeAdmin1.id);
    assert.equal(singleApprove.data?.request?.approved_by, financeAdmin2.id);
    assert.ok(singleApprove.data?.transaction?.id);

    // Repeat decision MUST return 409 and NOT double-post
    const doubleDecide = await apiCall('POST', `/admin/wallets/adjustments/${reqId}/decision`, {
      token: superAdmin.token,
      body: { decision: 'APPROVE', notes: 'Duplicate approve attempt' },
    });
    assert.equal(doubleDecide.status, 409);

    // Wallet beneficiary cannot approve their own credit even in SINGLE mode, and initiator cannot self-decide it
    const fin1CreditRes = await apiCall('POST', `/admin/wallets/${financeAdmin1.id}/topup`, {
      token: financeAdmin2.token,
      body: {
        amount: 6000,
        classification: 'REFUND',
        reason: 'Credit to financeAdmin1 wallet to verify beneficiary self-lock',
        idempotencyKey: `CAM-BENEF-${ts}`,
      },
    });
    assert.equal(fin1CreditRes.status, 202);
    const fin1ReqId = fin1CreditRes.data?.adjustmentRequest?.id;
    await assert.rejects(
      () => decideWalletAdjustment(testDb, { id: financeAdmin1.id, roles: ['ROLE_FINANCE_ADMIN'] }, {
        requestId: fin1ReqId,
        decision: 'APPROVE',
        notes: 'Beneficiary self-approve attempt',
      }),
      (err: any) => err?.statusCode === 403
    );
    const fin2SelfReject = await apiCall('POST', `/admin/wallets/adjustments/${fin1ReqId}/decision`, {
      token: financeAdmin2.token,
      body: { decision: 'REJECT', notes: 'Initiator self-reject attempt' },
    });
    assert.equal(fin2SelfReject.status, 403);

    // Independent authorized admin (Super Admin) cleanly rejects beneficiary test request
    const rejRes = await apiCall('POST', `/admin/wallets/adjustments/${fin1ReqId}/decision`, {
      token: superAdmin.token,
      body: { decision: 'REJECT', notes: 'Cleaning up beneficiary test request' },
    });
    assert.equal(rejRes.status, 200);
    assert.equal(rejRes.data?.decision, 'REJECTED');

    const inv = await verifyWalletLedgerInvariants(memberTarget.id);
    assert.equal(inv.isBalanced, true);
    const w = await testDb.queryOne<any>('SELECT available_balance FROM wallets WHERE user_id = ?', [memberTarget.id]);
    assert.equal(Number(w.available_balance), 16000);
  });

  await t.test('CAM-05: Pending requests retain creation-time approval requirement across mode switches and are never retroactively posted', async () => {
    const ts = Date.now();
    // Ensure DUAL first
    await apiCall('PUT', '/admin/wallets/settings/credit-approval-mode', {
      token: superAdmin.token,
      body: { mode: 'DUAL', reason: 'Reset to DUAL before queueing pending DUAL request' },
    });

    const dualReqRes = await apiCall('POST', `/admin/wallets/${memberTarget.id}/topup`, {
      token: financeAdmin1.token,
      body: {
        amount: 6200,
        classification: 'REFUND',
        reason: 'Created during DUAL mode before switching to SINGLE',
        idempotencyKey: `CAM-IMMUT-DUAL-${ts}`,
      },
    });
    assert.equal(dualReqRes.status, 202);
    const dualReqId = dualReqRes.data?.adjustmentRequest?.id;
    assert.equal(Number(dualReqRes.data?.adjustmentRequest?.requires_dual_approval), 1);

    const wBeforeSwitch = await testDb.queryOne<any>('SELECT available_balance FROM wallets WHERE user_id = ?', [memberTarget.id]);

    // Switch mode to SINGLE
    const toSingle = await apiCall('PUT', '/admin/wallets/settings/credit-approval-mode', {
      token: superAdmin.token,
      body: { mode: 'SINGLE', reason: 'Switch to SINGLE with pending DUAL request' },
    });
    assert.equal(toSingle.status, 200);

    // Must NOT retroactively approve/post existing pending request
    const pendingAfterSwitch = await testDb.queryOne<any>('SELECT * FROM wallet_adjustment_requests WHERE id = ?', [dualReqId]);
    assert.equal(pendingAfterSwitch.status, 'PENDING_APPROVAL');
    assert.equal(Number(pendingAfterSwitch.requires_dual_approval), 1);
    const wAfterSwitch = await testDb.queryOne<any>('SELECT available_balance FROM wallets WHERE user_id = ?', [memberTarget.id]);
    assert.equal(Number(wAfterSwitch.available_balance), Number(wBeforeSwitch.available_balance));

    // Initiator still CANNOT approve the pre-existing DUAL request
    const selfTry = await apiCall('POST', `/admin/wallets/adjustments/${dualReqId}/decision`, {
      token: financeAdmin1.token,
      body: { decision: 'APPROVE', notes: 'Should remain dual-locked' },
    });
    assert.equal(selfTry.status, 403);

    // Second admin CAN approve it
    const secApprove = await apiCall('POST', `/admin/wallets/adjustments/${dualReqId}/decision`, {
      token: financeAdmin2.token,
      body: { decision: 'APPROVE', notes: 'Second admin approves preserved DUAL request' },
    });
    assert.equal(secApprove.status, 200);
    assert.equal(secApprove.data?.requiresDualApproval, true);

    // Now queue a request in SINGLE mode, then switch back to DUAL: existing SINGLE request stays single-approvable
    const singleReqRes = await apiCall('POST', `/admin/wallets/${memberTarget.id}/topup`, {
      token: financeAdmin1.token,
      body: {
        amount: 6400,
        classification: 'PAYMENT_CORRECTION',
        reason: 'Created during SINGLE mode before switching to DUAL',
        idempotencyKey: `CAM-IMMUT-SINGLE-${ts}`,
      },
    });
    assert.equal(singleReqRes.status, 202);
    const singleReqId = singleReqRes.data?.adjustmentRequest?.id;
    assert.equal(Number(singleReqRes.data?.adjustmentRequest?.requires_dual_approval), 0);

    await apiCall('PUT', '/admin/wallets/settings/credit-approval-mode', {
      token: superAdmin.token,
      body: { mode: 'DUAL', reason: 'Restore DUAL mode with pending SINGLE request' },
    });

    // Request retains creation-time requires_dual_approval = 0 and was NOT retroactively posted
    const preservedSingle = await testDb.queryOne<any>('SELECT * FROM wallet_adjustment_requests WHERE id = ?', [singleReqId]);
    assert.equal(preservedSingle.status, 'PENDING_APPROVAL');
    assert.equal(Number(preservedSingle.requires_dual_approval), 0);

    // Initiator STILL receives 403 when attempting to approve preserved SINGLE request
    const initiatorBlockedAfterRestore = await apiCall('POST', `/admin/wallets/adjustments/${singleReqId}/decision`, {
      token: financeAdmin1.token,
      body: { decision: 'APPROVE', notes: 'Initiator still blocked in SINGLE mode' },
    });
    assert.equal(initiatorBlockedAfterRestore.status, 403);

    // Another authorized admin approves preserved SINGLE request
    const singleApproveAfterRestore = await apiCall('POST', `/admin/wallets/adjustments/${singleReqId}/decision`, {
      token: financeAdmin2.token,
      body: { decision: 'APPROVE', notes: 'Independent admin approves preserved SINGLE request' },
    });
    assert.equal(singleApproveAfterRestore.status, 200);
    assert.equal(singleApproveAfterRestore.data?.approvalMode, 'SINGLE');
    assert.equal(singleApproveAfterRestore.data?.requiresDualApproval, false);
    assert.equal(singleApproveAfterRestore.data?.request?.requested_by, financeAdmin1.id);
    assert.equal(singleApproveAfterRestore.data?.request?.approved_by, financeAdmin2.id);

    const inv = await verifyWalletLedgerInvariants(memberTarget.id);
    assert.equal(inv.isBalanced, true);
  });

  await t.test('CAM-06: Manual debits, compensating reversals, WALLET_REVERSAL_REQUIRES_DUAL_APPROVAL, and threshold remain independent when credit mode is SINGLE', async () => {
    const ts = Date.now();
    // Switch credit approval mode to SINGLE
    await apiCall('PUT', '/admin/wallets/settings/credit-approval-mode', {
      token: superAdmin.token,
      body: { mode: 'SINGLE', reason: 'Verify isolation of debits and reversals while SINGLE is active' },
    });

    // Verify WALLET_REVERSAL_REQUIRES_DUAL_APPROVAL & WALLET_DUAL_APPROVAL_THRESHOLD_USD_CENTS were untouched
    const gov = await getWalletGovernanceConfig(testDb);
    assert.equal(gov.creditApprovalMode, 'SINGLE');
    assert.equal(gov.reversalRequiresDualApproval, true);
    assert.equal(gov.dualApprovalThresholdUsdCents, 5000);

    // 1. Manual debit > threshold MUST still enforce DUAL control
    const debRes = await apiCall('POST', `/admin/wallets/${memberTarget.id}/debit`, {
      token: financeAdmin1.token,
      body: {
        amount: 6000,
        adjustmentType: 'MANUAL_DEBIT',
        reason: 'Verify manual debit stays strictly dual-controlled in SINGLE credit mode',
        idempotencyKey: `CAM-DEBIT-DUAL-${ts}`,
      },
    });
    assert.equal(debRes.status, 202);
    const debReqId = debRes.data?.adjustmentRequest?.id;
    assert.equal(Number(debRes.data?.adjustmentRequest?.requires_dual_approval), 1);

    // Self-approve on debit MUST fail 403
    const debSelf = await apiCall('POST', `/admin/wallets/adjustments/${debReqId}/decision`, {
      token: financeAdmin1.token,
      body: { decision: 'APPROVE', notes: 'Self-approve debit must be blocked' },
    });
    assert.equal(debSelf.status, 403);

    // 2nd admin approves debit
    const debSecond = await apiCall('POST', `/admin/wallets/adjustments/${debReqId}/decision`, {
      token: financeAdmin2.token,
      body: { decision: 'APPROVE', notes: '2nd admin debit approval' },
    });
    assert.equal(debSecond.status, 200);
    assert.equal(debSecond.data?.requiresDualApproval, true);
    assert.equal(debSecond.data?.approvalMode, 'DUAL');

    // 2. Compensating reversal MUST still enforce WALLET_REVERSAL_REQUIRES_DUAL_APPROVAL independently
    const targetTx = await testDb.queryOne<any>(
      `SELECT id FROM wallet_transactions
       WHERE user_id = ? AND direction = 'CREDIT' AND status = 'COMPLETED'
       ORDER BY created_at DESC LIMIT 1`,
      [memberTarget.id]
    );
    assert.ok(targetTx?.id);

    const revQueue = await apiCall('POST', `/admin/wallets/${memberTarget.id}/reverse`, {
      token: financeAdmin1.token,
      body: {
        transactionId: targetTx.id,
        reason: 'Verify reversal remains dual-controlled when credit mode is SINGLE',
      },
    });
    assert.equal(revQueue.status, 202);
    const revReqId = revQueue.data?.adjustmentRequest?.id;
    assert.equal(revQueue.data?.adjustmentRequest?.action_type, 'COMPENSATING_REVERSAL');
    assert.equal(Number(revQueue.data?.adjustmentRequest?.requires_dual_approval), 1);

    const revSelf = await apiCall('POST', `/admin/wallets/adjustments/${revReqId}/decision`, {
      token: financeAdmin1.token,
      body: { decision: 'APPROVE', notes: 'Self-approve reversal must be blocked' },
    });
    assert.equal(revSelf.status, 403);

    const revSecond = await apiCall('POST', `/admin/wallets/adjustments/${revReqId}/decision`, {
      token: financeAdmin2.token,
      body: { decision: 'APPROVE', notes: '2nd admin approves compensating reversal' },
    });
    assert.equal(revSecond.status, 200);
    assert.equal(revSecond.data?.requiresDualApproval, true);
    assert.equal(revSecond.data?.approvalMode, 'DUAL');

    // 3. Even if WALLET_REVERSAL_REQUIRES_DUAL_APPROVAL is disabled, toggling WALLET_CREDIT_APPROVAL_MODE keeps it independent
    await testDb.execute(
      `INSERT INTO system_settings (setting_key, setting_value, value_type, category)
       VALUES ('WALLET_REVERSAL_REQUIRES_DUAL_APPROVAL', 'false', 'BOOLEAN', 'FINANCE')
       ON CONFLICT(setting_key) DO UPDATE SET setting_value = 'false'`
    );
    await apiCall('PUT', '/admin/wallets/settings/credit-approval-mode', {
      token: superAdmin.token,
      body: { mode: 'DUAL', reason: 'Restoring DUAL credit mode' },
    });
    const govAfter = await getWalletGovernanceConfig(testDb);
    assert.equal(govAfter.creditApprovalMode, 'DUAL');
    assert.equal(govAfter.reversalRequiresDualApproval, false);

    // 4. Custom WALLET_DUAL_APPROVAL_THRESHOLD_USD_CENTS operates independently of WALLET_CREDIT_APPROVAL_MODE
    await testDb.execute(
      `UPDATE system_settings SET setting_value = '3000' WHERE setting_key = 'WALLET_DUAL_APPROVAL_THRESHOLD_USD_CENTS'`
    );
    await apiCall('PUT', '/admin/wallets/settings/credit-approval-mode', {
      token: superAdmin.token,
      body: { mode: 'SINGLE', reason: 'Test independent $30 threshold with SINGLE mode' },
    });
    const customThreshQueue = await apiCall('POST', `/admin/wallets/${memberTarget.id}/topup`, {
      token: financeAdmin1.token,
      body: {
        amount: 3500, // > 3000 custom threshold (would have been <= 5000 default)
        classification: 'REFUND',
        reason: 'Verify custom threshold 3000 cents is respected in SINGLE mode',
        idempotencyKey: `CAM-THRESH-${ts}`,
      },
    });
    assert.equal(customThreshQueue.status, 202);
    assert.equal(customThreshQueue.data?.requiresDualApproval, false);
    assert.equal(Number(customThreshQueue.data?.adjustmentRequest?.threshold_rwf), 3000);

    const inv = await verifyWalletLedgerInvariants(memberTarget.id);
    assert.equal(inv.isBalanced, true, `Invariant drift: ${inv.discrepancies.join('; ')}`);
  });
});
