import fs from 'node:fs';
import assert from 'node:assert';

const web = fs.readFileSync('src/components/rides/CustomerRidesView.tsx', 'utf8');
const preview = fs.readFileSync('src/components/CustomerMobilePreview.tsx', 'utf8');
const server = fs.readFileSync('src/server/ridesSystem.ts', 'utf8');
const app = fs.readFileSync('mobile/otlobha_customer/lib/screens/rides_parcels_screen.dart', 'utf8');

// لا سيارة للعميل: سيرفر + موقع + تطبيق
assert(server.includes("if (String(vt.code) === 'car') continue;"), 'server hides car');
assert(web.includes("o.code !== 'car'"), 'web hides car');
assert(app.includes("v['code'].toString() != 'car'"), 'app hides car');
assert(!web.includes("useState<string>('car')") && !app.includes("_selectedVehicle = 'car'"), 'default not car');

// خريطة ملء الشاشة + دبوس ثابت + اسم يتحدث مع التحريك
assert(web.includes('100dvh') && web.includes("map.on('dragend'") && web.includes('reverseGeocodeRide'), 'web center pin');
assert(app.includes('onPositionChanged') && app.includes('reverseGeocodeRide'), 'app center pin');
for (const t of ['مكان الانطلاق', 'رايح فين؟', 'اسمح بالموقع', 'اكتب الشارع', 'حرّك الخريطة لو نقطة الانطلاق مش مكانك']) {
  assert(web.includes(t), `web: ${t}`);
  assert(app.includes(t), `app: ${t}`);
}

// متابعة: نافذة من تحت + خطوات + كارت مشوارك الحالي
assert(web.includes('مشوارك الحالي — اسحب لفوق للتفاصيل') && web.includes('بندور على كابتن'), 'web sheet');
assert(app.includes('مشوارك الحالي — اسحب لفوق للتفاصيل') && app.includes('بندور على كابتن'), 'app sheet');
assert(preview.includes('مشوارك الحالي #'), 'current trip card');

console.log('rides-map-design: ALL PASS');

// سلاسة صابع واحد + كل حاجة في صفحتها + بلا تبويبات/إحداثيات
const geo = fs.readFileSync('src/server/geoService.ts', 'utf8');
assert(web.includes("touchAction: 'none'") && web.includes('inertia: true') && !web.includes('fitBounds'), 'web smooth one finger');
assert(!web.includes('حجز مشوار فوري') && !web.includes('حجز للسفر (Intercity'), 'web no tabs');
assert(!app.includes('حجز للسفر') && !app.includes('مشوار فوري'), 'app no tabs');
assert(web.includes("step === 'vehicle'") && web.includes("step === 'confirm'") && web.includes('كمّل: اختيار الوسيلة'), 'web pages');
assert(app.includes("_step == 'vehicle'") && app.includes('كمّل: اختيار الوسيلة') && app.includes('_showConfirmSheet'), 'app pages');
assert(!web.includes('سجل رحلاتي') && !app.includes('سجل رحلاتك الأخيرة'), 'no history pile under map');
assert(!/موقع \(\$\{/.test(web) && !app.includes('toStringAsFixed(4)'), 'no coordinates label');
assert(server.includes("app.get('/api/rides/geo/reverse', async") && server.includes("app.get('/api/rides/geo/search', async") && server.includes("app.post('/api/rides/estimate', async"), 'guest geo+estimate');
assert(geo.includes('nearestLocalLandmark') && geo.includes('قرب ${near'), 'nearest real name');
console.log('rides-smooth-pages: ALL PASS');

// أسماء الأماكن المدققة على الخريطة + فصل الصفحات
assert(web.includes('renderLandmarkLabels') && web.includes("/landmarks.json?v=20261224-audit") && web.includes('searchAuditedLandmarks'), 'web audited landmark labels/search first');
assert(app.includes('_landmarkLabelMarkers') && app.includes("rootBundle.loadString('assets/landmarks.json')") && app.includes('_searchAuditedLandmarks'), 'app audited landmark labels/search first');
assert(server.includes("/api/rides/geo/landmarks"), 'guest landmarks endpoint');
assert(preview.includes("ridesFocus === 'parcels'") && preview.includes("ridesFocus === 'cargo'") && preview.includes("ridesFocus === 'rides'"), 'separate service pages');
console.log('rides-landmark-labels-pages: ALL PASS');
