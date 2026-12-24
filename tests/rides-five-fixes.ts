import fs from 'node:fs';
import assert from 'node:assert';
import { parseRideStops, tripStops } from '../src/server/ridesSystem.ts';

// محطات متعددة بترتيبها + توافق المحطة الواحدة القديمة
const stops = parseRideStops({ stops: [
  { address: 'محطة أ', lat: 31.16, lng: 31.93 },
  { address: 'محطة ب', lat: 31.17, lng: 31.94 },
  { address: 'غلط', lat: 'x', lng: 31.94 },
]});
assert.equal(stops.length, 2);
assert.equal(stops[0].address, 'محطة أ');
assert.equal(stops[1].address, 'محطة ب');
assert.equal(parseRideStops({ waypoint_lat: 31.16, waypoint_lng: 31.93, waypoint_address: 'قديمة' })[0].address, 'قديمة');
assert.equal(tripStops({ stops_json: JSON.stringify(stops) }).length, 2);
assert.equal(parseRideStops({ stops: Array.from({length: 9}, (_, i) => ({ address: `م${i}`, lat: 31.16, lng: 31.93 })) }).length, 5);

const preview = fs.readFileSync('src/components/CustomerMobilePreview.tsx', 'utf8');
const web = fs.readFileSync('src/components/rides/CustomerRidesView.tsx', 'utf8');
const server = fs.readFileSync('src/server/ridesSystem.ts', 'utf8');
const app = fs.readFileSync('mobile/otlobha_customer/lib/screens/rides_parcels_screen.dart', 'utf8');
const captain = fs.readFileSync('mobile/otlobha_captain/lib/screens/captain_home_screen.dart', 'utf8');
const captainMain = fs.readFileSync('mobile/otlobha_captain/lib/main.dart', 'utf8');

// 1 حجز السفر صفحته لوحده بلا خريطة مشاوير
assert(preview.includes("ridesFocus === 'travel'") && preview.includes('<CustomerTravelBookingView'), 'travel own page');
assert(!preview.includes("initialTab={ridesFocus === 'travel'"), 'travel not rides tab');
// 2 موقعي الحالي + 3 تثبيت ومحطات
for (const t of ['موقعي الحالي', 'ثبّت نقطة الانطلاق', 'ضيف محطة في الطريق']) {
  assert(web.includes(t), `web ${t}`); assert(app.includes(t), `app ${t}`);
}
assert(web.includes('pickupLocked') && app.includes('_pickupLocked'), 'pickup lock');
assert(server.includes('stops_json') && server.includes('parseRideStops(req.body'), 'server stops');
assert(captain.includes('_rideStopsWidgets'), 'captain sees stops');
// 4 نافذة عائمة للكابتن في المشاوير
assert(server.includes("deepLink: 'ride_offer'") && server.includes('urgentOrder: true'), 'ride offer urgent');
assert(server.includes("urgent_order: '1'"), 'urgent flag data');
assert(captainMain.includes("deepLink == 'ride_offer'"), 'captain opens ride offer');
// 5 متابعة احترافية
assert(web.includes('محطة {i + 1}') && app.includes('محطة ${i + 1}'), 'tracking stops');
assert(app.includes('_liveEtaMin') && web.includes('liveDriverPos?.eta'), 'eta tracking');
assert(web.includes("window.confirm('متأكد إنك عايز تلغي المشوار؟')") && app.includes('متأكد إنك عايز تلغي المشوار؟'), 'cancel confirm');
console.log('rides-five-fixes: ALL PASS');
