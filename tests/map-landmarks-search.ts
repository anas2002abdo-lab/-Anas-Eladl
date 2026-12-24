// Manzala landmarks/streets with real OpenStreetMap coordinates appear first
// in the existing map search, so tapping a result pins it on the existing map.
// Run: npx tsx tests/map-landmarks-search.ts
import assert from 'node:assert';
import { MANZALA_OSM_LANDMARKS } from '../src/server/manzalaLandmarks.ts';
import { findBestLocalPlaceMatch, listManzalaLandmarks, searchPlaces } from '../src/server/geoService.ts';
import fs from 'node:fs';

assert.ok(MANZALA_OSM_LANDMARKS.length >= 400, `expected 400+ landmarks, got ${MANZALA_OSM_LANDMARKS.length}`);
for (const lm of MANZALA_OSM_LANDMARKS) {
  assert.ok(lm.lat >= 31.09 && lm.lat <= 31.24, `${lm.name} lat out of Manzala area: ${lm.lat}`);
  assert.ok(lm.lng >= 31.84 && lm.lng <= 32.05, `${lm.name} lng out of Manzala area: ${lm.lng}`);
}

const cases: Array<[string, string]> = [
  ['مسجد الغريب', 'شارع مسجد الغريب'],
  ['حي الأعجام', 'شارع حي الاعجام'],
  ['الأعجام', 'شارع حي الاعجام'],
  ['السوق التجاري', 'السوق التجاري'],
  ['مساكن عرفات شلباية', 'مساكن عرفات شلباية'],
  ['صيدلية حنه', 'صيدلية حنه'],
  ['بحيرة المنزلة', 'بحيرة المنزلة'],
  ['شارع مسجد السلام', 'شارع مسجد السلام'],
  ['الحداد', 'شركة الحداد للأجهزة الكهربائية'],
  ['كيان', 'معرض كيان للأجهزة الكهربائية'],
  ['غربة للأثاث', 'معرض غربة للأثاث'],
  ['عصام عبد الحي', 'موبيليات عصام عبد الحي'],
  ['هيفن', 'مطعم وكافيه هيفن'],
  ['المبروك', 'مطعم المبروك'],
  ['البيت الشامي', 'مطعم البيت الشامي'],
  ['العزيزة', 'العزيزة'],
  ['الجماملة', 'الجماملة'],
  ['المطرية', 'المطرية - الدقهلية'],
  ['الضهير', 'الضهير'],
];

for (const [query, expected] of cases) {
  const hit = findBestLocalPlaceMatch(query, [], 31.1594, 31.9365);
  assert.ok(hit, `no local match for ${query}`);
  assert.equal(hit.short_name, expected, `query ${query} matched ${hit.short_name}`);
  assert.equal(hit.source, 'local_landmark');
  assert.ok(Number.isFinite(hit.lat) && Number.isFinite(hit.lng));
}

// Full search: local landmark must be the first result the customer sees.
const results = await searchPlaces({ query: 'مسجد الغريب', nearLat: 31.1594, nearLng: 31.9365, limit: 10 });
assert.ok(results.length > 0, 'search returned nothing');
assert.equal(results[0].short_name, 'شارع مسجد الغريب');
assert.equal(results[0].source, 'local_landmark');

console.log(`map-landmarks-search: ALL PASS (${MANZALA_OSM_LANDMARKS.length} landmarks)`);

// تدقيق 2026-12-24: 574 أصلًا = 505 مؤكد + 46 مصحح + 23 محذوف، والباقي 551.
const audited = listManzalaLandmarks();
assert.equal(audited.length, 551, `expected 551 audited landmarks, got ${audited.length}`);
const byId = new Map(audited.map((x: any) => [x.id, x]));
for (const removed of ['lm_manzala_gomhouria','lm_manzala_tahrir','lm_manzala_club','lm_manzala_market','lm_manzala_bridge','lm_manzala_health_ins','lm_qibab','lm_aziza','lm_basrat','osm_lm_6','osm_lm_7','osm_lm_8','osm_lm_357']) {
  assert.ok(!byId.has(removed), `${removed} must stay removed`);
}
const corrected: Record<string, [number, number]> = {
  place_lm_51: [31.140375, 32.024076], // القزاقزة
  place_lm_41: [31.141296, 32.004986], // الدقانوة
  lm_manzala_hospital: [31.163067, 31.946053],
  lm_manzala_train: [31.149027, 31.932717],
  lm_manzala_police: [31.15927, 31.949817],
  osm_lm_3: [31.234691, 31.944467], // شاطئ بحيرة المنزلة الجنوبي
};
for (const [id, [lat, lng]] of Object.entries(corrected)) {
  assert.equal(byId.get(id)?.lat, lat, `${id} lat`);
  assert.equal(byId.get(id)?.lng, lng, `${id} lng`);
}
for (const bundledPath of ['public/landmarks.json', 'mobile/otlobha_customer/assets/landmarks.json']) {
  const bundled = JSON.parse(fs.readFileSync(bundledPath, 'utf8'));
  assert.equal(bundled.total, 551, `${bundledPath} total`);
  assert.deepEqual(bundled.items.map((x: any) => x.id), audited.map((x: any) => x.id), `${bundledPath} ids match server source`);
}
console.log('landmarks-audit-2026-12-24: ALL PASS (551)');
