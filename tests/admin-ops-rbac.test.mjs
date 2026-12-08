import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import Database from 'better-sqlite3';
import WebSocket from 'ws';

const TEST_PORT = 3104;
const BASE_URL = `http://127.0.0.1:${TEST_PORT}`;
const WS_BASE_URL = `ws://127.0.0.1:${TEST_PORT}/ws/order-chat`;
const TEST_DB = '/tmp/otlobha_admin_ops_rbac_test.db';

function cleanupDb() {
  for (const suffix of ['', '-wal', '-shm']) {
    try {
      fs.unlinkSync(TEST_DB + suffix);
    } catch {
      // ignore
    }
  }
}

async function waitForServer(url, timeoutMs = 15000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const res = await fetch(`${url}/api/health`);
      if (res.ok) return;
    } catch {
      // retry
    }
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error(`Test server at ${url} did not become ready in ${timeoutMs}ms`);
}

async function jsonFetch(urlPath, opts = {}) {
  const res = await fetch(`${BASE_URL}${urlPath}`, {
    ...opts,
    headers: {
      'Content-Type': 'application/json',
      ...(opts.headers || {}),
    },
  });
  let body = null;
  try {
    body = await res.json();
  } catch {
    body = null;
  }
  return { status: res.status, body, headers: res.headers };
}

async function loginAdmin(email, password) {
  const res = await jsonFetch('/api/auth/admin/login', {
    method: 'POST',
    body: JSON.stringify({ email, password }),
  });
  assert.equal(res.status, 200, `Admin login failed for ${email}: ${JSON.stringify(res.body)}`);
  assert.ok(res.body?.tokens?.access_token);
  return {
    user: res.body.user,
    token: res.body.tokens.access_token,
    refreshToken: res.body.tokens.refresh_token,
  };
}

function openWsClient(url, opts = {}) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(url, opts);
    const messages = [];
    let opened = false;
    const timer = setTimeout(() => {
      if (!opened) {
        try {
          ws.terminate();
        } catch {
          // ignore
        }
        reject(new Error(`Timeout waiting WS open for ${url}`));
      }
    }, 5000);
    ws.on('message', (raw) => {
      try {
        messages.push(JSON.parse(raw.toString()));
      } catch {
        messages.push(raw.toString());
      }
    });
    ws.on('open', () => {
      opened = true;
      clearTimeout(timer);
      resolve({ ws, messages });
    });
    ws.on('unexpected-response', (_req, res) => {
      clearTimeout(timer);
      reject(new Error(`Unexpected HTTP ${res.statusCode} when opening ${url}`));
    });
    ws.on('error', (err) => {
      if (!opened) {
        clearTimeout(timer);
        reject(err);
      }
    });
  });
}

async function waitForWsMessage(messages, predicate, timeoutMs = 4000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    const found = messages.find(predicate);
    if (found) return found;
    await new Promise((r) => setTimeout(r, 60));
  }
  throw new Error(`Timed out waiting for matching WS message. Received: ${JSON.stringify(messages)}`);
}

async function run() {
  cleanupDb();
  const tsxBin = path.resolve(process.cwd(), 'node_modules/.bin/tsx');
  const serverProc = spawn(tsxBin, ['server.ts'], {
    cwd: process.cwd(),
    detached: true,
    env: {
      ...process.env,
      NODE_ENV: 'development',
      DISABLE_VITE: '1',
      PORT: String(TEST_PORT),
      OTLOBHA_DB_PATH: TEST_DB,
      DATABASE_URL: '',
      SQL_HOST: '',
      SQL_USER: '',
      SQL_PASSWORD: '',
      SQL_DB_NAME: '',
      FIREBASE_SERVICE_ACCOUNT_JSON: '',
      JWT_ACCESS_SECRET: 'admin_ops_test_access_secret_32_chars_min_1234',
      JWT_REFRESH_SECRET: 'admin_ops_test_refresh_secret_32_chars_min_5678',
      SUPER_ADMIN_EMAIL: 'anas2002abdo@gmail.com',
      SUPER_ADMIN_PASSWORD: 'Owner#StrongPassword2026',
      SUPER_ADMIN_NAME: 'مالك المنظومة',
      SMTP_USER: '',
      SMTP_PASS: '',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });

  let serverLogs = '';
  serverProc.stdout.on('data', (d) => {
    serverLogs += d.toString();
  });
  serverProc.stderr.on('data', (d) => {
    serverLogs += d.toString();
  });

  try {
    await waitForServer(BASE_URL);
    console.log('=== [1] Protected Owner Login & 4 Canonical RBAC Roles Provisioning ===');

    const owner = await loginAdmin('anas2002abdo@gmail.com', 'Owner#StrongPassword2026');
    assert.equal(owner.user.role, 'super_admin');

    const rolesRes = await jsonFetch('/api/admin/rbac/roles', {
      headers: { Authorization: `Bearer ${owner.token}` },
    });
    assert.equal(rolesRes.status, 200);
    assert.deepEqual(
      rolesRes.body.roles.map((r) => r.code).sort(),
      ['customer_support', 'finance_manager', 'operations_manager', 'super_admin']
    );

    // Owner creates the 3 operational staff roles + 1 delegated super_admin
    const opsCreate = await jsonFetch('/api/admin/users', {
      method: 'POST',
      headers: { Authorization: `Bearer ${owner.token}` },
      body: JSON.stringify({
        full_name: 'أحمد التشغيل',
        email: 'ops.lead@otlobha.eg',
        password: 'Staff#Password123',
        role_code: 'operations_manager',
      }),
    });
    assert.equal(opsCreate.status, 201, JSON.stringify(opsCreate.body));

    const supCreate = await jsonFetch('/api/admin/users', {
      method: 'POST',
      headers: { Authorization: `Bearer ${owner.token}` },
      body: JSON.stringify({
        full_name: 'سارة الدعم',
        email: 'support.agent@otlobha.eg',
        password: 'Staff#Password123',
        role_code: 'customer_support',
      }),
    });
    assert.equal(supCreate.status, 201, JSON.stringify(supCreate.body));

    const finCreate = await jsonFetch('/api/admin/users', {
      method: 'POST',
      headers: { Authorization: `Bearer ${owner.token}` },
      body: JSON.stringify({
        full_name: 'محمود المحاسب',
        email: 'finance.lead@otlobha.eg',
        password: 'Staff#Password123',
        role_code: 'finance_manager',
      }),
    });
    assert.equal(finCreate.status, 201, JSON.stringify(finCreate.body));

    const deputySuperCreate = await jsonFetch('/api/admin/users', {
      method: 'POST',
      headers: { Authorization: `Bearer ${owner.token}` },
      body: JSON.stringify({
        full_name: 'نائب المدير العام',
        email: 'deputy.super@otlobha.eg',
        password: 'Staff#Password123',
        role_code: 'super_admin',
      }),
    });
    assert.equal(deputySuperCreate.status, 201, JSON.stringify(deputySuperCreate.body));

    const ops = await loginAdmin('ops.lead@otlobha.eg', 'Staff#Password123');
    const sup = await loginAdmin('support.agent@otlobha.eg', 'Staff#Password123');
    const fin = await loginAdmin('finance.lead@otlobha.eg', 'Staff#Password123');
    const deputySuper = await loginAdmin('deputy.super@otlobha.eg', 'Staff#Password123');

    // Protected Owner Guard checks: non-owner (even another super_admin) CANNOT edit/delete owner or create/promote super_admin
    assert.equal(
      (
        await jsonFetch(`/api/admin/users/${owner.user.id}`, {
          method: 'PATCH',
          headers: { Authorization: `Bearer ${deputySuper.token}` },
          body: JSON.stringify({ is_active: false }),
        })
      ).status,
      403
    );
    assert.equal(
      (
        await jsonFetch(`/api/admin/users/${owner.user.id}`, {
          method: 'DELETE',
          headers: { Authorization: `Bearer ${deputySuper.token}` },
        })
      ).status,
      403
    );
    assert.equal(
      (
        await jsonFetch('/api/admin/users', {
          method: 'POST',
          headers: { Authorization: `Bearer ${deputySuper.token}` },
          body: JSON.stringify({
            full_name: 'سوبر أدمن غير مفوض',
            email: 'unauth.super@otlobha.eg',
            password: 'Staff#Password123',
            role_code: 'super_admin',
          }),
        })
      ).status,
      403
    );
    assert.equal(
      (
        await jsonFetch(`/api/admin/users/${opsCreate.body.user.id}`, {
          method: 'PATCH',
          headers: { Authorization: `Bearer ${deputySuper.token}` },
          body: JSON.stringify({ role_code: 'super_admin' }),
        })
      ).status,
      403
    );
    console.log('PASS: Protected Owner account and super_admin creation/elevation guards verified.');

    console.log('\n=== [2] Strict 4-Role RBAC Matrix Enforcement ===');
    const seedDb = new Database(TEST_DB);
    seedDb.prepare(`
      INSERT INTO merchants (id, email, business_name_ar, business_name_en, merchant_type, branch_name, zone_name, phone, verification_status, is_open_now)
      VALUES ('mer_test_1', 'mer.test1@otlobha.eg', 'سوبر ماركت اختبار', 'Test Market', 'supermarket', 'الفرع الرئيسي', 'وسط مدينة المنزلة', '01011223344', 'approved', 1)
    `).run();
    seedDb.prepare(`
      INSERT INTO categories (id, scope, merchant_id, name_ar, name_en)
      VALUES ('cat_test_1', 'merchant', 'mer_test_1', 'بقالة', 'Grocery')
    `).run();
    seedDb.prepare(`
      INSERT INTO products (id, merchant_id, category_id, name_ar, name_en, base_price, stock_quantity, is_available)
      VALUES ('prd_test_1', 'mer_test_1', 'cat_test_1', 'أرز بسمتي', 'Basmati Rice', 120, 50, 1)
    `).run();
    seedDb.prepare(`
      INSERT INTO captains (id, user_id, username, full_name, phone, national_id, zone_name, vehicle_type, vehicle_model, plate_number, allowed_services_json, verification_status, availability_status, lat, lng)
      VALUES
        ('cap_test_1', 'usr_cap_test_1', 'captest1', 'كابتن اختبار 1', '01077889901', '29901011234561', 'وسط مدينة المنزلة', 'moto', 'بجاج', 'د أ س 111', '["stores","rides"]', 'approved', 'available', 31.1583, 31.9369),
        ('cap_test_2', 'usr_cap_test_2', 'captest2', 'كابتن اختبار 2', '01077889902', '29901011234562', 'وسط مدينة المنزلة', 'moto', 'هوندا', 'د أ س 222', '["stores","rides"]', 'approved', 'available', 31.1589, 31.9375)
    `).run();
    seedDb.prepare(`
      INSERT INTO complaints (id, ticket_number, complainant_name, service_type, category, description, status)
      VALUES ('cmp_test_1', 'CMP-TEST-01', 'عميل اختبار الإدارة', 'stores', 'تأخير توصيل', 'تأخر الطلب أثناء الاختبار', 'open')
    `).run();
    seedDb.close();
    const complaintId = 'cmp_test_1';

    const custReg = await jsonFetch('/api/mobile/customer/register-direct', {
      method: 'POST',
      body: JSON.stringify({
        email: 'client.ops@otlobha.eg',
        full_name: 'عميل اختبار الإدارة',
        phone: '01033445566',
        password: 'Cust#Password123',
      }),
    });
    assert.equal(custReg.status, 201, `Customer direct register failed: ${JSON.stringify(custReg.body)}`);
    const custToken = custReg.body.tokens.access_token;

    const orderRes = await jsonFetch('/api/orders', {
      method: 'POST',
      headers: { Authorization: `Bearer ${custToken}` },
      body: JSON.stringify({
        merchant_id: 'mer_test_1',
        zone_id: 'zn_city_center',
        address_landmark: 'شارع بورسعيد - اختبار الإدارة',
        order_channel: 'catalog',
        items: [{ product_id: 'prd_test_1', quantity: 1 }],
      }),
    });
    assert.equal(orderRes.status, 201, `Create order failed: ${JSON.stringify(orderRes.body)}`);
    const orderId = orderRes.body.id;

    // 2a. Finance Manager (Accountant) boundaries
    assert.equal(
      (await jsonFetch('/api/finance/ledger', { headers: { Authorization: `Bearer ${fin.token}` } })).status,
      200
    );
    assert.equal(
      (await jsonFetch('/api/admin/reports/summary', { headers: { Authorization: `Bearer ${fin.token}` } })).status,
      200
    );
    assert.equal(
      (
        await jsonFetch(`/api/admin/orders/${orderId}/assign`, {
          method: 'POST',
          headers: { Authorization: `Bearer ${fin.token}` },
          body: JSON.stringify({ captain_id: 'cap_1' }),
        })
      ).status,
      403
    );
    assert.equal(
      (await jsonFetch(`/api/orders/${orderId}/chat`, { headers: { Authorization: `Bearer ${fin.token}` } })).status,
      403
    );
    assert.equal(
      (await jsonFetch('/api/support/tickets', { headers: { Authorization: `Bearer ${fin.token}` } })).status,
      403
    );
    assert.equal(
      (await jsonFetch('/api/admin/users', { headers: { Authorization: `Bearer ${fin.token}` } })).status,
      403
    );

    // 2b. Customer Support boundaries + Audited Sensitive Chat Access
    assert.equal(
      (await jsonFetch('/api/admin/support/overview', { headers: { Authorization: `Bearer ${sup.token}` } })).status,
      200
    );
    assert.equal(
      (await jsonFetch('/api/finance/ledger', { headers: { Authorization: `Bearer ${sup.token}` } })).status,
      403
    );
    assert.equal(
      (
        await jsonFetch('/api/finance/wallet-adjust', {
          method: 'POST',
          headers: { Authorization: `Bearer ${sup.token}` },
          body: JSON.stringify({ wallet_id: 'wal_1', amount: 10, reason: 'اختبار مرفوض' }),
        })
      ).status,
      403
    );
    assert.equal(
      (
        await jsonFetch(`/api/admin/orders/${orderId}/assign`, {
          method: 'POST',
          headers: { Authorization: `Bearer ${sup.token}` },
          body: JSON.stringify({ captain_id: 'cap_1' }),
        })
      ).status,
      403
    );
    assert.equal(
      (await jsonFetch(`/api/orders/${orderId}`, { method: 'DELETE', headers: { Authorization: `Bearer ${sup.token}` } })).status,
      403
    );

    // Support views & intervenes in order chat -> MUST succeed and log sensitive access
    assert.equal(
      (await jsonFetch(`/api/orders/${orderId}/chat`, { headers: { Authorization: `Bearer ${sup.token}` } })).status,
      200
    );
    assert.equal(
      (
        await jsonFetch(`/api/orders/${orderId}/chat`, {
          method: 'POST',
          headers: { Authorization: `Bearer ${sup.token}` },
          body: JSON.stringify({ message_text: 'تدخل الدعم الفني لمتابعة الطلب' }),
        })
      ).status,
      201
    );

    const supEscalate = await jsonFetch(`/api/admin/support/complaints/${complaintId}/escalate`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${sup.token}` },
      body: JSON.stringify({ target_role: 'operations_manager', reason: 'العميل يطلب تصعيد فوري' }),
    });
    assert.equal(supEscalate.status, 200);

    // 2c. Operations Manager boundaries
    assert.equal(
      (await jsonFetch('/api/admin/captains/overview', { headers: { Authorization: `Bearer ${ops.token}` } })).status,
      200
    );
    assert.equal(
      (await jsonFetch('/api/admin/merchants/overview', { headers: { Authorization: `Bearer ${ops.token}` } })).status,
      200
    );
    assert.equal(
      (await jsonFetch(`/api/admin/orders/${orderId}/details`, { headers: { Authorization: `Bearer ${ops.token}` } })).status,
      200
    );
    assert.equal(
      (
        await jsonFetch('/api/admin/alert-settings', {
          method: 'PUT',
          headers: { Authorization: `Bearer ${ops.token}` },
          body: JSON.stringify({ unassigned_alert_min: 3 }),
        })
      ).status,
      403
    );
    assert.equal(
      (
        await jsonFetch('/api/admin/users', {
          method: 'POST',
          headers: { Authorization: `Bearer ${ops.token}` },
          body: JSON.stringify({
            full_name: 'غير مصرح',
            email: 'no@otlobha.eg',
            password: 'Staff#Password123',
            role_code: 'customer_support',
          }),
        })
      ).status,
      403
    );
    console.log('PASS: All 4 canonical roles enforced strictly across operations, support, finance, and governance endpoints.');

    console.log('\n=== [3] Smart Alert Engine, Deduplication, Auto-Escalation, Auto-Resolve & WebSocket ===');
    const opsWs = await openWsClient(`${WS_BASE_URL}?channel=admin`, {
      headers: { Authorization: `Bearer ${ops.token}` },
    });

    // Age order by 6 minutes (unassigned -> important 5m alert)
    const db = new Database(TEST_DB);
    const sixMinAgo = new Date(Date.now() - 6 * 60 * 1000).toISOString();
    db.prepare('UPDATE orders SET created_at = ? WHERE id = ?').run(sixMinAgo, orderId);

    const sweep1 = await jsonFetch('/api/admin/alerts/sweep', {
      method: 'POST',
      headers: { Authorization: `Bearer ${ops.token}` },
    });
    assert.equal(sweep1.status, 200);
    assert.ok(sweep1.body.created >= 1, 'Expected 5-minute unassigned alert to be created');

    await waitForWsMessage(
      opsWs.messages,
      (m) => m.type === 'admin:alert' && m.alert?.alert_type === 'order_unassigned_5m' && m.alert?.order_id === orderId
    );

    // Repeat sweep immediately -> must deduplicate cleanly (no duplicate alert rows)
    const sweepDup = await jsonFetch('/api/admin/alerts/sweep', {
      method: 'POST',
      headers: { Authorization: `Bearer ${ops.token}` },
    });
    assert.equal(sweepDup.status, 200);
    const count5m = db
      .prepare("SELECT COUNT(*) as c FROM admin_alerts WHERE order_id = ? AND alert_type = 'order_unassigned_5m'")
      .get(orderId).c;
    assert.equal(count5m, 1, 'Alert deduplication must keep exactly one alert per dedupe_key');

    // Backdate last_notified_at of 5m alert by 10m -> sweep MUST auto-escalate it
    const tenMinAgo = new Date(Date.now() - 10 * 60 * 1000).toISOString();
    db.prepare("UPDATE admin_alerts SET last_notified_at = ? WHERE order_id = ? AND alert_type = 'order_unassigned_5m'").run(
      tenMinAgo,
      orderId
    );
    const sweepEsc = await jsonFetch('/api/admin/alerts/sweep', {
      method: 'POST',
      headers: { Authorization: `Bearer ${ops.token}` },
    });
    assert.equal(sweepEsc.status, 200);
    const esc5mAlert = db
      .prepare("SELECT * FROM admin_alerts WHERE order_id = ? AND alert_type = 'order_unassigned_5m'")
      .get(orderId);
    assert.equal(esc5mAlert.status, 'escalated');
    assert.ok(Number(esc5mAlert.escalation_level) >= 1);

    // Age order to 12 minutes AND simulate 3 failed dispatch attempts -> triggers urgent alert
    const twelveMinAgo = new Date(Date.now() - 12 * 60 * 1000).toISOString();
    db.prepare('UPDATE orders SET created_at = ? WHERE id = ?').run(twelveMinAgo, orderId);
    for (let i = 1; i <= 3; i++) {
      db.prepare(
        `INSERT INTO order_dispatch_attempts (id, order_id, captain_id, captain_name, attempt_number, status, reason, triggered_by)
         VALUES (?, ?, 'cap_test_1', 'كابتن 1', ?, 'timeout', 'انتهت مهلة الرد', 'system')`
      ).run(`att_test_${i}`, orderId, i);
    }

    const sweep2 = await jsonFetch('/api/admin/alerts/sweep', {
      method: 'POST',
      headers: { Authorization: `Bearer ${ops.token}` },
    });
    assert.equal(sweep2.status, 200);
    const urgentAlert = db
      .prepare("SELECT * FROM admin_alerts WHERE order_id = ? AND alert_type = 'order_unassigned_urgent'")
      .get(orderId);
    assert.ok(urgentAlert, 'Expected urgent 10m + 3-attempts alert to be created');
    assert.equal(urgentAlert.severity, 'urgent');

    // 3b. Conflict-safe optimistic locking + Idempotency-Key on captain assignment
    const conflictAssign = await jsonFetch(`/api/admin/orders/${orderId}/assign`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${ops.token}` },
      body: JSON.stringify({ captain_id: 'cap_test_1', expected_captain_id: 'cap_test_2' }),
    });
    assert.equal(conflictAssign.status, 409, 'Stale expected_captain_id must fail with 409 Conflict');

    const idemKey = 'idem-assign-test-001';
    const goodAssign = await jsonFetch(`/api/admin/orders/${orderId}/assign`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${ops.token}`,
        'Idempotency-Key': idemKey,
      },
      body: JSON.stringify({ captain_id: 'cap_test_1', expected_captain_id: null, reason: 'إسناد تجريبي فوري' }),
    });
    assert.equal(goodAssign.status, 200);
    assert.equal(goodAssign.body.captain_id, 'cap_test_1');

    // Replaying same Idempotency-Key returns first response without double mutation
    const replayAssign = await jsonFetch(`/api/admin/orders/${orderId}/assign`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${ops.token}`,
        'Idempotency-Key': idemKey,
      },
      body: JSON.stringify({ captain_id: 'cap_test_2', expected_captain_id: null }),
    });
    assert.equal(replayAssign.status, 200);
    assert.equal(replayAssign.body.captain_id, 'cap_test_1');

    // Assigning captain MUST auto-resolve unassigned alerts and stop escalation
    const openUnassignedAfter = db
      .prepare(
        "SELECT COUNT(*) as c FROM admin_alerts WHERE order_id = ? AND alert_type IN ('order_unassigned_5m', 'order_unassigned_urgent') AND status != 'resolved'"
      )
      .get(orderId).c;
    assert.equal(openUnassignedAfter, 0, 'Unassigned alerts must auto-resolve when captain is assigned');

    const sweepAfterResolve = await jsonFetch('/api/admin/alerts/sweep', {
      method: 'POST',
      headers: { Authorization: `Bearer ${ops.token}` },
    });
    assert.equal(sweepAfterResolve.status, 200);
    const resolvedEscLevel = db
      .prepare("SELECT status, escalation_level FROM admin_alerts WHERE order_id = ? AND alert_type = 'order_unassigned_urgent'")
      .get(orderId);
    assert.equal(resolvedEscLevel.status, 'resolved');
    assert.equal(Number(resolvedEscLevel.escalation_level), 0);

    opsWs.ws.close();
    console.log('PASS: Smart alert thresholds, deduplication, auto-escalation, conflict/idempotent assignment, and auto-resolve verified.');

    console.log('\n=== [4] Audit Logs, Unified Search, Alert Settings & Real .xlsx Excel Export ===');
    // Check sensitive chat audit log was written
    const chatAccessAudit = db
      .prepare("SELECT COUNT(*) as c FROM audit_logs WHERE action = 'ADMIN_SENSITIVE_CHAT_ACCESSED' AND entity_id = ?")
      .get(orderId).c;
    const chatInterveneAudit = db
      .prepare("SELECT COUNT(*) as c FROM audit_logs WHERE action = 'ADMIN_CHAT_INTERVENTION' AND entity_id = ?")
      .get(orderId).c;
    assert.ok(chatAccessAudit >= 1, 'Expected ADMIN_SENSITIVE_CHAT_ACCESSED audit entry');
    assert.ok(chatInterveneAudit >= 1, 'Expected ADMIN_CHAT_INTERVENTION audit entry');

    // Super Admin updates alert settings
    const settingsRes = await jsonFetch('/api/admin/alert-settings', {
      method: 'PUT',
      headers: { Authorization: `Bearer ${owner.token}` },
      body: JSON.stringify({ unassigned_alert_min: 5, unassigned_urgent_min: 10, max_assign_attempts_urgent: 3 }),
    });
    assert.equal(settingsRes.status, 200);

    // Unified search (RBAC-filtered)
    const searchRes = await jsonFetch('/api/admin/search?q=اختبار', {
      headers: { Authorization: `Bearer ${sup.token}` },
    });
    assert.equal(searchRes.status, 200);
    assert.ok(Array.isArray(searchRes.body.customers) && searchRes.body.customers.length >= 1);

    // Accountant exports real .xlsx workbook (ZIP magic bytes PK\x03\x04)
    const xlsxRes = await fetch(`${BASE_URL}/api/admin/reports/export.xlsx`, {
      headers: { Authorization: `Bearer ${fin.token}` },
    });
    assert.equal(xlsxRes.status, 200);
    const buf = Buffer.from(await xlsxRes.arrayBuffer());
    assert.ok(buf.length > 500, 'Expected non-empty .xlsx buffer');
    assert.equal(buf[0], 0x50, 'Expected ZIP magic P');
    assert.equal(buf[1], 0x4b, 'Expected ZIP magic K');

    const exportAudit = db
      .prepare("SELECT COUNT(*) as c FROM audit_logs WHERE action = 'ADMIN_REPORT_EXPORTED'")
      .get().c;
    assert.ok(exportAudit >= 1, 'Expected ADMIN_REPORT_EXPORTED audit entry');

    db.close();
    console.log('PASS: Sensitive chat audit logs, unified search, alert settings, and real .xlsx Excel export verified.');
    console.log('\nALL OTLOBHA ADMIN RBAC & SMART OPS TESTS PASSED!');
  } catch (err) {
    console.error('\nADMIN OPS TEST FAILURE:', err);
    console.error('Server logs:\n', serverLogs);
    process.exitCode = 1;
  } finally {
    try {
      if (serverProc.pid) process.kill(-serverProc.pid, 'SIGKILL');
    } catch {
      // ignore
    }
    cleanupDb();
  }
}

run();
