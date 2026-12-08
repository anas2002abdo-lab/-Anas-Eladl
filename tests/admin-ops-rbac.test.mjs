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

    console.log('PASS: Sensitive chat audit logs, unified search, alert settings, and real .xlsx Excel export verified.');

    console.log('\n=== [5] Enriched Dashboard, Admin Notifications & Operational Tasks Assignment ===');
    // 5a. Enriched Dashboard payload for redesigned Otlobha Admin home
    const dashRes = await jsonFetch('/api/admin/dashboard', {
      headers: { Authorization: `Bearer ${ops.token}` },
    });
    assert.equal(dashRes.status, 200, JSON.stringify(dashRes.body));
    const dash = dashRes.body.dashboard;
    assert.ok(Array.isArray(dash?.orders_series_7d) && dash.orders_series_7d.length === 7, 'Expected 7-day orders series');
    assert.ok(Array.isArray(dash?.recent_orders) && dash.recent_orders.length >= 1, 'Expected recent orders list');
    assert.ok(typeof dash?.operations?.growth_pct === 'number', 'Expected numeric growth_pct');
    assert.ok(dash?.tasks && typeof dash.tasks.total_open === 'number', 'Expected tasks KPI block');

    // 5b. Super Admin sends direct notification to Admin app staff & staff reads it via /api/mobile/notifications?app=admin
    const adminNotifRes = await jsonFetch('/api/notifications', {
      method: 'POST',
      headers: { Authorization: `Bearer ${owner.token}` },
      body: JSON.stringify({
        title_ar: 'تنبيه إداري عاجل',
        body_ar: 'يرجى متابعة ضغط الطلبات في وسط المنزلة الآن',
        target_app: 'admin',
        recipient_id: ops.user.id,
        deep_link: `order:${orderId}`,
      }),
    });
    assert.equal(adminNotifRes.status, 201, JSON.stringify(adminNotifRes.body));

    const opsInbox = await jsonFetch('/api/mobile/notifications?app=admin', {
      headers: { Authorization: `Bearer ${ops.token}` },
    });
    assert.equal(opsInbox.status, 200, JSON.stringify(opsInbox.body));
    assert.ok(
      Array.isArray(opsInbox.body) &&
        opsInbox.body.some((n) => n.title_ar === 'تنبيه إداري عاجل' && n.recipient_id === ops.user.id),
      'Expected ops manager to receive targeted admin notification'
    );

    // Support user MUST NOT see ops manager's personal admin notification
    const supInbox = await jsonFetch('/api/mobile/notifications?app=admin', {
      headers: { Authorization: `Bearer ${sup.token}` },
    });
    assert.equal(supInbox.status, 200);
    assert.ok(
      Array.isArray(supInbox.body) &&
        !supInbox.body.some((n) => n.title_ar === 'تنبيه إداري عاجل'),
      'Personal admin notifications must be scoped to recipient_id'
    );

    // 5c. RBAC-filtered task assignees endpoint
    const orderAssigneesRes = await jsonFetch('/api/admin/tasks/assignees?task_type=orders', {
      headers: { Authorization: `Bearer ${owner.token}` },
    });
    assert.equal(orderAssigneesRes.status, 200, JSON.stringify(orderAssigneesRes.body));
    const orderAssigneeIds = orderAssigneesRes.body.assignees.map((a) => a.id);
    assert.ok(orderAssigneeIds.includes(ops.user.id), 'Operations manager must be eligible for orders tasks');
    assert.ok(!orderAssigneeIds.includes(fin.user.id), 'Finance manager must NOT be eligible for orders tasks');
    assert.ok(!orderAssigneeIds.includes(sup.user.id), 'Customer support must NOT be eligible for orders tasks');

    // Non-Super-Admin cannot assign operational tasks to others
    const forbiddenTaskCreate = await jsonFetch('/api/admin/tasks', {
      method: 'POST',
      headers: { Authorization: `Bearer ${ops.token}` },
      body: JSON.stringify({
        title_ar: 'محاولة غير مصرح بها',
        description_ar: 'وصف اختبار',
        task_type: 'orders',
        assigned_to_id: ops.user.id,
      }),
    });
    assert.equal(forbiddenTaskCreate.status, 403);

    // Assigning orders task to Finance Manager MUST be rejected (400 role mismatch)
    const mismatchTask = await jsonFetch('/api/admin/tasks', {
      method: 'POST',
      headers: { Authorization: `Bearer ${owner.token}` },
      body: JSON.stringify({
        title_ar: 'متابعة طلب متأخر',
        description_ar: 'تفاصيل المتابعة العاجلة',
        task_type: 'orders',
        assigned_to_id: fin.user.id,
      }),
    });
    assert.equal(mismatchTask.status, 400, 'Role-mismatched assignee must fail with 400');

    // Valid operational task creation with Idempotency-Key + duplicate guard
    const taskIdemKey = 'idem-task-create-001';
    const createdTaskRes = await jsonFetch('/api/admin/tasks', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${owner.token}`,
        'Idempotency-Key': taskIdemKey,
      },
      body: JSON.stringify({
        title_ar: 'إسناد فوري للطلب المتعثر',
        description_ar: 'تواصل مع الكابتن وأكد استلام الطلب من المتجر خلال 10 دقائق',
        task_type: 'orders',
        priority: 'urgent',
        assigned_to_id: ops.user.id,
        related_order_id: orderId,
        due_in_minutes: 30,
      }),
    });
    assert.equal(createdTaskRes.status, 201, JSON.stringify(createdTaskRes.body));
    const taskId = createdTaskRes.body.task.id;
    assert.equal(createdTaskRes.body.task.status, 'new');
    assert.equal(createdTaskRes.body.task.assigned_to_id, ops.user.id);

    // Idempotency replay returns same task without creating a duplicate
    const replayTaskRes = await jsonFetch('/api/admin/tasks', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${owner.token}`,
        'Idempotency-Key': taskIdemKey,
      },
      body: JSON.stringify({
        title_ar: 'إسناد فوري للطلب المتعثر',
        description_ar: 'تكرار بالـ Idempotency-Key',
        task_type: 'orders',
        assigned_to_id: ops.user.id,
        related_order_id: orderId,
      }),
    });
    assert.equal(replayTaskRes.status, 201);
    assert.equal(replayTaskRes.body.task.id, taskId);

    // Same active task with new request (no Idempotency-Key) MUST be blocked with 409 duplicate guard
    const dupTaskRes = await jsonFetch('/api/admin/tasks', {
      method: 'POST',
      headers: { Authorization: `Bearer ${owner.token}` },
      body: JSON.stringify({
        title_ar: 'إسناد فوري للطلب المتعثر',
        description_ar: 'محاولة تكرار بدون مفتاح',
        task_type: 'orders',
        assigned_to_id: ops.user.id,
        related_order_id: orderId,
      }),
    });
    assert.equal(dupTaskRes.status, 409, 'Duplicate active task must be prevented with 409');

    // Another employee (Support) cannot update Ops Manager's task
    const unauthTaskPatch = await jsonFetch(`/api/admin/tasks/${taskId}`, {
      method: 'PATCH',
      headers: { Authorization: `Bearer ${sup.token}` },
      body: JSON.stringify({ status: 'in_progress' }),
    });
    assert.equal(unauthTaskPatch.status, 403);

    // Assignee accepts task -> status becomes in_progress and accepted_at is recorded
    const acceptTaskRes = await jsonFetch(`/api/admin/tasks/${taskId}`, {
      method: 'PATCH',
      headers: { Authorization: `Bearer ${ops.token}` },
      body: JSON.stringify({
        status: 'in_progress',
        staff_notes: 'تم التواصل مع الكابتن وجاري المتابعة',
      }),
    });
    assert.equal(acceptTaskRes.status, 200, JSON.stringify(acceptTaskRes.body));
    assert.equal(acceptTaskRes.body.task.status, 'in_progress');
    assert.ok(acceptTaskRes.body.task.accepted_at, 'Expected accepted_at timestamp');

    // Assignee completes task -> status becomes completed and completed_at is recorded
    const completeTaskRes = await jsonFetch(`/api/admin/tasks/${taskId}`, {
      method: 'PATCH',
      headers: { Authorization: `Bearer ${ops.token}` },
      body: JSON.stringify({
        status: 'completed',
        staff_notes: 'تم تسليم الطلب للعميل بنجاح',
      }),
    });
    assert.equal(completeTaskRes.status, 200, JSON.stringify(completeTaskRes.body));
    assert.equal(completeTaskRes.body.task.status, 'completed');
    assert.ok(completeTaskRes.body.task.completed_at, 'Expected completed_at timestamp');

    // Super Admin inspects full task detail + audit event trail
    const taskDetailRes = await jsonFetch(`/api/admin/tasks/${taskId}`, {
      headers: { Authorization: `Bearer ${owner.token}` },
    });
    assert.equal(taskDetailRes.status, 200);
    assert.ok(Array.isArray(taskDetailRes.body.events) && taskDetailRes.body.events.length >= 3, 'Expected full event trail (created, accepted, completed)');

    // 5d. Overdue task auto-marked delayed during alert sweep + Super Admin reassignment
    const overdueTaskRes = await jsonFetch('/api/admin/tasks', {
      method: 'POST',
      headers: { Authorization: `Bearer ${owner.token}` },
      body: JSON.stringify({
        title_ar: 'مهمة متأخرة للاختبار',
        description_ar: 'تحقق من حالة الشكوى المتأخرة فوراً',
        task_type: 'support',
        priority: 'important',
        assigned_to_id: sup.user.id,
        due_at: new Date(Date.now() - 10 * 60 * 1000).toISOString(),
      }),
    });
    assert.equal(overdueTaskRes.status, 201, JSON.stringify(overdueTaskRes.body));
    const overdueTaskId = overdueTaskRes.body.task.id;

    const overdueSweep = await jsonFetch('/api/admin/alerts/sweep', {
      method: 'POST',
      headers: { Authorization: `Bearer ${owner.token}` },
    });
    assert.equal(overdueSweep.status, 200);
    const overdueRow = db.prepare('SELECT status FROM admin_tasks WHERE id = ?').get(overdueTaskId);
    assert.equal(overdueRow.status, 'delayed', 'Overdue active task must automatically transition to delayed');

    // Super Admin reassigns overdue support task to Deputy Super Admin (also eligible)
    const reassignRes = await jsonFetch(`/api/admin/tasks/${overdueTaskId}`, {
      method: 'PATCH',
      headers: { Authorization: `Bearer ${owner.token}` },
      body: JSON.stringify({
        assigned_to_id: deputySuper.user.id,
        staff_notes: 'إعادة إسناد بسبب التأخير',
      }),
    });
    assert.equal(reassignRes.status, 200, JSON.stringify(reassignRes.body));
    assert.equal(reassignRes.body.task.assigned_to_id, deputySuper.user.id);

    console.log('\n=== [6] Granular 21-Service Delegation RBAC ===');
    const svcCatalogRes = await jsonFetch('/api/admin/rbac/services', {
      headers: { Authorization: `Bearer ${owner.token}` },
    });
    assert.equal(svcCatalogRes.status, 200, JSON.stringify(svcCatalogRes.body));
    assert.equal(svcCatalogRes.body.groups.length, 3, 'Must expose exact 3 service groups');
    assert.equal(svcCatalogRes.body.services.length, 21, 'Must expose all 21 delegatable services');

    // Create a customer_support employee delegated finance_ledger + notifications_campaigns + store_reviews
    // Also attempt injecting invalid service key and '*' to prove server allowlist blocks escalation
    const delegatedCreate = await jsonFetch('/api/admin/users', {
      method: 'POST',
      headers: { Authorization: `Bearer ${owner.token}` },
      body: JSON.stringify({
        full_name: 'موظف مفوّض اختباري',
        email: 'delegated.test@otlobha.eg',
        password: 'Delegated#Password123',
        role_code: 'customer_support',
        delegated_services: ['notifications_campaigns', 'store_reviews', 'finance_ledger', '*', 'unknown_svc'],
      }),
    });
    assert.equal(delegatedCreate.status, 201, JSON.stringify(delegatedCreate.body));
    const delegatedUserId = delegatedCreate.body.user.id;
    assert.deepEqual(
      [...(delegatedCreate.body.user.delegated_services || [])].sort(),
      ['finance_ledger', 'notifications_campaigns', 'store_reviews'].sort(),
      'Must strip invalid/wildcard service keys via server allowlist'
    );

    const delegatedLogin = await jsonFetch('/api/auth/admin/login', {
      method: 'POST',
      body: JSON.stringify({ email: 'delegated.test@otlobha.eg', password: 'Delegated#Password123' }),
    });
    assert.equal(delegatedLogin.status, 200, JSON.stringify(delegatedLogin.body));
    const delegatedToken = delegatedLogin.body.tokens.access_token;
    assert.ok(
      Array.isArray(delegatedLogin.body.user.delegated_services) &&
        delegatedLogin.body.user.delegated_services.includes('finance_ledger'),
      'Login payload must include delegated_services'
    );
    assert.ok(
      !delegatedLogin.body.user.permissions.includes('*') &&
        !delegatedLogin.body.user.permissions.includes('staff.manage'),
      'Delegated services must NEVER grant wildcard or staff.manage'
    );

    // Delegated employee CAN access finance_ledger & send notifications
    assert.equal(
      (await jsonFetch('/api/finance/ledger', { headers: { Authorization: `Bearer ${delegatedToken}` } })).status,
      200,
      'Delegated finance_ledger must allow reading ledger'
    );
    // Delegated employee CANNOT manage staff users
    assert.equal(
      (await jsonFetch('/api/admin/users', { headers: { Authorization: `Bearer ${delegatedToken}` } })).status,
      403,
      'Delegated non-super-admin must still be blocked from /api/admin/users'
    );

    // Update delegated_services via PATCH to remove finance_ledger -> ledger must return 403 immediately
    const revokeFinanceRes = await jsonFetch(`/api/admin/users/${delegatedUserId}`, {
      method: 'PATCH',
      headers: { Authorization: `Bearer ${owner.token}` },
      body: JSON.stringify({
        delegated_services: ['notifications_campaigns', 'store_reviews'],
      }),
    });
    assert.equal(revokeFinanceRes.status, 200, JSON.stringify(revokeFinanceRes.body));
    assert.equal(
      (await jsonFetch('/api/finance/ledger', { headers: { Authorization: `Bearer ${delegatedToken}` } })).status,
      403,
      'Revoking finance_ledger must block ledger access immediately'
    );

    // Verify enriched /api/admin/merchants/overview returns delay & rating metadata for Mockup 3
    const merchantsOvRes = await jsonFetch('/api/admin/merchants/overview', {
      headers: { Authorization: `Bearer ${owner.token}` },
    });
    assert.equal(merchantsOvRes.status, 200);
    assert.ok(merchantsOvRes.body.summary && 'delayed' in merchantsOvRes.body.summary, 'Summary must include delayed count');

    db.close();
    console.log('PASS: Enriched dashboard, admin notifications, RBAC task assignment, duplicate guard, lifecycle, overdue sweep, and 21-service delegation verified.');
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
