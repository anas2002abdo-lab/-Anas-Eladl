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
