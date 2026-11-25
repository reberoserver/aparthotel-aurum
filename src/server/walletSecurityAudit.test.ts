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
import { applyWalletTransactionInTrx } from './walletService.ts';
import { apiRouter } from './routes.ts';

const SAMPLE_PNG_DATA_URI =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';

test('AURUM Phase 4 Wallet Security Audit — Concurrency, Validation & Auditability', async (t) => {
  const sqliteMod = await import(/* @vite-ignore */ 'node:sqlite');
  const DatabaseSync = sqliteMod.DatabaseSync;
  const dataDir = path.resolve(process.cwd(), 'data');
  fs.mkdirSync(dataDir, { recursive: true });
  const testDbPath = path.join(dataDir, `audit_phase4_${Date.now()}.db`);
  const rawDb = new DatabaseSync(testDbPath);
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
  const createdEvidenceFiles: string[] = [];

  t.after(async () => {
    setDatabaseClient(prevDb);
    httpServer.closeAllConnections?.();
    await new Promise<void>((resolve) => httpServer.close(() => resolve()));
    await testDb.close();
    for (const suffix of ['', '-wal', '-shm']) {
      if (fs.existsSync(`${testDbPath}${suffix}`)) fs.unlinkSync(`${testDbPath}${suffix}`);
    }
    for (const f of createdEvidenceFiles) {
      if (fs.existsSync(f)) fs.unlinkSync(f);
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
      'X-Forwarded-For': `10.240.0.${ipSeq}`,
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

  // Seed roles & permissions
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
         VALUES (?, ?, ?, 'AUDIT_TEST')`,
        [`rp_${roleId}_${permId}`, roleId, permId]
      );
    }
  }
  invalidateUserPermissionsCache();

  const pwdHash = await hashPassword('AurumAuditPass#2026!');
  const expSql = toSqlDateTime(new Date(Date.now() + 30 * 86400_000));

  async function seedActor(tag: string, roleId: string) {
    const id = generateId(`usr_${tag}`);
    const token = generateId(`tok_${tag}`);
    const email = `${tag}_${Date.now()}@aurum.test`;
    const phone = `+24381${String(Math.floor(1000000 + Math.random() * 8999999))}`;
    await testDb.execute(
      `INSERT INTO users (id, email, phone_number, password_hash, status) VALUES (?, ?, ?, ?, 'ACTIVE')`,
      [id, email, phone, pwdHash]
    );
    await testDb.execute(
      `INSERT INTO user_profiles (user_id, first_name, last_name, country_code, city, momo_number)
       VALUES (?, 'Audit', ?, 'CD', 'Kinshasa', ?)`,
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

  const admin1 = await seedActor('adm1', 'ROLE_SUPER_ADMIN');
  const admin2 = await seedActor('adm2', 'ROLE_FINANCE_ADMIN');
  const memberA = await seedActor('mema', 'ROLE_MEMBER');
  const memberB = await seedActor('memb', 'ROLE_MEMBER');

  await t.test('AUDIT-01: Concurrent distinct withdrawals cannot overdraft or produce negative balance', async () => {
    // Seed exactly $20.00 (2000 cents) into memberA
    const seedRes = await apiCall('POST', `/admin/wallets/${memberA.id}/topup`, {
      token: admin1.token,
      body: {
        amount: 2000,
        classification: 'PAYMENT_CORRECTION',
        reason: 'Seed $20.00 for concurrent withdrawal overdraft race',
        idempotencyKey: `AUD-SEED-WDR-${Date.now()}`,
      },
    });
    assert.equal(seedRes.status, 201);

    // Fire two parallel $15.00 withdrawals (distinct keys) + one $25.00 withdrawal
    const ts = Date.now();
    const [w1, w2, w3] = await Promise.all([
      apiCall('POST', '/wallet/withdrawals/request', {
        token: memberA.token,
        body: { amount: 1500, destinationPhone: memberA.phone, idempotencyKey: `AUD-RACE-W1-${ts}` },
      }),
      apiCall('POST', '/wallet/withdrawals/request', {
        token: memberA.token,
        body: { amount: 1500, destinationPhone: memberA.phone, idempotencyKey: `AUD-RACE-W2-${ts}` },
      }),
      apiCall('POST', '/wallet/withdrawals/request', {
        token: memberA.token,
        body: { amount: 2500, destinationPhone: memberA.phone, idempotencyKey: `AUD-RACE-W3-${ts}` },
      }),
    ]);

    const fifteenStatuses = [w1.status, w2.status].sort((a, b) => a - b);
    assert.deepEqual(fifteenStatuses, [201, 400]);
    assert.equal(w3.status, 400);

    const wallet = await testDb.queryOne<any>('SELECT * FROM wallets WHERE user_id = ?', [memberA.id]);
    assert.equal(Number(wallet.available_balance), 500);
    assert.equal(Number(wallet.reserved_payout_balance), 1500);
    assert.ok(Number(wallet.available_balance) >= 0);

    const inv = await verifyWalletLedgerInvariants(memberA.id);
    assert.equal(inv.isBalanced, true, `Invariant drift: ${inv.discrepancies.join('; ')}`);
  });

  await t.test('AUDIT-02: Concurrent identical deposits, duplicate externalReference deposits, and concurrent distinct deposit approvals', async () => {
    const ts = Date.now();
    const sharedKey = `AUD-DEP-IDENT-${ts}`;
    const sharedRef = `TMB-AUD-IDENT-${ts}`;

    // 1. Concurrent identical deposit submissions -> 1x 201, 2x 200 replay, 1 DB row
    const identResps = await Promise.all([
      apiCall('POST', '/wallet/deposits/request', {
        token: memberB.token,
        body: { amount: 1200, paymentMethod: 'CASH_OFFICE_USD', externalReference: sharedRef, idempotencyKey: sharedKey },
      }),
      apiCall('POST', '/wallet/deposits/request', {
        token: memberB.token,
        body: { amount: 1200, paymentMethod: 'CASH_OFFICE_USD', externalReference: sharedRef, idempotencyKey: sharedKey },
      }),
      apiCall('POST', '/wallet/deposits/request', {
        token: memberB.token,
        body: { amount: 1200, paymentMethod: 'CASH_OFFICE_USD', externalReference: sharedRef, idempotencyKey: sharedKey },
      }),
    ]);
    assert.equal(identResps.filter((r) => r.status === 201).length, 1);
    assert.equal(identResps.filter((r) => r.status === 200 && r.data?.idempotentReplay === true).length, 2);
    const depRows = await testDb.queryAll<any>('SELECT id FROM wallet_deposit_requests WHERE idempotency_key = ?', [sharedKey]);
    assert.equal(depRows.length, 1);

    // 2. Concurrent distinct idempotency keys sharing same externalReference -> 1x 201, 1x 409 DUPLICATE_PAYMENT_REFERENCE
    const dupExtRef = `TMB-AUD-DUPREF-${ts}`;
    const [rExt1, rExt2] = await Promise.all([
      apiCall('POST', '/wallet/deposits/request', {
        token: memberB.token,
        body: { amount: 1500, paymentMethod: 'CASH_OFFICE_USD', externalReference: dupExtRef, idempotencyKey: `AUD-DEP-K1-${ts}` },
      }),
      apiCall('POST', '/wallet/deposits/request', {
        token: memberB.token,
        body: { amount: 1500, paymentMethod: 'CASH_OFFICE_USD', externalReference: dupExtRef, idempotencyKey: `AUD-DEP-K2-${ts}` },
      }),
    ]);
    const extStatuses = [rExt1.status, rExt2.status].sort((a, b) => a - b);
    assert.deepEqual(extStatuses, [201, 409]);
    const winnerExt = rExt1.status === 201 ? rExt1 : rExt2;

    // 3. Concurrent approvals of TWO distinct pending deposits for memberB -> exact sum (1200 + 1500 = 2700)
    const [apvA, apvB] = await Promise.all([
      apiCall('POST', `/admin/wallets/deposits/${depRows[0].id}/decision`, {
        token: admin1.token,
        body: { decision: 'APPROVE', reason: 'Concurrent distinct deposit A verified' },
      }),
      apiCall('POST', `/admin/wallets/deposits/${winnerExt.data.deposit.id}/decision`, {
        token: admin2.token,
        body: { decision: 'APPROVE', reason: 'Concurrent distinct deposit B verified' },
      }),
    ]);
    assert.equal(apvA.status, 200);
    assert.equal(apvB.status, 200);

    const wB = await testDb.queryOne<any>('SELECT * FROM wallets WHERE user_id = ?', [memberB.id]);
    assert.equal(Number(wB.available_balance), 2700);
    const invB = await verifyWalletLedgerInvariants(memberB.id);
    assert.equal(invB.isBalanced, true);
  });

  await t.test('AUDIT-03: Insufficient balance rejected across withdrawal, manual debit, and compensating reversal', async () => {
    // memberA currently has available_balance = 500 ($5.00), memberB has 2700 ($27.00)
    const wdrTooHigh = await apiCall('POST', '/wallet/withdrawals/request', {
      token: memberA.token,
      body: { amount: 1000, destinationPhone: memberA.phone, idempotencyKey: `AUD-INSUF-WDR-${Date.now()}` },
    });
    assert.equal(wdrTooHigh.status, 400);

    const debTooHigh = await apiCall('POST', `/admin/wallets/${memberA.id}/debit`, {
      token: admin1.token,
      body: {
        amount: 600,
        adjustmentType: 'MANUAL_DEBIT',
        reason: 'Attempt debit exceeding $5.00 available balance',
      },
    });
    assert.equal(debTooHigh.status, 400);

    // Attempt compensating reversal of memberA's original $20.00 credit when only $5.00 remains available
    const creditTx = await testDb.queryOne<any>(
      "SELECT id FROM wallet_transactions WHERE user_id = ? AND transaction_type = 'PAYMENT_CORRECTION_CREDIT' LIMIT 1",
      [memberA.id]
    );
    assert.ok(creditTx?.id);
    const revTooHigh = await apiCall('POST', `/admin/wallets/${memberA.id}/reverse`, {
      token: admin1.token,
      body: { transactionId: creditTx.id, reason: 'Attempt reversal larger than remaining balance' },
    });
    assert.equal(revTooHigh.status, 400);

    const wA = await testDb.queryOne<any>('SELECT * FROM wallets WHERE user_id = ?', [memberA.id]);
    assert.equal(Number(wA.available_balance), 500);
    assert.equal((await verifyWalletLedgerInvariants(memberA.id)).isBalanced, true);
  });

  await t.test('AUDIT-04: Server-side validation rejects invalid amounts, currency, classification, owner override, and synthetic refs', async () => {
    const badDecimal = await apiCall('POST', '/wallet/withdrawals/request', {
      token: memberB.token,
      body: { amount: '12.50', destinationPhone: memberB.phone },
    });
    const badZero = await apiCall('POST', '/wallet/withdrawals/request', {
      token: memberB.token,
      body: { amount: 0, destinationPhone: memberB.phone },
    });
    const badNeg = await apiCall('POST', `/admin/wallets/${memberB.id}/topup`, {
      token: admin1.token,
      body: { amount: -500, classification: 'REFUND', reason: 'Negative topup test' },
    });
    const badCur = await apiCall('POST', `/admin/wallets/${memberB.id}/topup`, {
      token: admin1.token,
      body: { amount: 500, currency: 'RWF', classification: 'REFUND', reason: 'Legacy currency test' },
    });
    const badClass = await apiCall('POST', `/admin/wallets/${memberB.id}/topup`, {
      token: admin1.token,
      body: { amount: 500, classification: 'TASK_APPROVAL', reason: 'Fabricate task earnings' },
    });
    const badOwner = await apiCall('POST', '/wallet/withdrawals/request', {
      token: memberB.token,
      body: { amount: 1000, userId: memberA.id, destinationPhone: memberA.phone },
    });
    const badRef = await apiCall('POST', '/wallet/deposits/request', {
      token: memberB.token,
      body: { amount: 1000, paymentMethod: 'CASH_OFFICE_USD', externalReference: 'TEST-123456' },
    });

    assert.equal(badDecimal.status, 400);
    assert.equal(badZero.status, 400);
    assert.equal(badNeg.status, 400);
    assert.equal(badCur.status, 400);
    assert.equal(badClass.status, 400);
    assert.equal(badOwner.status, 403);
    assert.equal(badRef.status, 400);

    // Direct ledger helper rejects negative amount and non-matching currency
    await assert.rejects(
      () =>
        testDb.transaction((trx) =>
          applyWalletTransactionInTrx(trx, {
            userId: memberB.id,
            transactionType: 'REFUND_CREDIT',
            transactionCategory: 'REFUND',
            direction: 'CREDIT',
            amount: -100,
            currency: 'USD',
            referenceType: 'TEST',
            referenceId: 'neg',
            fundingSourceType: 'AURUM_REFUND_POOL',
            description: 'Negative helper test',
            idempotencyKey: `AUD-NEG-${Date.now()}`,
          })
        ),
      (err: any) => err?.statusCode === 400
    );
  });

  await t.test('AUDIT-05: Audit logs capture sensitive wallet actions, payout reversals, and blocked reversal attempts', async () => {
    const ts = Date.now();
    // Create and settle a $10.00 withdrawal for memberB, then run dual-admin reversal and inspect audit_logs
    const wReq = await apiCall('POST', '/wallet/withdrawals/request', {
      token: memberB.token,
      body: { amount: 1000, destinationPhone: memberB.phone, idempotencyKey: `AUD-REV-WDR-${ts}` },
    });
    assert.equal(wReq.status, 201);
    const wId = wReq.data.withdrawal.id as string;

    assert.equal(
      (await apiCall('POST', `/admin/wallets/withdrawals/${wId}/decision`, {
        token: admin1.token,
        body: { action: 'APPROVE', notes: 'Audit approve payout' },
      })).status,
      200
    );
    assert.equal(
      (await apiCall('POST', `/admin/wallets/withdrawals/${wId}/decision`, {
        token: admin1.token,
        body: {
          action: 'START_PROCESSING',
          payoutChannel: 'USD_BANK_TRANSFER_MANUAL',
          externalReference: `AUD-OUT-${ts}`,
          evidenceReference: `AUD-SLIP-${ts}`,
          notes: 'Audit process payout',
        },
      })).status,
      200
    );
    assert.equal(
      (await apiCall('POST', `/admin/wallets/withdrawals/${wId}/decision`, {
        token: admin2.token,
        body: { action: 'CONFIRM_SETTLEMENT', notes: 'Audit confirm settlement' },
      })).status,
      200
    );

    // Blocked claim using PROVIDER_CONFIRMED_EVIDENCE -> must log ADMIN_WITHDRAWAL_DECISION_BLOCKED
    const blockedProv = await apiCall('POST', `/admin/wallets/withdrawals/${wId}/decision`, {
      token: admin1.token,
      body: {
        action: 'SUBMIT_PAYOUT_REVERSAL',
        reversalReference: `AUD-RET-${ts}`,
        evidenceReference: `AUD-EVID-${ts}`,
        evidenceVerificationSource: 'PROVIDER_CONFIRMED_EVIDENCE',
        reversalEvidenceBase64: SAMPLE_PNG_DATA_URI,
        reversalEvidenceFileName: 'prov.png',
        reversalEvidenceMimeType: 'image/png',
        notes: 'Attempt unintegrated provider classification',
      },
    });
    assert.equal(blockedProv.status, 400);

    // Valid Step 1 & Step 2
    const subOk = await apiCall('POST', `/admin/wallets/withdrawals/${wId}/decision`, {
      token: admin1.token,
      body: {
        action: 'SUBMIT_PAYOUT_REVERSAL',
        reversalReference: `AUD-RET-${ts}`,
        evidenceReference: `AUD-EVID-${ts}`,
        evidenceVerificationSource: 'MANUALLY_VERIFIED_EVIDENCE',
        reversalEvidenceBase64: SAMPLE_PNG_DATA_URI,
        reversalEvidenceFileName: 'manual.png',
        reversalEvidenceMimeType: 'image/png',
        notes: 'Valid manual bank return proof',
      },
    });
    assert.equal(subOk.status, 202);
    const wRow = await testDb.queryOne<any>('SELECT reversal_evidence_file_path FROM wallet_withdrawal_requests WHERE id = ?', [wId]);
    if (wRow?.reversal_evidence_file_path) {
      createdEvidenceFiles.push(path.resolve(process.cwd(), 'uploads', 'reversal-evidence', path.basename(wRow.reversal_evidence_file_path)));
    }

    const verOk = await apiCall('POST', `/admin/wallets/withdrawals/${wId}/decision`, {
      token: admin2.token,
      body: { action: 'VERIFY_PAYOUT_REVERSAL', notes: 'Second admin verified manual return proof' },
    });
    assert.equal(verOk.status, 200);

    const auditRows = await testDb.queryAll<any>(
      'SELECT action, actor_id, details_json FROM audit_logs WHERE resource_id = ? ORDER BY created_at ASC',
      [wId]
    );
    const actions = auditRows.map((r) => r.action);
    assert.ok(actions.includes('WALLET_WITHDRAWAL_REQUESTED'));
    assert.ok(actions.includes('ADMIN_WITHDRAWAL_APPROVE'));
    assert.ok(actions.includes('ADMIN_WITHDRAWAL_START_PROCESSING'));
    assert.ok(actions.includes('ADMIN_WITHDRAWAL_CONFIRM_SETTLEMENT'));
    assert.ok(actions.includes('ADMIN_WITHDRAWAL_DECISION_BLOCKED'));
    assert.ok(actions.includes('ADMIN_WITHDRAWAL_SUBMIT_PAYOUT_REVERSAL'));
    assert.ok(actions.includes('ADMIN_WITHDRAWAL_VERIFY_PAYOUT_REVERSAL'));

    const verAudit = auditRows.find((r) => r.action === 'ADMIN_WITHDRAWAL_VERIFY_PAYOUT_REVERSAL');
    const verDetails = JSON.parse(verAudit.details_json);
    assert.equal(verDetails.verificationMode, 'ADMIN_MANUAL_REVIEW');
    assert.equal(verDetails.providerApiConfirmed, false);
    assert.equal((await verifyWalletLedgerInvariants(memberB.id)).isBalanced, true);
  });
});
