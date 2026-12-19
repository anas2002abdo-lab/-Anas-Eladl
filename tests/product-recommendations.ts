// «بدائل مشابهة بسعر أقل» + «منتجات مكملة» must be same-kind / paired,
// never random. Regression for the cookies page that suggested a 3-EGP
// wafer biscuit as an alternative and imported liver as a complement.
// Run: OTLOBHA_DB_PATH=/tmp/otlobha-recs-test.db npx tsx tests/product-recommendations.ts
import assert from 'node:assert';
import { db, initDatabase } from '../src/server/db.ts';
import { getStorefrontProductDetailsData } from '../src/server/masterCatalog.ts';
import {
  detectProductFamily,
  pickCheaperAlternatives,
  pickComplementaryProducts,
} from '../src/server/productRecommendations.ts';

// --- Family detection ---
assert.equal(detectProductFamily('أونيرو كوكيز بالشوكولاتة'), 'cookies');
assert.equal(detectProductFamily('رونيسكا بسكويت 1ق'), 'biscuit');
assert.equal(detectProductFamily('كبدة شرائح مستورد'), 'liver');
assert.equal(detectProductFamily('حلاوة بلدي بالمكسرات'), 'halawa');
assert.equal(detectProductFamily('مكرونة اسباجتي 400جم'), 'pasta');
assert.equal(detectProductFamily('لبن كامل الدسم 1 لتر'), 'milk');
assert.equal(detectProductFamily('شامبو ضد القشرة'), 'shampoo');

// --- Pure logic: the exact screenshot scenario ---
const cookies = {
  id: 'p_cookies', name_ar: 'أونيرو كوكيز', brand: 'أونيرو',
  category_id: 'cat_biscuits', category_name: 'بسكويت وكوكيز',
  category_parent_id: 'cat_sweets', category_path: 'حلويات;بسكويت وكوكيز;',
  effective_price: 55,
};
const pool = [
  { id: 'p_wafer', name_ar: 'رونيسكا بسكويت 1ق', category_id: 'cat_biscuits', category_parent_id: 'cat_sweets', base_price: 3 },
  { id: 'p_bimbo', name_ar: 'بيمبو ميني ب3ج', category_id: 'cat_biscuits', category_parent_id: 'cat_sweets', base_price: 3 },
  { id: 'p_cookies2', name_ar: 'كوكيز بالشوكولاتة 200جم', category_id: 'cat_biscuits', category_parent_id: 'cat_sweets', base_price: 40 },
  { id: 'p_cookies3', name_ar: 'كوكيز سادة عائلي', category_id: 'cat_biscuits', category_parent_id: 'cat_sweets', base_price: 48 },
  { id: 'p_cookies_expensive', name_ar: 'كوكيز فاخر', category_id: 'cat_biscuits', category_parent_id: 'cat_sweets', base_price: 70 },
  { id: 'p_liver', name_ar: 'كبدة شرائح مستورد', category_id: 'cat_meat', category_parent_id: 'cat_fresh', base_price: 250, purchase_count: 99, is_offer: 1 },
  { id: 'p_halawa', name_ar: 'حلاوة بلدي بالمكسرات', category_id: 'cat_sweets2', category_parent_id: 'cat_sweets', base_price: 235, purchase_count: 90, is_offer: 1 },
  { id: 'p_coffee', name_ar: 'قهوة تركي 250جم', category_id: 'cat_coffee', category_parent_id: 'cat_drinks', base_price: 120 },
  { id: 'p_milk', name_ar: 'لبن كامل الدسم 1 لتر', category_id: 'cat_dairy', category_parent_id: 'cat_fresh', base_price: 45 },
  { id: 'p_tea', name_ar: 'شاي أسود 250جم', category_id: 'cat_tea', category_parent_id: 'cat_drinks', base_price: 60 },
];

const alts = pickCheaperAlternatives(cookies, pool).map((p) => p.id);
assert.deepEqual(alts.sort(), ['p_cookies2', 'p_cookies3'], `cookies alternatives only, got ${alts}`);

const comps = pickComplementaryProducts(cookies, pool).map((p) => p.id);
assert.ok(!comps.includes('p_liver'), 'liver is not a complement to cookies');
assert.ok(!comps.includes('p_halawa'), 'halawa is not a complement to cookies');
assert.deepEqual(comps, ['p_coffee', 'p_tea', 'p_milk'], `cookies complements, got ${comps}`);

// --- Other categories ---
const pasta = {
  id: 'p_pasta', name_ar: 'مكرونة اسباجتي 400جم', category_id: 'cat_pasta',
  category_name: 'مكرونة', category_parent_id: 'cat_grocery', effective_price: 35,
};
const pastaPool = [
  { id: 'p_pasta2', name_ar: 'مكرونة قلم 400جم', category_id: 'cat_pasta', category_parent_id: 'cat_grocery', base_price: 28 },
  { id: 'p_rice', name_ar: 'أرز مصري 1كجم', category_id: 'cat_rice', category_parent_id: 'cat_grocery', base_price: 30 },
  { id: 'p_sauce', name_ar: 'صلصة طماطم 350جم', category_id: 'cat_sauce', category_parent_id: 'cat_grocery', base_price: 25 },
  { id: 'p_cheese', name_ar: 'جبنة رومي 250جم', category_id: 'cat_cheese', category_parent_id: 'cat_fresh', base_price: 90 },
  { id: 'p_shampoo', name_ar: 'شامبو 400مل', category_id: 'cat_care', category_parent_id: 'cat_home', base_price: 80, purchase_count: 99 },
];
assert.deepEqual(pickCheaperAlternatives(pasta, pastaPool).map((p) => p.id), ['p_pasta2']);
assert.deepEqual(
  pickComplementaryProducts(pasta, pastaPool).map((p) => p.id),
  ['p_sauce', 'p_cheese'],
  'pasta complements are sauce/cheese, never shampoo'
);

const liver = {
  id: 'p_liver2', name_ar: 'كبدة بقري شرائح', category_id: 'cat_meat',
  category_name: 'لحوم', category_parent_id: 'cat_fresh', effective_price: 250,
};
const liverPool = [
  { id: 'p_liver3', name_ar: 'كبدة مستوردة 500جم', category_id: 'cat_meat', category_parent_id: 'cat_fresh', base_price: 180 },
  { id: 'p_meat', name_ar: 'لحم بقري مكعبات', category_id: 'cat_meat', category_parent_id: 'cat_fresh', base_price: 200 },
  { id: 'p_bread', name_ar: 'عيش بلدي 5 أرغفة', category_id: 'cat_bread', category_parent_id: 'cat_bakery', base_price: 15 },
  { id: 'p_onion', name_ar: 'بصل أحمر 1كجم', category_id: 'cat_veg', category_parent_id: 'cat_fresh', base_price: 20 },
  { id: 'p_cake', name_ar: 'كيك بالشوكولاتة', category_id: 'cat_cake', category_parent_id: 'cat_sweets', base_price: 60 },
];
assert.deepEqual(pickCheaperAlternatives(liver, liverPool).map((p) => p.id), ['p_liver3']);
assert.deepEqual(pickComplementaryProducts(liver, liverPool).map((p) => p.id), ['p_bread', 'p_onion']);

// Unknown kind with no true match => empty, not random.
const mystery = {
  id: 'p_x', name_ar: 'منتج غامض', category_id: 'cat_x',
  category_name: 'أخرى', category_parent_id: null, effective_price: 50,
};
assert.deepEqual(pickCheaperAlternatives(mystery, pool), []);
assert.deepEqual(pickComplementaryProducts(mystery, pool), []);

// --- DB integration through the real product-details query ---
initDatabase();
db.prepare(
  `INSERT INTO merchants (id, business_name_ar, business_name_en, merchant_type, branch_name, zone_name, phone, verification_status)
   VALUES ('m_recs', 'O-Mart', 'O-Mart', 'grocery', 'main', 'وسط مدينة المنزلة', '01000000001', 'approved')`
).run();
const cat = db.prepare(
  `INSERT INTO categories (id, scope, merchant_id, name_ar, name_en, parent_id, full_path_ar)
   VALUES (?, 'market', NULL, ?, ?, ?, ?)`
);
cat.run('c_sweets', 'حلويات', 'Sweets', null, 'حلويات;');
cat.run('c_biscuits', 'بسكويت وكوكيز', 'Biscuits', 'c_sweets', 'حلويات;بسكويت وكوكيز;');
cat.run('c_meat', 'لحوم', 'Meat', null, 'لحوم;');
cat.run('c_drinks', 'مشروبات', 'Drinks', null, 'مشروبات;');
const prod = db.prepare(
  `INSERT INTO products (id, merchant_id, category_id, name_ar, name_en, base_price, is_available, purchase_count, is_offer)
   VALUES (?, 'm_recs', ?, ?, ?, ?, 1, ?, ?)`
);
prod.run('db_cookies', 'c_biscuits', 'أونيرو كوكيز', 'Onero Cookies', 55, 10, 0);
prod.run('db_wafer', 'c_biscuits', 'رونيسكا بسكويت 1ق', 'Ronesca', 3, 99, 1);
prod.run('db_cookies2', 'c_biscuits', 'كوكيز بالشوكولاتة 200جم', 'Cookies Choco', 40, 5, 0);
prod.run('db_liver', 'c_meat', 'كبدة شرائح مستورد', 'Liver', 250, 99, 1);
prod.run('db_halawa', 'c_sweets', 'حلاوة بلدي بالمكسرات', 'Halawa', 235, 90, 1);
prod.run('db_coffee', 'c_drinks', 'قهوة تركي 250جم', 'Coffee', 120, 7, 0);

const details = getStorefrontProductDetailsData('db_cookies');
assert.ok(details, 'details returned');
const dbAlts = details.cheaper_alternatives.map((p: any) => p.id);
const dbComps = details.complementary_products.map((p: any) => p.id);
assert.deepEqual(dbAlts, ['db_cookies2'], `DB alternatives, got ${dbAlts}`);
assert.deepEqual(dbComps, ['db_coffee'], `DB complements, got ${dbComps}`);

console.log('ALL PASS: alternatives =', dbAlts, '| complementary =', dbComps);
