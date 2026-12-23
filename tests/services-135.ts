// Services 135: catalog seed, contract-gated registration, nearest providers,
// services shown even with no provider (admin controls visibility), voice + location question,
// 10-minute offer / refusal reassignment + admin alert, chat (coordinates,
// invoice, emergency), warranty set by provider, contract edit binding only
// new registrants.
// Run: OTLOBHA_DB_PATH=/tmp/otlobha-services135-test.db bun tests/services-135.ts
import { db, initDatabase, isPhoneBanned } from '../src/server/db.ts';
import { loadLiveActor } from '../src/server/auth.ts';
import { ensureCommissionSchema } from '../src/server/commissionSystem.ts';
import { getProviderContract, initHomeServicesTables, registerHomeServicesRoutes } from '../src/server/homeServicesSystem.ts';

function assert(cond: boolean, msg: string) { if (!cond) throw new Error(msg); }

initDatabase();
ensureCommissionSchema();
initHomeServicesTables();

const total = (db.prepare('SELECT COUNT(*) c FROM home_services_catalog').get() as any).c;
assert(total === 135, `catalog has 135 services incl cargo workers (got ${total})`);
assert(!!db.prepare("SELECT id FROM home_services_catalog WHERE id='hsvc_cargo_loading_unloading' AND name_ar='عمال تحميل وتنزيل'").get(), 'cargo workers service seeded');
// Regression (2026-12-23): Cloud SQL hydration replaces local tables with
// the older cloud copy AFTER the boot seed, wiping newly added catalog
// rows («عمال تحميل وتنزيل» never appeared live). The post-hydration
// re-seed in server.ts must restore them and report the change so it syncs.
db.prepare("DELETE FROM home_services_catalog WHERE id='hsvc_cargo_loading_unloading'").run();
db.prepare("DELETE FROM home_service_categories WHERE id='hsec_cargo_workers'").run();
const reseed = initHomeServicesTables();
assert(reseed.changed && reseed.seededSections === 1 && reseed.seededServices === 1,
  `post-hydration re-seed restores cargo workers (${JSON.stringify(reseed)})`);
assert(!!db.prepare("SELECT id FROM home_services_catalog WHERE id='hsvc_cargo_loading_unloading' AND is_active=1").get(),
  'cargo workers visible after re-seed');
assert(initHomeServicesTables().changed === false, 're-seed is idempotent');
const cars = db.prepare("SELECT name_ar, is_active FROM home_service_categories WHERE slug='cars_motorcycles'").get() as any;
assert(Number(cars.is_active) === 1, 'cars section visible as أنس edited it');
assert(cars.name_ar === 'صيانة السيارات', 'cars section named صيانة السيارات per أنس');
const carServices = db.prepare("SELECT COUNT(*) c, SUM(is_active) active FROM home_services_catalog WHERE section_id='hsec_cars_motorcycles'").get() as any;
assert(Number(carServices.c) === 31 && Number(carServices.active) === 31, '31 car services remain, all active');
const taxi = db.prepare("SELECT id FROM home_services_catalog WHERE id='hsvc_175'").get() as any;
assert(!taxi, 'taxi service removed');
// Every service has its own drawing key, not one generic section icon.
const iconKeys = db.prepare('SELECT COUNT(DISTINCT icon_key) c FROM home_services_catalog').get() as any;
assert(Number(iconKeys.c) >= 100, `distinct service icons (got ${iconKeys.c})`);

// Capture routes without a real HTTP server; auth is injected per call.
const routes = new Map<string, Function>();
const app: any = {};
for (const method of ['get', 'post', 'put', 'patch']) {
  app[method] = (path: string, ...handlers: Function[]) => routes.set(`${method.toUpperCase()} ${path}`, handlers[handlers.length - 1]);
}
const pushes: any[] = [];
registerHomeServicesRoutes(app, { enqueueSystemPushNotification: (p: any) => pushes.push(p) });

async function call(method: string, path: string, opts: any = {}) {
  const handler = routes.get(`${method} ${path}`);
  assert(!!handler, `route ${method} ${path} exists`);
  const req: any = { params: opts.params || {}, query: opts.query || {}, body: opts.body || {}, auth: opts.auth, headers: {} };
  let status = 200; let payload: any = null;
  const res: any = {
    status(c: number) { status = c; return this; },
    json(p: any) { payload = p; return this; },
    setHeader() {}, send() { return this; },
  };
  await handler!(req, res);
  return { status, payload };
}

const contract = getProviderContract();
assert(contract.version === 1 && contract.text.includes('إمضاءً إلكترونيًا'), 'contract v1 with e-signature clause');

const svc = db.prepare("SELECT id FROM home_services_catalog WHERE name_ar='سباك منزلي'").get() as any;
assert(!!svc, 'plumber service seeded');

// Registration without contract approval is refused.
let r = await call('POST', '/api/service-providers/register', { body: {
  full_name: 'فني أول', phone: '01000000101', password: 'secret1', service_ids: [svc.id],
}});
assert(r.status === 400, 'no registration without contract approval');

// Fixed provider, warranty set by his own hand, two jobs chosen.
r = await call('POST', '/api/service-providers/register', { body: {
  full_name: 'فني أول', phone: '01000000101', password: 'secret1',
  service_ids: [svc.id], provider_mode: 'fixed', lat: 31.18, lng: 31.93, warranty_days: 90,
  contract_accepted: true, contract_version: contract.version,
}});
assert(r.status === 201, `fixed provider registers (${JSON.stringify(r.payload)})`);
const p1 = r.payload.provider.id;
assert(r.payload.provider.provider_mode === 'fixed' && r.payload.provider.warranty_days === 90, 'mode + warranty saved');
assert(r.payload.provider.service_ids.includes(svc.id), 'chosen jobs saved');

// Second provider, mobile and nearer to the customer.
r = await call('POST', '/api/service-providers/register', { body: {
  full_name: 'فني تاني', phone: '01000000102', password: 'secret1',
  service_ids: [svc.id], provider_mode: 'mobile', lat: 31.181, lng: 31.931, warranty_days: 30,
  contract_accepted: true, contract_version: contract.version,
}});
assert(r.status === 201, 'mobile provider registers');
const p2 = r.payload.provider.id;
db.prepare("UPDATE service_providers SET approval_status='approved' WHERE id IN (?,?)").run(p1, p2);

// No location capture at registration (أنس): fixed provider registers with no coordinates.
r = await call('POST', '/api/service-providers/register', { body: {
  full_name: 'فني ثابت بلا موقع', phone: '01000000103', password: 'secret1',
  service_ids: [svc.id], provider_mode: 'fixed', warranty_days: 0,
  contract_accepted: true, contract_version: contract.version,
}});
assert(r.status === 201, `fixed provider registers without location (${JSON.stringify(r.payload)})`);

// Catalog: every admin-active service shows, even with no provider (أنس 2026-12-22);
// أنس controls visibility himself from admin via is_active.
r = await call('GET', '/api/home-services/catalog', { query: { lat: '31.181', lng: '31.931' } });
const visible = r.payload.sections.flatMap((s: any) => s.services);
assert(visible.length === 135, `all active services show even without providers (got ${visible.length})`);
assert(visible.some((x: any) => x.providers_count === 0), 'service without provider still visible');
assert(visible.find((x: any) => x.id === svc.id).providers_count === 2, 'provider count in catalog');
// Provider-registration catalog: flat services list (merchant app reads it;
// missing it showed «قائمة الخدمات مش متاحة» in تسجيل صنايعي).
r = await call('GET', '/api/home-services/catalog/all');
assert(r.payload.sections.length === 12, `registration sections listed (got ${r.payload.sections.length})`);
assert(Array.isArray(r.payload.services) && r.payload.services.length === 135,
  `registration flat services listed (got ${r.payload.services?.length})`);
assert(r.payload.services.every((x: any) => x.id && x.section_id && x.name_ar),
  'registration services carry id/section/name for the picker');
// Admin catalog lists (the web admin calls these; missing GETs showed 0/0).
r = await call('GET', '/api/admin/home-services/catalog/sections', { auth: { id: 'admin1', role: 'super_admin', fullName: 'أنس' } });
assert(r.payload.sections.length === 12, `admin sections listed (got ${r.payload.sections.length})`);
r = await call('GET', '/api/admin/home-services/catalog/services', { auth: { id: 'admin1', role: 'super_admin', fullName: 'أنس' } });
assert(r.payload.services.length === 135, `admin services listed (got ${r.payload.services.length})`);
// Admin hiding a service still removes it from the customer catalog.
const noProv = visible.find((x: any) => x.providers_count === 0);
db.prepare('UPDATE home_services_catalog SET is_active = 0 WHERE id = ?').run(noProv.id);
r = await call('GET', '/api/home-services/catalog', { query: { lat: '31.181', lng: '31.931' } });
const afterHide = r.payload.sections.flatMap((s: any) => s.services);
assert(afterHide.length === 134 && !afterHide.some((x: any) => x.id === noProv.id), 'admin-hidden service disappears');
db.prepare('UPDATE home_services_catalog SET is_active = 1 WHERE id = ?').run(noProv.id);

// Providers sorted nearest first, mode + warranty visible.
r = await call('GET', '/api/home-services/providers', { query: { service_id: svc.id, lat: '31.181', lng: '31.931' } });
assert(r.payload.providers[0].id === p2, 'nearest provider first');
assert(r.payload.providers[1].provider_mode === 'fixed', 'fixed/mobile shown to customer');

// Customer request: current location + voice record + photos.
db.prepare(`INSERT OR IGNORE INTO customers (id, full_name, phone) VALUES ('cust_s135','عميل','01000000199')`).run();
const voice = 'data:audio/m4a;base64,' + Buffer.from('fake-voice').toString('base64');
r = await call('POST', '/api/home-services/requests', {
  auth: { id: 'cust_s135', role: 'customer', fullName: 'عميل' },
  body: { service_id: svc.id, provider_id: p1, description: 'الحنفية بتسرب', voice_data_url: voice,
    location_type: 'current', lat: 31.181, lng: 31.931 },
});
assert(r.status === 201, `request created (${JSON.stringify(r.payload)})`);
const reqId = r.payload.request.id;
assert(r.payload.request.voice_url.includes('/api/public/service-media/'), 'voice record stored');
assert(r.payload.request.offer_expires_at, '10-minute offer deadline set');
assert(r.payload.request.warranty_days === 90, 'warranty snapshot on request');
assert(pushes.some((p) => p.urgentOrder && p.recipientId === p1), 'urgent floating alert to provider');

// Chat: fixed provider sends coordinates button, invoice; customer emergency.
r = await call('POST', '/api/home-services/requests/:id/messages', {
  params: { id: reqId }, auth: { id: p1, role: 'service_provider', fullName: 'فني أول' },
  body: { type: 'location' },
});
assert(r.status === 201, 'fixed provider sends coordinates');
r = await call('POST', '/api/home-services/requests/:id/messages', {
  params: { id: reqId }, auth: { id: p2, role: 'service_provider', fullName: 'فني تاني' },
  body: { type: 'location' },
});
assert(r.status === 403 || r.status === 400, 'mobile/other provider cannot send coordinates button');
const pushesBeforeEmergency = pushes.length;
r = await call('POST', '/api/home-services/requests/:id/messages', {
  params: { id: reqId }, auth: { id: 'cust_s135', role: 'customer', fullName: 'عميل' },
  body: { type: 'emergency' },
});
const emergencyPushes = pushes.slice(pushesBeforeEmergency);
assert(r.status === 201 && emergencyPushes.some((p) => String(p.titleAr).includes('طوارئ') && p.targetApp === 'admin'),
  'emergency reaches admin');
assert(emergencyPushes.length === 1 && emergencyPushes.every((p) => p.targetApp === 'admin'),
  `emergency goes to admin only, not merchant/captain/all (got ${JSON.stringify(emergencyPushes.map((p) => p.targetApp))})`);
// Voice records are customer-only (أنس 2026-12-22): customer sends,
// provider (and admin) are refused and nothing is stored for them.
r = await call('POST', '/api/home-services/requests/:id/messages', {
  params: { id: reqId }, auth: { id: 'cust_s135', role: 'customer', fullName: 'عميل' },
  body: { type: 'voice', media_data_url: voice },
});
assert(r.status === 201, `customer sends voice record (${JSON.stringify(r.payload)})`);
r = await call('POST', '/api/home-services/requests/:id/messages', {
  params: { id: reqId }, auth: { id: p1, role: 'service_provider', fullName: 'فني أول' },
  body: { type: 'voice', media_data_url: voice },
});
assert(r.status === 403, `provider cannot send voice record (${JSON.stringify(r.payload)})`);
r = await call('POST', '/api/home-services/requests/:id/messages', {
  params: { id: reqId }, auth: { id: 'gomaa', role: 'operations_manager', fullName: 'جمعة' },
  body: { type: 'voice', media_data_url: voice },
});
assert(r.status === 403, 'voice record is customer-only, not admin either');
r = await call('GET', '/api/home-services/requests/:id/messages', {
  params: { id: reqId }, auth: { id: 'cust_s135', role: 'customer', fullName: 'عميل' },
});
const types = r.payload.messages.map((m: any) => m.type);
assert(types.includes('voice') && types.includes('location') && types.includes('emergency'), 'chat carries voice/location/emergency');
const voiceMsgs = r.payload.messages.filter((m: any) => m.type === 'voice');
assert(voiceMsgs.length === 2 && voiceMsgs.every((m: any) => m.sender_role === 'customer'),
  `only customer voice records stored (got ${JSON.stringify(voiceMsgs.map((m: any) => m.sender_role))})`);
const loc = r.payload.messages.find((m: any) => m.type === 'location');
assert(String(loc.metadata.google_maps_url).includes('google.com/maps'), 'coordinates open Google Maps');

// Refusal: admin notified, request moves to the other provider.
pushes.length = 0;
r = await call('POST', '/api/home-services/requests/:id/reject', {
  params: { id: reqId }, auth: { id: p1, role: 'service_provider', fullName: 'فني أول' },
});
assert(r.status === 200 && r.payload.reassigned === true, 'refusal reassigns to next provider');
assert(r.payload.request.provider_id === p2, 'request now with second provider');
assert(pushes.some((p) => String(p.titleAr).includes('رفض') && p.targetApp === 'admin'), 'admin notified of refusal');
assert(!pushes.some((p) => String(p.titleAr).includes('رفض') && p.targetApp !== 'admin'),
  'refusal alert goes to admin only, not merchant/captain/all');

// 10 minutes pass with no acceptance: expiry sweep moves it on (none left).
db.prepare("UPDATE home_service_requests SET offer_expires_at = datetime('now','-1 minute') WHERE id = ?").run(reqId);
r = await call('GET', '/api/home-services/requests', { auth: { id: 'cust_s135', role: 'customer', fullName: 'عميل' } });
const after = r.payload.requests.find((x: any) => x.id === reqId);
assert(after.status === 'pending' && !after.provider_id, 'expired offer leaves provider after 10 minutes');
assert(after.rejected_provider_ids.includes(p1) && after.rejected_provider_ids.includes(p2),
  'rejected/expired providers listed so شادي never re-offers to them');

// Admin assignment (شادي via executor): same 10-minute offer + urgent
// floating window + warranty snapshot as a customer-chosen provider.
pushes.length = 0;
r = await call('PATCH', '/api/admin/home-services/requests/:id/assign', {
  params: { id: reqId }, auth: { id: 'gomaa', role: 'operations_manager', fullName: 'جمعة' },
  body: { provider_id: p2 },
});
assert(r.status === 200 && r.payload.request.provider_id === p2, 'admin assigns provider');
assert(r.payload.request.status === 'assigned' && r.payload.request.offer_expires_at,
  'admin assignment opens the 10-minute offer');
assert(new Date(r.payload.request.offer_expires_at).getTime() > Date.now(), 'offer deadline in the future');
assert(r.payload.request.warranty_days === 30, 'warranty snapshot from assigned provider');
assert(pushes.some((p) => p.urgentOrder && p.recipientId === p2), 'urgent floating alert on admin assignment');
// Clearing the provider returns the request to pending with no offer.
r = await call('PATCH', '/api/admin/home-services/requests/:id/assign', {
  params: { id: reqId }, auth: { id: 'gomaa', role: 'operations_manager', fullName: 'جمعة' },
  body: { provider_id: '' },
});
assert(r.payload.request.status === 'pending' && !r.payload.request.provider_id
  && !r.payload.request.offer_expires_at, 'clearing provider clears the offer');

// Contract edit: new version for new registrants, old snapshot untouched.
r = await call('PUT', '/api/admin/home-services/contract', {
  auth: { id: 'admin1', role: 'super_admin', fullName: 'أنس' },
  body: { text: 'عقد محدث لمقدمي الخدمة الجدد فقط، وبنوده ملزمة من تاريخ التسجيل وبموافقة إلكترونية تعد إمضاءً.' },
});
assert(r.status === 200 && r.payload.version === 2, 'contract edited to v2');
const snap = db.prepare('SELECT contract_version, contract_snapshot FROM service_providers WHERE id = ?').get(p1) as any;
assert(Number(snap.contract_version) === 1 && String(snap.contract_snapshot).includes('عقد انضمام'), 'existing provider contract untouched');

// Warranty can be cancelled for a profession by admin.
r = await call('PATCH', '/api/admin/home-services/catalog/services/:id', {
  params: { id: svc.id }, auth: { id: 'admin1', role: 'super_admin', fullName: 'أنس' },
  body: { warranty_allowed: false },
});
assert(r.status === 200, 'admin cancels warranty for a profession');


// Chat moderation (أنس 2026-12-22): firm enforcement without waiting —
// warn, suspend provider, third customer violation deletes + phone-bans.
db.prepare(`INSERT OR IGNORE INTO customers (id, full_name, phone) VALUES ('cust_mod','عميل مخالف','01000000222')`).run();
r = await call('POST', '/api/home-services/requests', {
  auth: { id: 'cust_mod', role: 'customer', fullName: 'عميل مخالف' },
  body: { service_id: svc.id, provider_id: p2, description: 'عطل كهربا', location_type: 'custom', address: 'المنزلة' },
});
assert(r.status === 201, `moderation request created (${JSON.stringify(r.payload)})`);
const modReq = r.payload.request.id;
const adminAuth = { id: 'gomaa', role: 'operations_manager', fullName: 'جمعة' };
function insertMsg(id: string, role: string, senderId: string, body: string, createdAt?: string) {
  if (createdAt) {
    db.prepare(`INSERT INTO home_service_messages (id, request_id, sender_role, sender_id, sender_name, type, body, created_at)
      VALUES (?, ?, ?, ?, ?, 'text', ?, ?)`).run(id, modReq, role, senderId, role, body, createdAt);
  } else {
    db.prepare(`INSERT INTO home_service_messages (id, request_id, sender_role, sender_id, sender_name, type, body)
      VALUES (?, ?, ?, ?, ?, 'text', ?)`).run(id, modReq, role, senderId, role, body);
  }
}
pushes.length = 0;
insertMsg('mod_m1', 'customer', 'cust_mod', 'ابعت رقمك وكلمني واتساب');
r = await call('POST', '/api/admin/home-services/requests/:id/chat-moderation/enforce', {
  params: { id: modReq }, auth: adminAuth,
  body: { offender_role: 'customer', message_id: 'mod_m1', category: 'خروج برا المنصة أو تواصل خارجي', evidence: 'طلب رقم' },
});
assert(r.status === 200 && r.payload.warning_number === 1 && r.payload.action === 'warning'
  && r.payload.request_status === 'cancelled', `first violation warns + cancels (${JSON.stringify(r.payload)})`);
assert(pushes.some((x) => x.targetApp === 'customer' && x.recipientId === 'cust_mod'
  && String(x.titleAr).includes('تحذير رسمي 1')), 'customer gets firm warning notice');
// Replay never recounts.
r = await call('POST', '/api/admin/home-services/requests/:id/chat-moderation/enforce', {
  params: { id: modReq }, auth: adminAuth,
  body: { offender_role: 'customer', message_id: 'mod_m1', category: 'خروج برا المنصة أو تواصل خارجي' },
});
assert(r.payload.already_enforced === true && r.payload.warning_number === 1, 'replay does not recount');
// Wrong offender for the message is refused.
r = await call('POST', '/api/admin/home-services/requests/:id/chat-moderation/enforce', {
  params: { id: modReq }, auth: adminAuth,
  body: { offender_role: 'service_provider', message_id: 'mod_m1', category: 'إساءة أو تحرش' },
});
assert(r.status === 400, 'enforcement cannot be aimed at the wrong party');
// Second warning, then third deletes + bans the phone in any format.
insertMsg('mod_m2', 'customer', 'cust_mod', 'كلام خارج الخدمة ومغازلة');
r = await call('POST', '/api/admin/home-services/requests/:id/chat-moderation/enforce', {
  params: { id: modReq }, auth: adminAuth,
  body: { offender_role: 'customer', message_id: 'mod_m2', category: 'مغازلات أو كلام خارج الخدمة' },
});
assert(r.payload.warning_number === 2 && r.payload.action === 'warning', 'second violation warns');
assert(!!loadLiveActor('cust_mod', 'customer'), 'customer still live after two warnings');
insertMsg('mod_m3', 'customer', 'cust_mod', 'قلة أدب وشتيمة');
pushes.length = 0;
r = await call('POST', '/api/admin/home-services/requests/:id/chat-moderation/enforce', {
  params: { id: modReq }, auth: adminAuth,
  body: { offender_role: 'customer', message_id: 'mod_m3', category: 'إساءة أو تحرش' },
});
assert(r.payload.warning_number === 3 && r.payload.action === 'account_deleted_phone_banned',
  `third violation deletes + bans (${JSON.stringify(r.payload)})`);
assert(!db.prepare("SELECT id FROM customers WHERE id='cust_mod'").get(), 'customer account deleted on third');
assert(isPhoneBanned('01000000222') && isPhoneBanned('+20 100 000 0222') && isPhoneBanned('00201000000222'),
  'phone banned in every format');
assert(!loadLiveActor('cust_mod', 'customer'), 'banned customer has no live session');
let reRegisterBlocked = false;
try {
  db.prepare(`INSERT INTO customers (id, full_name, phone) VALUES ('cust_mod2','راجع','+201000000222')`).run();
} catch { reRegisterBlocked = true; }
assert(reRegisterBlocked, 'banned phone cannot re-register');
// Provider violation: suspended immediately, sessions cut.
insertMsg('mod_m4', 'service_provider', p2, 'كلمني برا التطبيق');
pushes.length = 0;
r = await call('POST', '/api/admin/home-services/requests/:id/chat-moderation/enforce', {
  params: { id: modReq }, auth: adminAuth,
  body: { offender_role: 'service_provider', message_id: 'mod_m4', category: 'خروج برا المنصة أو تواصل خارجي' },
});
assert(r.payload.action === 'provider_suspended', 'provider suspended on violation');
const provRow = db.prepare('SELECT approval_status, is_available FROM service_providers WHERE id = ?').get(p2) as any;
assert(provRow.approval_status === 'suspended' && Number(provRow.is_available) === 0, 'provider row suspended + unavailable');
assert(!loadLiveActor(p2, 'service_provider'), 'suspended provider has no live session');
assert(pushes.some((x) => x.targetApp === 'merchant' && x.recipientId === p2
  && String(x.bodyAr).includes('توجه إلى مقر اطلبها فورًا')), 'provider told to head to HQ');
// SRV-17375: the innocent customer hears the neutral cancellation.
assert(pushes.some((x) => x.targetApp === 'customer' && x.recipientId === 'cust_mod'
  && String(x.titleAr).includes('اتلغى طلب الخدمة')
  && String(x.bodyAr).includes('إحنا تحت أمر حضرتك')), 'innocent customer gets neutral cancellation notice');
// SRV-17375: a second offending message from the same incident
// (already in the chat before enforcement) is ONE warning, not two.
insertMsg('mod_m5', 'service_provider', p2, 'والغي العملية من هنا', '2020-01-01 00:00:00');
const provWarningsBefore = (db.prepare(
  "SELECT COUNT(*) c FROM chat_moderation_warnings WHERE offender_role='service_provider' AND offender_id=?").get(p2) as any).c;
r = await call('POST', '/api/admin/home-services/requests/:id/chat-moderation/enforce', {
  params: { id: modReq }, auth: adminAuth,
  body: { offender_role: 'service_provider', message_id: 'mod_m5', category: 'خروج برا المنصة أو تواصل خارجي' },
});
assert(r.payload.already_enforced === true && r.payload.incident_grouped === true
  && r.payload.warning_number === 1, `same incident grouped into one warning (${JSON.stringify(r.payload)})`);
const provWarningsAfter = (db.prepare(
  "SELECT COUNT(*) c FROM chat_moderation_warnings WHERE offender_role='service_provider' AND offender_id=?").get(p2) as any).c;
assert(provWarningsAfter === provWarningsBefore, 'incident grouping does not recount');


// Provider support channel (أنس 2026-12-22): craftsman <-> admin
// direct thread + notifications reach the provider.
pushes.length = 0;
r = await call('POST', '/api/service-provider/support/messages', {
  auth: { id: p1, role: 'service_provider', fullName: 'فني أول' },
  body: { body: 'عندي مشكلة في تسوية آخر طلب يا إدارة' },
});
assert(r.status === 201 && r.payload.message.sender_role === 'service_provider',
  `provider writes to admin support (${JSON.stringify(r.payload)})`);
assert(pushes.some((x) => x.targetApp === 'admin'
  && String(x.titleAr).includes('رسالة دعم من الصنايعي')), 'admin notified of provider support message');
r = await call('GET', '/api/admin/home-services/provider-support/threads', { auth: adminAuth });
assert(r.payload.threads.some((t: any) => t.provider_id === p1 && Number(t.unread_count) === 1),
  'admin thread list shows provider with unread');
r = await call('GET', '/api/admin/home-services/provider-support/:providerId/messages', {
  params: { providerId: p1 }, auth: adminAuth,
});
assert(r.payload.messages.length === 1, 'admin reads provider thread');
r = await call('GET', '/api/admin/home-services/provider-support/threads', { auth: adminAuth });
assert(r.payload.threads.every((t: any) => Number(t.unread_count) === 0), 'reading clears admin unread');
pushes.length = 0;
r = await call('POST', '/api/admin/home-services/provider-support/:providerId/messages', {
  params: { providerId: p1 }, auth: adminAuth,
  body: { body: 'أهلًا بيك، بنراجع التسوية وهنرجع لك' },
});
assert(r.status === 201 && r.payload.message.sender_role === 'admin', 'admin replies to provider');
assert(pushes.some((x) => x.targetApp === 'merchant' && x.recipientId === p1
  && x.deepLink === 'provider_support'), 'provider notified of admin reply');
r = await call('GET', '/api/service-provider/support/messages', {
  auth: { id: p1, role: 'service_provider', fullName: 'فني أول' },
});
assert(r.payload.messages.length === 2, 'provider sees both sides of the thread');
r = await call('GET', '/api/service-provider/support/messages', {
  auth: { id: p2, role: 'service_provider', fullName: 'فني تاني' },
});
assert(r.payload.messages.length === 0, 'provider cannot see another provider thread');

// SRV-17375 correction (أنس decision): three warnings from one
// incident collapse to one on init, once, and the admin provider
// list exposes the corrected count for live verification.
db.prepare("UPDATE home_service_requests SET request_number = 'SRV-17375' WHERE id = ?").run(modReq);
const insertWarning = db.prepare(`
  INSERT INTO chat_moderation_warnings
    (id, offender_role, offender_id, phone_normalized, request_id, message_id, category, evidence, warning_number, action)
  VALUES (?, 'service_provider', ?, '', ?, ?, 'خروج برا المنصة أو تواصل خارجي', 'dup', ?, 'provider_suspended')`);
insertWarning.run('cmw_dup2', p2, modReq, 'mod_m5', 2);
insertWarning.run('cmw_dup3', p2, modReq, 'mod_m6', 3);
db.prepare("DELETE FROM home_services_settings WHERE key = 'srv17375_provider_warning_corrected_v1'").run();
initHomeServicesTables();
const correctedWarnings = db.prepare(
  "SELECT warning_number FROM chat_moderation_warnings WHERE offender_role='service_provider' AND offender_id=? ORDER BY created_at ASC, rowid ASC"
).all(p2) as any[];
assert(correctedWarnings.length === provWarningsAfter
  && correctedWarnings.every((w, i) => Number(w.warning_number) === i + 1),
  `SRV-17375 duplicated warnings collapsed to one incident (${JSON.stringify(correctedWarnings)})`);
initHomeServicesTables();
const correctedAgain = (db.prepare(
  "SELECT COUNT(*) c FROM chat_moderation_warnings WHERE offender_role='service_provider' AND offender_id=?").get(p2) as any).c;
assert(correctedAgain === provWarningsAfter, 'warning correction runs once only');
r = await call('GET', '/api/admin/home-services/providers', { auth: adminAuth, query: { status: 'all' } });
const p2Row = r.payload.providers.find((x: any) => x.id === p2);
assert(p2Row && Number(p2Row.chat_warning_count) === provWarningsAfter,
  `admin provider list exposes corrected warning count (${JSON.stringify(p2Row?.chat_warning_count)})`);

console.log('services-135: ALL PASS');
process.exit(0);
