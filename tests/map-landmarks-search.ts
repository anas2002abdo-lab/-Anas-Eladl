// Manzala landmarks/streets with real OpenStreetMap coordinates appear first
// in the existing map search, so tapping a result pins it on the existing map.
// Run: npx tsx tests/map-landmarks-search.ts
import assert from 'node:assert';
import { MANZALA_OSM_LANDMARKS } from '../src/server/manzalaLandmarks.ts';
import { findBestLocalPlaceMatch, searchPlaces } from '../src/server/geoService.ts';

assert.ok(MANZALA_OSM_LANDMARKS.length >= 400, `expected 400+ landmarks, got ${MANZALA_OSM_LANDMARKS.length}`);
for (const lm of MANZALA_OSM_LANDMARKS) {
  assert.ok(lm.lat >= 31.09 && lm.lat <= 31.24, `${lm.name} lat out of Manzala area: ${lm.lat}`);
  assert.ok(lm.lng >= 31.84 && lm.lng <= 32.05, `${lm.name} lng out of Manzala area: ${lm.lng}`);
}

const cases: Array<[string, string]> = [
  ['مسجد الغريب', 'مسجد الغريب'],
  ['حي الأعجام', 'حي الأعجام'],
  ['الأعجام', 'حي الأعجام'],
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
  ['العزيزة', 'العزيزة - مركز المنزلة'],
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
assert.equal(results[0].short_name, 'مسجد الغريب');
assert.equal(results[0].source, 'local_landmark');

console.log(`map-landmarks-search: ALL PASS (${MANZALA_OSM_LANDMARKS.length} landmarks)`);
