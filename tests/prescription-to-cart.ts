// Prescription goes to the cart (أنس 2026-12-23): customer adds the Rx from
// الشفاء to the cart, adds an O-Mart item, one bundle order is created and
// delivery is 15 + 5 for the extra store = 20 (existing rule, not re-added).
// Run: OTLOBHA_DB_PATH=/tmp/otlobha-rx-cart.db bun tests/prescription-to-cart.ts
import assert from 'node:assert';
import { spawn } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { db, initDatabase } from '../src/server/db.ts';

initDatabase();

// Wiring: app + web add the Rx to the cart instead of sending it directly.
const pharmacy = readFileSync(
  new URL('../mobile/otlobha_customer/lib/screens/pharmacy_screen.dart', import.meta.url),
  'utf8'
);
assert.ok(pharmacy.includes('onAddPrescriptionToCart'), 'app pharmacy adds Rx to cart');
assert.ok(pharmacy.includes('أضف الروشتة للسلة'), 'app button adds Rx to cart');
assert.ok(!pharmacy.includes('createOrder'), 'app pharmacy no longer sends Rx directly');
const cart = readFileSync(
  new URL('../mobile/otlobha_customer/lib/screens/cart_screen.dart', import.meta.url),
  'utf8'
);
assert.ok(cart.includes("'order_channel': 'prescription'"), 'app cart sends Rx as bundle section');
const web = readFileSync(new URL('../src/components/CustomerMobilePreview.tsx', import.meta.url), 'utf8');
assert.ok(web.includes('setCartPrescription'), 'web adds Rx to cart');
assert.ok(web.includes("order_channel: 'prescription'"), 'web cart sends Rx as bundle section');

// Seed الشفاء + O-Mart with the known 15 EGP base delivery.
db.prepare("UPDATE pricing_rules SET base_fee = 15, min_fare = 15 WHERE service_type IN ('stores','pharmacy')").run();
function merchant(id: string, name: string, type: string) {
  db.prepare(
    `INSERT OR REPLACE INTO merchants (id,email,business_name_ar,business_name_en,merchant_type,branch_name,zone_name,phone,verification_status,is_open_now)
     VALUES (?,?,?,?,?,?,'وسط المنزلة','0100','approved',1)`
  ).run(id, `${id}@test.local`, name, name, type, name);
}
merchant('m_shifa', 'الشفاء', 'pharmacy');
merchant('m_omart', 'O-Mart', 'stores');
db.prepare(
  "INSERT OR IGNORE INTO categories (id,scope,merchant_id,name_ar,name_en) VALUES ('cat_test','merchant','m_omart','عام','General')"
).run();
const cat = { id: 'cat_test' };
db.prepare(
  `INSERT OR REPLACE INTO products (id,merchant_id,category_id,name_ar,name_en,base_price,stock_quantity,is_available)
   VALUES ('p_omart_1','m_omart',?,'حاجة من O-Mart','item',50,100,1)`
).run(cat.id);
const zone = db.prepare("SELECT id FROM service_zones WHERE zone_type='city_core' LIMIT 1").get() as
  | { id: string }
  | undefined;
assert.ok(zone, 'city zone exists');

const port = 3199;
const server = spawn('bun', ['server.ts'], {
  cwd: new URL('..', import.meta.url).pathname,
  env: { ...process.env, PORT: String(port) },
  stdio: 'ignore',
});
try {
  let up = false;
  for (let i = 0; i < 60 && !up; i++) {
    try {
      const r = await fetch(`http://127.0.0.1:${port}/api/health`);
      up = r.status < 500;
    } catch {
      await new Promise((r) => setTimeout(r, 500));
    }
  }
  assert.ok(up, 'server up');
  const reg = await fetch(`http://127.0.0.1:${port}/api/auth/customer/register-direct`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      full_name: 'عميل تجربة',
      email: 'rx-cart@test.local',
      password: 'test1234',
      phone: '01000000000',
    }),
  });
  const regBody = (await reg.json()) as any;
  assert.equal(reg.status, 201, `register: ${JSON.stringify(regBody).slice(0, 200)}`);
  const authHeaders = {
    'content-type': 'application/json',
    authorization: `Bearer ${regBody.tokens.access_token}`,
  };

  const res = await fetch(`http://127.0.0.1:${port}/api/orders/bundle`, {
    method: 'POST',
    headers: authHeaders,
    body: JSON.stringify({
      customer_name: 'عميل تجربة',
      customer_phone: '01000000000',
      zone_id: zone.id,
      address_landmark: 'وسط المنزلة',
      payment_method: 'cash',
      stores: [
        {
          merchant_id: 'm_shifa',
          order_channel: 'prescription',
          free_order_text: 'روشتة طبية مرفقة بالصورة',
          prescription_image_url: 'data:image/jpeg;base64,AAAA',
          subtotal: 0,
          items: [],
        },
        {
          merchant_id: 'm_omart',
          order_channel: 'catalog',
          free_order_text: 'حاجة من O-Mart × 1',
          items: [{ product_id: 'p_omart_1', name_ar: 'حاجة من O-Mart', quantity: 1, unit_price: 50 }],
        },
      ],
    }),
  });
  const body = (await res.json()) as any;
  assert.equal(res.status, 201, `bundle created: ${JSON.stringify(body).slice(0, 300)}`);
  const order = db.prepare('SELECT * FROM orders WHERE id = ?').get(body.id) as any;
  assert.equal(Number(order.delivery_fee), 20, 'delivery 15 + 5 extra store = 20');
  assert.equal(order.status, 'awaiting_quote', 'order waits for pharmacy quote');
  const sections = db
    .prepare('SELECT * FROM order_stores WHERE order_id = ? ORDER BY sort_index')
    .all(body.id) as any[];
  assert.equal(sections.length, 2, 'two store sections in one order');
  assert.equal(sections[0].merchant_id, 'm_shifa');
  assert.equal(sections[0].order_channel, 'prescription');
  assert.equal(sections[0].prep_status, 'awaiting_quote');
  assert.ok(String(sections[0].prescription_image_url).includes('base64'), 'Rx image on pharmacy section');
  assert.equal(sections[1].merchant_id, 'm_omart');
  assert.equal(Number(sections[1].subtotal), 50);

  // Rx alone: single store, delivery stays 15.
  const res2 = await fetch(`http://127.0.0.1:${port}/api/orders/bundle`, {
    method: 'POST',
    headers: authHeaders,
    body: JSON.stringify({
      customer_name: 'عميل تجربة',
      customer_phone: '01000000000',
      zone_id: zone.id,
      payment_method: 'cash',
      stores: [
        {
          merchant_id: 'm_shifa',
          order_channel: 'prescription',
          free_order_text: 'دواء كذا',
          subtotal: 0,
          items: [],
        },
      ],
    }),
  });
  const body2 = (await res2.json()) as any;
  assert.equal(res2.status, 201, `rx-only bundle: ${JSON.stringify(body2).slice(0, 300)}`);
  const order2 = db.prepare('SELECT * FROM orders WHERE id = ?').get(body2.id) as any;
  assert.equal(Number(order2.delivery_fee), 15, 'rx alone delivery 15');
} finally {
  server.kill('SIGTERM');
}
console.log('prescription-to-cart: ALL PASS');
