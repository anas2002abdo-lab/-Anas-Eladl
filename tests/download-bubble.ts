// فقاعة تنزيل التطبيق (أنس 2026-12-27): defaults from code, optional
// PostgreSQL registry parity, guest read, admin update reaching the
// public read, link validation, and file upload + download.
// Run: OTLOBHA_DB_PATH=/tmp/otlobha-download-bubble-test.db bun tests/download-bubble.ts
import assert from 'node:assert';
import { spawn } from 'node:child_process';
import { getTableColumns } from 'drizzle-orm';
import { db, hashPassword, initDatabase } from '../src/server/db.ts';
import {
  DOWNLOAD_BUBBLE_DEFAULTS,
  getDownloadBubbleSettings,
  initDownloadBubbleTables,
} from '../src/server/downloadBubbleSystem.ts';
import {
  OPTIONAL_PG_TABLE_NAMES,
  SYNCED_TABLE_NAMES,
  isOptionalPgTable,
} from '../src/server/cloudSqlPersistence.ts';
import * as schema from '../src/db/schema.ts';

initDatabase();
initDownloadBubbleTables();

// --- optional PG tables: registered, optional, sqlite/drizzle parity ---
const BUBBLE_TABLES: Record<string, unknown> = {
  download_bubble_settings: schema.downloadBubbleSettings,
  download_bubble_file: schema.downloadBubbleFile,
};
for (const [name, table] of Object.entries(BUBBLE_TABLES)) {
  assert.ok(SYNCED_TABLE_NAMES.includes(name), `${name} in sync registry`);
  assert.ok(isOptionalPgTable(name), `${name} is optional in PostgreSQL`);
  const sqliteCols = (
    db.prepare(`PRAGMA table_info('${name}')`).all() as Array<{ name: string }>
  ).map((c) => c.name).sort();
  const pgCols = Object.keys(getTableColumns(table as never)).sort();
  assert.deepEqual(sqliteCols, pgCols, `${name} sqlite/drizzle columns match`);
}
assert.equal(
  OPTIONAL_PG_TABLE_NAMES.length,
  9,
  '7 market tables + 2 download bubble tables are optional'
);

// --- defaults come from code, never a seeded local row ---
db.prepare("DELETE FROM download_bubble_settings WHERE id = 'default'").run();
db.prepare("DELETE FROM download_bubble_file WHERE id = 'default'").run();
assert.deepEqual(getDownloadBubbleSettings(), DOWNLOAD_BUBBLE_DEFAULTS);
assert.equal(DOWNLOAD_BUBBLE_DEFAULTS.message_ar, 'نزّل تطبيق اطلبها');
assert.equal(DOWNLOAD_BUBBLE_DEFAULTS.action_type, 'install');

// Admin user on operations_manager (Gomaa's account shape).
db.prepare(
  `INSERT OR REPLACE INTO admin_users (id, email, password_hash, full_name, role_code, is_active, token_version)
   VALUES ('adm_bubble_test', 'bubble-admin@test.local', ?, 'جمعة', 'operations_manager', 1, 0)`
).run(hashPassword('Bubble-Admin-123'));

const port = 3223;
const serverEnv: Record<string, string | undefined> = { ...process.env, PORT: String(port) };
delete serverEnv.DATABASE_URL;
delete serverEnv.SQL_HOST;
delete serverEnv.SQL_USER;
delete serverEnv.SQL_PASSWORD;
delete serverEnv.SQL_DB_NAME;
const server = spawn('bun', ['server.ts'], {
  cwd: new URL('..', import.meta.url).pathname,
  env: serverEnv,
  stdio: 'ignore',
});

async function req(
  method: string,
  path: string,
  token?: string,
  body?: Record<string, unknown>
): Promise<{ status: number; body: any; headers: Headers }> {
  const res = await fetch(`http://127.0.0.1:${port}${path}`, {
    method,
    headers: {
      'content-type': 'application/json',
      ...(token ? { authorization: `Bearer ${token}` } : {}),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  let parsed: any = null;
  try {
    parsed = JSON.parse(text);
  } catch {
    parsed = text;
  }
  return { status: res.status, body: parsed, headers: res.headers };
}

try {
  let up = false;
  for (let i = 0; i < 80 && !up; i++) {
    try {
      const r = await fetch(`http://127.0.0.1:${port}/api/health`);
      up = r.status < 500;
    } catch {
      await new Promise((r) => setTimeout(r, 500));
    }
  }
  assert.ok(up, 'server up');

  // Guest read returns defaults.
  const guest = await req('GET', '/api/download-bubble');
  assert.equal(guest.status, 200, 'guest read');
  assert.equal(guest.body.message_ar, 'نزّل تطبيق اطلبها');
  assert.equal(guest.body.action_type, 'install');
  assert.equal(guest.body.is_enabled, true);

  // Guest cannot write.
  const guestWrite = await req('PUT', '/api/download-bubble', undefined, { message_ar: 'x' });
  assert.ok(guestWrite.status === 401 || guestWrite.status === 403, 'guest write blocked');

  const adminLogin = await req('POST', '/api/auth/admin/login', undefined, {
    email: 'bubble-admin@test.local',
    password: 'Bubble-Admin-123',
  });
  assert.equal(adminLogin.status, 200, `admin login: ${JSON.stringify(adminLogin.body).slice(0, 200)}`);
  const adminToken =
    adminLogin.body.tokens?.access_token || adminLogin.body.token || adminLogin.body.access_token;
  assert.ok(adminToken, 'admin token');

  // Invalid link rejected.
  const badLink = await req('PUT', '/api/download-bubble', adminToken, {
    action_type: 'link',
    action_url: 'javascript:alert(1)',
  });
  assert.equal(badLink.status, 400, 'unsafe link rejected');

  // Admin change reaches the public read.
  const updated = await req('PUT', '/api/download-bubble', adminToken, {
    is_enabled: true,
    message_ar: 'حمّل اطلبها دلوقتي',
    action_type: 'link',
    action_url: 'https://example.com/otlobha.apk',
    show_delay_seconds: 3,
    message_seconds: 8,
    reshow_after_days: 14,
    side: 'right',
  });
  assert.equal(updated.status, 200, `admin update: ${JSON.stringify(updated.body).slice(0, 200)}`);
  const after = await req('GET', '/api/download-bubble');
  assert.equal(after.body.message_ar, 'حمّل اطلبها دلوقتي');
  assert.equal(after.body.action_type, 'link');
  assert.equal(after.body.action_url, 'https://example.com/otlobha.apk');
  assert.equal(after.body.show_delay_seconds, 3);
  assert.equal(after.body.reshow_after_days, 14);
  assert.equal(after.body.side, 'right');

  // File action: upload small file, download it back as guest.
  const fileText = 'otlobha bubble test file';
  const dataUrl = `data:text/plain;base64,${Buffer.from(fileText).toString('base64')}`;
  const fileUpdate = await req('PUT', '/api/download-bubble', adminToken, {
    action_type: 'file',
    file_name: 'otlobha-test.txt',
    file_data_url: dataUrl,
  });
  assert.equal(fileUpdate.status, 200, `file update: ${JSON.stringify(fileUpdate.body).slice(0, 200)}`);
  assert.equal(fileUpdate.body.settings.has_file, true);
  const download = await req('GET', '/api/download-bubble/file');
  assert.equal(download.status, 200, 'file download');
  assert.equal(download.body, fileText);
  assert.match(download.headers.get('content-disposition') || '', /attachment/);

  // Restore defaults shape for any later run against this db.
  const restored = await req('PUT', '/api/download-bubble', adminToken, {
    ...DOWNLOAD_BUBBLE_DEFAULTS,
    remove_file: true,
  });
  assert.equal(restored.status, 200, 'restore defaults');
  assert.equal(restored.body.settings.has_file, false);

  console.log('download-bubble: all checks passed');
} finally {
  server.kill('SIGTERM');
}
