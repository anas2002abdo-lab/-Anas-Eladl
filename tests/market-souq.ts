// سوق اطلبها server contract (أنس 2026-12-25): pending-first listings,
// no seller phone outside admin, multi-images, likes, reports,
// buyer/seller chat (+ Ahmed admin warning), market support, display /
// purge settings, expiry + purge sweep, contact-info guard, and the
// optional-PostgreSQL-table registry (CREATE TABLE may be refused).
// Run: OTLOBHA_DB_PATH=/tmp/otlobha-market-souq-test.db bun tests/market-souq.ts
import assert from 'node:assert';
import { spawn } from 'node:child_process';
import { getTableColumns } from 'drizzle-orm';
import { db, hashPassword, initDatabase } from '../src/server/db.ts';
import {
  ensureMarketManagerRolePermissions,
  findMarketContactViolation,
  getMarketSettings,
  initMarketSouqTables,
} from '../src/server/marketSouqSystem.ts';
import {
  OPTIONAL_PG_TABLE_NAMES,
  SYNCED_TABLE_NAMES,
  isOptionalPgTable,
} from '../src/server/cloudSqlPersistence.ts';
import * as schema from '../src/db/schema.ts';

initDatabase();
initMarketSouqTables();

// --- optional PG tables: registered, optional, sqlite/drizzle parity ---
const MARKET_TABLES: Record<string, unknown> = {
  market_listing_extras: schema.marketListingExtras,
  market_settings: schema.marketSettings,
  market_likes: schema.marketLikes,
  market_reports: schema.marketReports,
  market_chats: schema.marketChats,
  market_chat_messages: schema.marketChatMessages,
  market_support_messages: schema.marketSupportMessages,
};
for (const [name, table] of Object.entries(MARKET_TABLES)) {
  assert.ok(SYNCED_TABLE_NAMES.includes(name), `${name} in sync registry`);
  assert.ok(isOptionalPgTable(name), `${name} is optional in PostgreSQL`);
  const sqliteCols = (
    db.prepare(`PRAGMA table_info('${name}')`).all() as Array<{ name: string }>
  ).map((c) => c.name).sort();
  const pgCols = Object.keys(getTableColumns(table as never)).sort();
  assert.deepEqual(sqliteCols, pgCols, `${name} sqlite/drizzle columns match`);
}
assert.equal(OPTIONAL_PG_TABLE_NAMES.length, 9, '7 market tables + 2 download bubble tables are optional');

// --- settings defaults come from code, never a seeded local row ---
db.prepare("DELETE FROM market_settings WHERE id = 'default'").run();
assert.deepEqual(getMarketSettings(), { display_days: 14, purge_after_days: 7 });
assert.equal(
  db.prepare("SELECT id FROM market_settings WHERE id = 'default'").get(),
  undefined,
  'settings not seeded locally'
);

// --- contact guard ---
assert.ok(findMarketContactViolation('كلمني 01012345678'), 'plain mobile blocked');
assert.ok(findMarketContactViolation('رقمي 0100-123-4567'), 'separated mobile blocked');
assert.ok(findMarketContactViolation('٠١٠١٢٣٤٥٦٧٨'), 'Arabic-Indic digits blocked');
assert.ok(findMarketContactViolation('+201012345678'), 'international mobile blocked');
assert.ok(findMarketContactViolation('كلمني واتساب'), 'whatsapp word blocked');
assert.ok(findMarketContactViolation('شوف https://example.com/x'), 'link blocked');
assert.ok(findMarketContactViolation('wa.me/201012345678'), 'wa.me blocked');
assert.equal(findMarketContactViolation('موبايل سامسونج بحالة ممتازة، بطارية 5000'), null);
assert.equal(findMarketContactViolation('سعره 4500 جنيه وقابل للتفاوض البسيط'), null);

// --- operations_manager role repair (Ahmed works from Gomaa's account) ---
const roleRow = db
  .prepare("SELECT permissions_json FROM roles WHERE code = 'operations_manager'")
  .get() as { permissions_json: string };
const stripped = (JSON.parse(roleRow.permissions_json) as string[]).filter(
  (p) => !p.startsWith('market.')
);
db.prepare("UPDATE roles SET permissions_json = ? WHERE code = 'operations_manager'").run(
  JSON.stringify(stripped)
);
assert.equal(ensureMarketManagerRolePermissions().changed, true, 'role repair applied');
const repaired = JSON.parse(
  (
    db.prepare("SELECT permissions_json FROM roles WHERE code = 'operations_manager'").get() as {
      permissions_json: string;
    }
  ).permissions_json
) as string[];
for (const perm of ['market.approve', 'market.delete', 'market.disputes']) {
  assert.ok(repaired.includes(perm), `operations_manager has ${perm}`);
}
assert.equal(ensureMarketManagerRolePermissions().changed, false, 'role repair idempotent');

// Admin user on operations_manager (Gomaa's account shape).
db.prepare(
  `INSERT OR REPLACE INTO admin_users (id, email, password_hash, full_name, role_code, is_active, token_version)
   VALUES ('adm_market_test', 'market-admin@test.local', ?, 'جمعة', 'operations_manager', 1, 0)`
).run(hashPassword('Market-Admin-123'));

const port = 3217;
const suffix = Date.now().toString(36);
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
): Promise<{ status: number; body: any }> {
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
  return { status: res.status, body: parsed };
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

  async function register(name: string, slug: string, phone: string): Promise<{ token: string; id: string }> {
    const r = await req('POST', '/api/auth/customer/register-direct', undefined, {
      full_name: name,
      email: `${slug}-${suffix}@test.local`,
      password: 'Market-Test-123',
      phone,
    });
    assert.equal(r.status, 201, `register ${name}: ${JSON.stringify(r.body).slice(0, 200)}`);
    const token = r.body.tokens?.access_token || r.body.token || r.body.access_token;
    assert.ok(token, 'customer token');
    const me = await req('GET', '/api/market/mine', token);
    assert.equal(me.status, 200, 'mine works with token');
    return { token, id: String(r.body.user?.id || r.body.customer?.id || r.body.id || '') };
  }
  const seller = await register('بائع السوق', 'seller', '01011111111');
  const buyer = await register('مشتري السوق', 'buyer', '01022222222');

  const adminLogin = await req('POST', '/api/auth/admin/login', undefined, {
    email: 'market-admin@test.local',
    password: 'Market-Admin-123',
  });
  assert.equal(adminLogin.status, 200, `admin login: ${JSON.stringify(adminLogin.body).slice(0, 200)}`);
  const adminToken =
    adminLogin.body.tokens?.access_token || adminLogin.body.token || adminLogin.body.access_token;
  assert.ok(adminToken, 'admin token');

  // Settings: admin (operations_manager) sets display 10 / purge 3.
  const settingsPut = await req('PUT', '/api/market/settings', adminToken, {
    display_days: 10,
    purge_after_days: 3,
  });
  assert.equal(settingsPut.status, 200, `settings PUT: ${JSON.stringify(settingsPut.body)}`);
  assert.deepEqual(settingsPut.body, { display_days: 10, purge_after_days: 3 });
  const settingsGet = await req('GET', '/api/market/settings');
  assert.deepEqual(settingsGet.body, { display_days: 10, purge_after_days: 3 });
  const settingsForbidden = await req('PUT', '/api/market/settings', buyer.token, {
    display_days: 1,
  });
  assert.equal(settingsForbidden.status, 403, 'customer cannot change settings');

  // Contact guard + image requirement on create.
  const phoneListing = await req('POST', '/api/market', seller.token, {
    title: 'كنبة للبيع',
    description: 'كلمني على 01012345678',
    price: 3000,
    images: ['https://cdn.test/sofa.jpg'],
  });
  assert.equal(phoneListing.status, 400, 'phone in description rejected');
  const noImage = await req('POST', '/api/market', seller.token, {
    title: 'كنبة للبيع',
    description: 'حالة ممتازة',
    price: 3000,
    images: [],
  });
  assert.equal(noImage.status, 400, 'image required');

  // Create -> pending, invisible publicly, visible in mine + admin overview.
  const created = await req('POST', '/api/market', seller.token, {
    title: `موبايل مستعمل ${suffix}`,
    description: 'بطارية ممتازة ومعاه العلبة',
    category_ar: 'هواتف وإلكترونيات',
    condition: 'good',
    price: 4500,
    zone_name: 'وسط مدينة المنزلة',
    is_negotiable: true,
    images: ['https://cdn.test/phone-1.jpg', 'https://cdn.test/phone-2.jpg'],
  });
  assert.equal(created.status, 201, `create: ${JSON.stringify(created.body)}`);
  assert.equal(created.body.moderation_status, 'pending');
  const listingId = String(created.body.id);

  const publicBefore = await req('GET', '/api/market');
  assert.ok(
    !publicBefore.body.some((l: any) => l.id === listingId),
    'pending listing hidden from public'
  );
  const mine = await req('GET', '/api/market/mine', seller.token);
  const mineListing = mine.body.find((l: any) => l.id === listingId);
  assert.ok(mineListing, 'pending listing in mine');
  assert.equal(mineListing.moderation_status, 'pending');
  assert.ok(!('seller_phone' in mineListing), 'seller_phone hidden from owner too');
  // Speed contract: list/mine carry one thumbnail + image_count; the
  // detail endpoint carries every image.
  assert.deepEqual(mineListing.images, ['https://cdn.test/phone-1.jpg']);
  assert.equal(mineListing.image_url, 'https://cdn.test/phone-1.jpg');
  assert.equal(mineListing.image_count, 2);
  const detailMine = await req('GET', `/api/market/${listingId}`, seller.token);
  assert.equal(detailMine.status, 200, 'owner detail');
  assert.deepEqual(detailMine.body.images, [
    'https://cdn.test/phone-1.jpg',
    'https://cdn.test/phone-2.jpg',
  ]);
  const detailGuestPending = await req('GET', `/api/market/${listingId}`);
  assert.equal(detailGuestPending.status, 404, 'pending detail hidden from guest');

  const overview1 = await req('GET', '/api/market/admin/overview', adminToken);
  assert.equal(overview1.status, 200, 'overview for operations_manager');
  const pendingAdmin = overview1.body.pending.find((l: any) => l.id === listingId);
  assert.ok(pendingAdmin, 'pending in admin overview');
  assert.equal(pendingAdmin.seller_phone, '01011111111', 'admin sees seller_phone');
  assert.ok(Array.isArray(overview1.body.chats), 'overview has chats');
  assert.ok(Array.isArray(overview1.body.support), 'overview has support');

  // Approve -> visible, approved_at/expires_at stamped (10 display days).
  const approved = await req('PATCH', `/api/market/${listingId}/moderate`, adminToken, {
    moderation_status: 'approved',
  });
  assert.equal(approved.status, 200, `approve: ${JSON.stringify(approved.body)}`);
  assert.ok(approved.body.listing.approved_at, 'approved_at set');
  assert.ok(approved.body.listing.expires_at, 'expires_at set');
  const displayMs =
    Date.parse(approved.body.listing.expires_at) - Date.parse(approved.body.listing.approved_at);
  assert.ok(Math.abs(displayMs - 10 * 24 * 3600 * 1000) < 5000, 'expires = approved + display_days');

  const publicAfter = await req('GET', '/api/market', buyer.token);
  const publicListing = publicAfter.body.find((l: any) => l.id === listingId);
  assert.ok(publicListing, 'approved listing public');
  assert.ok(!('seller_phone' in publicListing), 'seller_phone hidden from public');
  assert.equal(publicListing.likes_count, 0);
  assert.equal(publicListing.liked_by_me, false);
  assert.equal(publicListing.is_mine, false);

  // Like toggle.
  const like1 = await req('POST', `/api/market/${listingId}/like`, buyer.token);
  assert.deepEqual(like1.body, { liked: true, likes_count: 1 });
  const like2 = await req('POST', `/api/market/${listingId}/like`, buyer.token);
  assert.deepEqual(like2.body, { liked: false, likes_count: 0 });
  const like3 = await req('POST', `/api/market/${listingId}/like`, buyer.token);
  assert.deepEqual(like3.body, { liked: true, likes_count: 1 });

  // Report + admin resolve.
  const report = await req('POST', `/api/market/${listingId}/report`, buyer.token, {
    reason: 'السعر مختلف عن الوصف',
  });
  assert.equal(report.status, 201, `report: ${JSON.stringify(report.body)}`);
  assert.equal(report.body.reports_count, 1);
  const reportAgain = await req('POST', `/api/market/${listingId}/report`, buyer.token, {
    reason: 'تاني',
  });
  assert.equal(reportAgain.body.reports_count, 1, 'duplicate open report does not inflate');
  const overview2 = await req('GET', '/api/market/admin/overview', adminToken);
  const openReport = overview2.body.reports.find((r: any) => r.listing_id === listingId);
  assert.ok(openReport, 'report in overview');
  assert.equal(openReport.status, 'open');
  const resolved = await req('PATCH', `/api/market/reports/${openReport.id}`, adminToken, {
    status: 'resolved',
  });
  assert.equal(resolved.status, 200, 'report resolved');

  // Buyer/seller chat + contact guard + Ahmed admin warning.
  const chat = await req('POST', `/api/market/${listingId}/chat`, buyer.token);
  assert.ok(chat.body.chat_id, `chat created: ${JSON.stringify(chat.body)}`);
  const chatId = String(chat.body.chat_id);
  const chatAgain = await req('POST', `/api/market/${listingId}/chat`, buyer.token);
  assert.equal(chatAgain.body.chat_id, chatId, 'chat create is idempotent');
  const ownChat = await req('POST', `/api/market/${listingId}/chat`, seller.token);
  assert.equal(ownChat.status, 400, 'seller cannot open chat on own listing');

  const msg = await req('POST', `/api/market/chats/${chatId}/messages`, buyer.token, {
    body: 'لسه متاح؟ آخر سعر كام؟',
  });
  assert.equal(msg.status, 201, `chat message: ${JSON.stringify(msg.body)}`);
  assert.equal(msg.body.sender_role, 'buyer');
  const phoneMsg = await req('POST', `/api/market/chats/${chatId}/messages`, buyer.token, {
    body: 'كلمني 01012345678',
  });
  assert.equal(phoneMsg.status, 400, 'phone in chat rejected');
  const waMsg = await req('POST', `/api/market/chats/${chatId}/messages`, seller.token, {
    body: 'نتكلم واتساب أحسن',
  });
  assert.equal(waMsg.status, 400, 'whatsapp in chat rejected');

  const sellerChats = await req('GET', '/api/market/chats', seller.token);
  const sellerChat = sellerChats.body.find((c: any) => c.chat_id === chatId);
  assert.ok(sellerChat, 'seller sees chat');
  assert.equal(sellerChat.unread, 1, 'seller unread count');
  assert.ok(sellerChat.listing_title.includes('موبايل'), 'chat listing_title');

  const overview3 = await req('GET', '/api/market/admin/overview', adminToken);
  const adminChat = overview3.body.chats.find((c: any) => c.id === chatId);
  assert.ok(adminChat, 'chat in admin overview');
  assert.equal(adminChat.listing_id, listingId);
  assert.ok(adminChat.buyer_id && adminChat.seller_id, 'chat parties in overview');
  assert.ok(
    adminChat.messages.some((m: any) => m.body.includes('لسه متاح')),
    'chat messages in overview'
  );

  const warning = await req('POST', `/api/market/chats/${chatId}/messages`, adminToken, {
    body: 'تنبيه من إدارة السوق: التواصل والاتفاق بيكونوا جوه اطلبها بس، ممنوع تبادل الأرقام.',
  });
  assert.equal(warning.status, 201, `admin warning: ${JSON.stringify(warning.body)}`);
  assert.equal(warning.body.sender_role, 'admin');
  assert.equal(warning.body.sender_name, 'أحمد');

  const buyerMessages = await req('GET', `/api/market/chats/${chatId}/messages`, buyer.token);
  assert.ok(
    buyerMessages.body.messages.some(
      (m: any) => m.sender_role === 'admin' && m.sender_name === 'أحمد'
    ),
    'buyer sees Ahmed warning'
  );

  // Market support (Ahmed).
  const supportPost = await req('POST', '/api/market/support', buyer.token, {
    body: 'إعلاني اترفض ليه؟',
  });
  assert.equal(supportPost.status, 201, `support post: ${JSON.stringify(supportPost.body)}`);
  const overview4 = await req('GET', '/api/market/admin/overview', adminToken);
  const supportSummary = overview4.body.support.find((s: any) => s.unread >= 1);
  assert.ok(supportSummary, 'support summary in overview');
  assert.ok(supportSummary.id, 'support summary id present');
  assert.equal(supportSummary.customer_id, supportSummary.id, 'support id == customer_id');
  const supportReply = await req(
    'POST',
    `/api/market/admin/support/${supportSummary.customer_id}/messages`,
    adminToken,
    { body: 'أهلًا بيك، هراجع الإعلان وارجعلك.' }
  );
  assert.equal(supportReply.status, 201, `support reply: ${JSON.stringify(supportReply.body)}`);
  assert.equal(supportReply.body.sender_role, 'ahmed');
  assert.equal(supportReply.body.sender_name, 'أحمد');
  const supportMine = await req('GET', '/api/market/support', buyer.token);
  assert.ok(
    supportMine.body.messages.some((m: any) => m.sender_role === 'ahmed'),
    'customer sees Ahmed support reply'
  );

  // Owner edit -> back to pending, hidden again; re-approve.
  const edited = await req('PUT', `/api/market/${listingId}`, seller.token, {
    price: 4200,
  });
  assert.equal(edited.status, 200, `edit: ${JSON.stringify(edited.body)}`);
  assert.equal(edited.body.listing.moderation_status, 'pending', 'owner edit back to pending');
  const publicAfterEdit = await req('GET', '/api/market');
  assert.ok(
    !publicAfterEdit.body.some((l: any) => l.id === listingId),
    'edited listing hidden until re-approved'
  );
  await req('PATCH', `/api/market/${listingId}/moderate`, adminToken, {
    moderation_status: 'approved',
  });

  // Reject flow with reason visible to owner.
  const created2 = await req('POST', '/api/market', seller.token, {
    title: `ثلاجة ${suffix}`,
    description: 'شغالة تمام',
    price: 8000,
    images: ['https://cdn.test/fridge.jpg'],
  });
  const listing2Id = String(created2.body.id);
  await req('PATCH', `/api/market/${listing2Id}/moderate`, adminToken, {
    moderation_status: 'rejected',
    reason: 'الصور مش واضحة',
  });
  const mine2 = await req('GET', '/api/market/mine', seller.token);
  const rejectedListing = mine2.body.find((l: any) => l.id === listing2Id);
  assert.equal(rejectedListing.moderation_status, 'rejected');
  assert.equal(rejectedListing.rejection_reason, 'الصور مش واضحة');

  // Sold -> leaves the market immediately.
  const sold = await req('POST', `/api/market/${listingId}/sold`, seller.token);
  assert.equal(sold.status, 200, `sold: ${JSON.stringify(sold.body)}`);
  assert.equal(sold.body.moderation_status, 'sold');
  assert.ok(sold.body.listing.sold_at, 'sold_at set');
  const publicAfterSold = await req('GET', '/api/market');
  assert.ok(!publicAfterSold.body.some((l: any) => l.id === listingId), 'sold listing hidden');

  // Expiry: approve a third listing, push expires_at into the past, read.
  const created3 = await req('POST', '/api/market', seller.token, {
    title: `غسالة ${suffix}`,
    description: 'نص أوتوماتيك',
    price: 6000,
    images: ['https://cdn.test/washer.jpg'],
  });
  const listing3Id = String(created3.body.id);
  await req('PATCH', `/api/market/${listing3Id}/moderate`, adminToken, {
    moderation_status: 'approved',
  });
  db.prepare('UPDATE market_listing_extras SET expires_at = ? WHERE listing_id = ?').run(
    new Date(Date.now() - 3600 * 1000).toISOString(),
    listing3Id
  );
  const publicAfterExpiry = await req('GET', '/api/market');
  assert.ok(
    !publicAfterExpiry.body.some((l: any) => l.id === listing3Id),
    'expired listing hidden on read'
  );
  const mine3 = await req('GET', '/api/market/mine', seller.token);
  assert.equal(
    mine3.body.find((l: any) => l.id === listing3Id)?.moderation_status,
    'expired',
    'sweep transitioned approved -> expired'
  );

  // Purge after purge_after_days (3): sold listing sold 4 days ago and
  // expired listing expired 4 days ago are hard-deleted with attachments.
  db.prepare('UPDATE market_listing_extras SET sold_at = ? WHERE listing_id = ?').run(
    new Date(Date.now() - 4 * 24 * 3600 * 1000).toISOString(),
    listingId
  );
  db.prepare('UPDATE market_listing_extras SET expires_at = ? WHERE listing_id = ?').run(
    new Date(Date.now() - 4 * 24 * 3600 * 1000).toISOString(),
    listing3Id
  );
  await req('GET', '/api/market');
  for (const purgedId of [listingId, listing3Id]) {
    assert.equal(
      db.prepare('SELECT id FROM market_listings WHERE id = ?').get(purgedId),
      undefined,
      `listing ${purgedId} purged`
    );
    assert.equal(
      db.prepare('SELECT listing_id FROM market_listing_extras WHERE listing_id = ?').get(purgedId),
      undefined,
      'extras purged'
    );
  }
  assert.equal(
    (db.prepare('SELECT COUNT(*) AS c FROM market_likes WHERE listing_id = ?').get(listingId) as any).c,
    0,
    'likes purged'
  );
  assert.equal(
    (db.prepare('SELECT COUNT(*) AS c FROM market_chats WHERE listing_id = ?').get(listingId) as any).c,
    0,
    'chats purged'
  );
  assert.equal(
    (db.prepare('SELECT COUNT(*) AS c FROM market_reports WHERE listing_id = ?').get(listingId) as any).c,
    0,
    'reports purged'
  );

  // Notifications landed (admin pending alert + seller approval).
  let notifOk = false;
  for (let i = 0; i < 20 && !notifOk; i++) {
    const rows = db
      .prepare("SELECT target_app, title_ar FROM notifications WHERE deep_link = 'market'")
      .all() as Array<{ target_app: string; title_ar: string }>;
    notifOk =
      rows.some((r) => r.target_app === 'admin') && rows.some((r) => r.target_app === 'customer');
    if (!notifOk) await new Promise((r) => setTimeout(r, 250));
  }
  assert.ok(notifOk, 'market notifications created for admin and customer');

  console.log('market-souq: ALL PASS');
} finally {
  server.kill('SIGTERM');
}
