// Product-page recommendations: «بدائل مشابهة بسعر أقل» and
// «منتجات مكملة يمكنك شراؤها معًا».
//
// Rules (fixed after a cookies page showed a 3-EGP wafer as a "cheaper
// alternative" and imported liver slices as a "complementary product"):
// - Alternatives must be the SAME kind of product (same type family, e.g.
//   cookies with cookies, not cookies with wafer/biscuit), in the same or a
//   sibling subcategory, and priced lower but in a comparable band — a
//   3-EGP item is not an alternative to a 55-EGP item.
// - Complementary products must be logically paired with the product kind
//   (cookies -> coffee/tea/milk, pasta -> sauce/cheese, liver -> bread/
//   onion/lemon). No random popular items from the same merchant.
// - When nothing truly matches, return an empty list: the UI hides the
//   section, which is better than showing wrong products.

export interface RecommendationCandidate {
  id: string;
  name_ar?: string | null;
  brand?: string | null;
  category_id?: string | null;
  category_name?: string | null;
  category_parent_id?: string | null;
  category_path?: string | null;
  master_product_id?: string | null;
  base_price?: number | null;
  sale_price?: number | null;
  is_offer?: number | boolean | null;
  purchase_count?: number | null;
  [key: string]: any;
}

export interface RecommendationProduct {
  id: string;
  name_ar: string;
  brand?: string | null;
  category_id?: string | null;
  category_name?: string | null;
  category_parent_id?: string | null;
  category_path?: string | null;
  master_product_id?: string | null;
  effective_price: number;
}

function normalize(input: string): string {
  return String(input || '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[ً-ٰٟـ]/g, '')
    .toLowerCase()
    .replace(/[أإآٱ]/g, 'ا')
    .replace(/ة/g, 'ه')
    .replace(/ى/g, 'ي')
    .replace(/ؤ/g, 'و')
    .replace(/ئ/g, 'ي')
    .replace(/[^a-z0-9ء-ي\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function tokensOf(input: string): string[] {
  return normalize(input)
    .split(' ')
    .map((t) => (t.startsWith('ال') && t.length > 4 ? t.slice(2) : t))
    .filter((t) => t.length >= 2);
}

interface Family {
  key: string;
  terms: string[];
  complements: string[];
}

// Order matters: more specific families first (كبدة before لحم, حلاوة طحينية
// before حلويات). Terms are matched against the normalized product name,
// then the category name/path.
const FAMILIES: Family[] = [
  { key: 'cookies', terms: ['كوكيز', 'cookies', 'cookie'], complements: ['coffee', 'tea', 'milk', 'cocoa', 'juice'] },
  { key: 'wafer', terms: ['ويفر', 'wafer'], complements: ['coffee', 'tea', 'milk', 'juice'] },
  { key: 'biscuit', terms: ['بسكويت', 'بسكوت', 'biscuit'], complements: ['coffee', 'tea', 'milk', 'juice'] },
  { key: 'cake', terms: ['كيك', 'جاتوه', 'تورته', 'كب كيك'], complements: ['coffee', 'tea', 'juice', 'soda'] },
  { key: 'chocolate', terms: ['شوكولاته', 'شيكولاته', 'شوكولا', 'chocolate'], complements: ['coffee', 'milk', 'biscuit'] },
  { key: 'halawa', terms: ['حلاوه طحينيه', 'حلاوه بلدي', 'حلاوه بالمكسرات'], complements: ['bread', 'tea'] },
  { key: 'candy', terms: ['بونبون', 'مصاصه', 'جيلي كولا', 'مارشميلو', 'حلوى', 'حلويات'], complements: ['juice', 'soda'] },
  { key: 'gum', terms: ['لبان', 'علكه'], complements: [] },
  { key: 'chips', terms: ['شيبسي', 'شيبس', 'مقرمشات', 'سناكس', 'دوريتوس'], complements: ['soda', 'juice'] },
  { key: 'nuts', terms: ['مكسرات', 'فول سوداني', 'لب سوري', 'كاجو', 'لوز', 'فسدق'], complements: ['soda', 'juice', 'tea'] },
  { key: 'coffee', terms: ['قهوه', 'نسكافيه', 'بن مطحون', 'كابتشينو', 'اسبريسو'], complements: ['sugar', 'milk', 'biscuit', 'cookies', 'cake'] },
  { key: 'tea', terms: ['شاي'], complements: ['sugar', 'biscuit', 'cookies', 'cake', 'milk'] },
  { key: 'cocoa', terms: ['كاكاو'], complements: ['milk', 'sugar', 'biscuit'] },
  { key: 'juice', terms: ['عصير'], complements: ['biscuit', 'cake', 'chips'] },
  { key: 'soda', terms: ['بيبسي', 'كوكاكولا', 'كوكا كولا', 'سفن اب', 'مشروب غازي', 'مياه غازيه', 'فانتا', 'سبرايت'], complements: ['chips', 'nuts'] },
  { key: 'milk', terms: ['لبن', 'حليب'], complements: ['cookies', 'biscuit', 'cocoa', 'coffee', 'tea', 'sugar'] },
  { key: 'yogurt', terms: ['زبادي', 'رايب', 'لبن رايب'], complements: ['honey', 'bread'] },
  { key: 'cheese', terms: ['جبن', 'جبنه'], complements: ['bread', 'olive', 'tomato'] },
  { key: 'butter', terms: ['زبده', 'سمن'], complements: ['bread', 'egg', 'flour'] },
  { key: 'egg', terms: ['بيض'], complements: ['bread', 'cheese', 'butter', 'oil'] },
  { key: 'bread', terms: ['عيش', 'خبز', 'فينو', 'توست', 'باتيه'], complements: ['cheese', 'egg', 'jam', 'halawa', 'butter'] },
  { key: 'jam', terms: ['مربي'], complements: ['bread', 'butter'] },
  { key: 'honey', terms: ['عسل'], complements: ['bread', 'yogurt', 'tea'] },
  { key: 'tahini', terms: ['طحينه'], complements: ['bread', 'honey'] },
  { key: 'olive', terms: ['زيتون'], complements: ['cheese', 'bread'] },
  { key: 'rice', terms: ['ارز', 'رز بسمتي', 'رز مصري'], complements: ['chicken', 'meat', 'vegetable', 'oil', 'spices'] },
  { key: 'pasta', terms: ['مكرونه', 'اسباجتي', 'شعريه', 'لسان عصفور'], complements: ['tomato', 'cheese', 'meat', 'oil', 'spices'] },
  { key: 'flour', terms: ['دقيق'], complements: ['sugar', 'egg', 'butter', 'milk', 'oil'] },
  { key: 'sugar', terms: ['سكر'], complements: ['tea', 'coffee', 'flour'] },
  { key: 'salt', terms: ['ملح'], complements: ['spices'] },
  { key: 'oil', terms: ['زيت'], complements: ['rice', 'pasta', 'egg', 'potato'] },
  { key: 'tomato', terms: ['صلصه', 'طماطم', 'معجون طماطم'], complements: ['pasta', 'rice', 'onion', 'spices'] },
  { key: 'onion', terms: ['بصل'], complements: ['tomato', 'potato', 'spices'] },
  { key: 'potato', terms: ['بطاطس'], complements: ['oil', 'onion', 'spices', 'egg'] },
  { key: 'liver', terms: ['كبده'], complements: ['bread', 'onion', 'lemon', 'tahini', 'spices'] },
  { key: 'lemon', terms: ['ليمون'], complements: ['fish', 'liver', 'tea'] },
  { key: 'chicken', terms: ['فراخ', 'دجاج', 'بانيه'], complements: ['rice', 'potato', 'spices', 'oil', 'bread'] },
  { key: 'fish', terms: ['سمك', 'تونه', 'جمبري', 'سردين'], complements: ['rice', 'lemon', 'bread', 'spices'] },
  { key: 'processed_meat', terms: ['لانشون', 'بسطرمه', 'سجق', 'هوت دوج', 'برجر', 'كفته'], complements: ['bread', 'cheese', 'egg', 'potato'] },
  { key: 'meat', terms: ['لحم', 'لحمه', 'مفروم', 'بقري', 'ضاني'], complements: ['rice', 'potato', 'onion', 'tomato', 'spices', 'bread'] },
  { key: 'vegetable', terms: ['خضار', 'خيار', 'جزر', 'كوسه', 'باذنجان', 'فلفل الوان', 'ملوخيه', 'باميه', 'فاصوليا', 'بسله'], complements: ['rice', 'tomato', 'onion', 'spices', 'oil'] },
  { key: 'fruit', terms: ['تفاح', 'موز', 'برتقال', 'عنب', 'مانجو', 'فراوله', 'بطيخ', 'خوخ', 'كمثري', 'فواكه'], complements: ['yogurt', 'juice'] },
  { key: 'spices', terms: ['بهارات', 'توابل', 'فلفل اسود', 'كمون', 'بابريكا', 'قرفه', 'هيل', 'كركم'], complements: ['rice', 'meat', 'chicken'] },
  { key: 'soap', terms: ['صابون'], complements: ['tissue'] },
  { key: 'shampoo', terms: ['شامبو', 'بلسم'], complements: ['soap'] },
  { key: 'toothpaste', terms: ['معجون اسنان', 'فرشه اسنان'], complements: [] },
  { key: 'detergent', terms: ['مسحوق غسيل', 'منظف', 'كلور', 'سائل غسيل', 'معطر جو'], complements: [] },
  { key: 'tissue', terms: ['مناديل', 'محارم', 'مناديل ورقيه'], complements: ['soap'] },
  { key: 'diaper', terms: ['حفاضات', 'بامبرز'], complements: ['tissue', 'soap'] },
];

const FAMILY_BY_KEY = new Map(FAMILIES.map((f) => [f.key, f]));

function textMatchesFamily(text: string, family: Family): boolean {
  const normalized = ` ${normalize(text)} `;
  const toks = tokensOf(text);
  return family.terms.some((term) => {
    const t = normalize(term);
    if (t.includes(' ')) return normalized.includes(` ${t} `) || normalized.includes(t);
    return toks.some((tok) => tok === t || tok.startsWith(t) || t.startsWith(tok) && tok.length >= 3);
  });
}

/** Detect the product kind: name first (most specific), then category. */
export function detectProductFamily(name: string, categoryText = ''): string | null {
  for (const family of FAMILIES) {
    if (textMatchesFamily(name, family)) return family.key;
  }
  for (const family of FAMILIES) {
    if (categoryText && textMatchesFamily(categoryText, family)) return family.key;
  }
  return null;
}

const STOP_TOKENS = new Set([
  'ج', 'جم', 'جرام', 'كجم', 'كيلو', 'مل', 'لتر', 'قطعه', 'قطع', 'عبوه', 'علبة', 'علبه',
  'كيس', 'برطمان', 'زجاجه', 'طازج', 'مستورد', 'بلدي', 'فاخر', 'مميز', 'جديد', 'عرض',
  'بالشوكولاته', 'بالحليب', 'باللبن', 'بالفراوله', 'بالفانيليا', 'بالمكسرات', 'ساده',
]);

function meaningfulTokens(name: string, brand?: string | null): Set<string> {
  const brandTokens = new Set(tokensOf(brand || ''));
  return new Set(
    tokensOf(name).filter(
      (t) => t.length >= 3 && !/^\d+$/.test(t) && !STOP_TOKENS.has(t) && !brandTokens.has(t)
    )
  );
}

function candidatePrice(c: RecommendationCandidate): number {
  const base = Number(c.base_price || 0);
  const sale = c.sale_price !== null && c.sale_price !== undefined ? Number(c.sale_price) : null;
  return sale !== null && sale > 0 && sale < base ? sale : base;
}

function dedupe(candidates: RecommendationCandidate[]): RecommendationCandidate[] {
  const seen = new Set<string>();
  return candidates.filter((c) => {
    const key = c.master_product_id
      ? `m:${c.master_product_id}`
      : `n:${normalize(String(c.name_ar || ''))}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

export function pickCheaperAlternatives(
  product: RecommendationProduct,
  pool: RecommendationCandidate[],
  limit = 8
): RecommendationCandidate[] {
  const price = Number(product.effective_price || 0);
  if (!(price > 0)) return [];
  const productFamily = detectProductFamily(
    product.name_ar,
    `${product.category_name || ''} ${product.category_path || ''}`
  );
  const productTokens = meaningfulTokens(product.name_ar, product.brand);

  const scored = pool
    .filter((c) => c.id !== product.id)
    .filter((c) => !product.master_product_id || c.master_product_id !== product.master_product_id)
    .map((c) => {
      const cPrice = candidatePrice(c);
      const ratio = cPrice / price;
      // Cheaper, but comparable: not a tiny single piece vs a family pack.
      if (!(cPrice > 0) || cPrice >= price || ratio < 0.3) return null;

      const sameLeaf = Boolean(product.category_id && c.category_id === product.category_id);
      const sibling = Boolean(
        product.category_parent_id &&
          c.category_parent_id &&
          c.category_parent_id === product.category_parent_id
      );
      if (!sameLeaf && !sibling) return null;

      const cFamily = detectProductFamily(
        String(c.name_ar || ''),
        `${c.category_name || ''} ${c.category_path || ''}`
      );
      const sameFamily = Boolean(productFamily && cFamily === productFamily);
      const cTokens = meaningfulTokens(String(c.name_ar || ''), c.brand);
      const overlap = [...productTokens].filter((t) => cTokens.has(t)).length;

      if (productFamily) {
        // Known kind: only the same kind counts (cookies != wafer/biscuit).
        if (!sameFamily) return null;
      } else if (!sameLeaf || overlap === 0 || ratio < 0.5) {
        // Unknown kind: demand same leaf subcategory + a shared name word
        // + a close price before calling it an alternative.
        return null;
      }

      const score =
        (sameFamily ? 50 : 0) +
        (sameLeaf ? 30 : 15) +
        overlap * 10 +
        ratio * 20 +
        (c.is_offer ? 2 : 0);
      return { c, score, cPrice };
    })
    .filter(Boolean) as Array<{ c: RecommendationCandidate; score: number; cPrice: number }>;

  scored.sort((a, b) => b.score - a.score || b.cPrice - a.cPrice);
  return dedupe(scored.map((s) => s.c)).slice(0, limit);
}

export function pickComplementaryProducts(
  product: RecommendationProduct,
  pool: RecommendationCandidate[],
  limit = 8
): RecommendationCandidate[] {
  const productFamily = detectProductFamily(
    product.name_ar,
    `${product.category_name || ''} ${product.category_path || ''}`
  );
  if (!productFamily) return [];
  const complementKeys = FAMILY_BY_KEY.get(productFamily)?.complements || [];
  if (!complementKeys.length) return [];

  const scored = pool
    .filter((c) => c.id !== product.id)
    .filter((c) => !product.master_product_id || c.master_product_id !== product.master_product_id)
    .map((c) => {
      const cFamily = detectProductFamily(
        String(c.name_ar || ''),
        `${c.category_name || ''} ${c.category_path || ''}`
      );
      if (!cFamily || cFamily === productFamily) return null;
      const priority = complementKeys.indexOf(cFamily);
      if (priority === -1) return null;
      return { c, priority };
    })
    .filter(Boolean) as Array<{ c: RecommendationCandidate; priority: number }>;

  scored.sort(
    (a, b) =>
      a.priority - b.priority ||
      Number(b.c.is_offer || 0) - Number(a.c.is_offer || 0) ||
      Number(b.c.purchase_count || 0) - Number(a.c.purchase_count || 0)
  );
  return dedupe(scored.map((s) => s.c)).slice(0, limit);
}
