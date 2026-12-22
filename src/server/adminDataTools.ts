import type { Express } from 'express';
import * as XLSX from 'xlsx';
import { db, recordAuditLog } from './db.ts';
import { requireAuth, requireRole } from './auth.ts';

// Export / import / clear tools for every admin page (super_admin only).
// Each admin tab maps to the tables that page owns. Sensitive columns
// (passwords, tokens, secrets, hashes, OTPs) are never exported or imported,
// and account/role/session tables are never cleared.

type SectionDef = {
  labelAr: string;
  tables: Array<[table: string, sheetAr: string]>;
  // Tables the clear button may delete. Export/import cover `tables`, but
  // clearing a page must never delete master/reference data that merely
  // appears on it (merchants on the orders page, providers/catalog on the
  // services page, wallets/coupons on the finance page, ...). Deleting
  // merchants once cascade-deleted every store product and media row.
  clearTables?: string[];
};

export const ADMIN_DATA_SECTIONS: Record<string, SectionDef> = {
  overview: { labelAr: 'لوحة المؤشرات', tables: [['admin_alerts', 'التنبيهات'], ['admin_tasks', 'المهام'], ['admin_alert_settings', 'إعدادات التنبيهات'], ['admin_task_events', 'أحداث المهام']] },
  main_categories: { labelAr: 'الأقسام الرئيسية', tables: [['platform_main_categories', 'الأقسام الرئيسية'], ['main_category_merchant_links', 'ربط المتاجر'], ['main_category_product_links', 'ربط المنتجات'], ['main_category_internal_links', 'الروابط الداخلية']] },
  master_catalog: { labelAr: 'الكتالوج المركزي', tables: [['master_products', 'المنتجات المركزية'], ['product_matching_requests', 'طلبات المطابقة'], ['catalog_merge_audit', 'سجل الدمج']] },
  catalog: { labelAr: 'منتجات المتاجر والأقسام', clearTables: ['categories', 'products', 'product_images', 'product_attributes', 'product_deals'], tables: [['categories', 'الأقسام'], ['products', 'المنتجات'], ['product_images', 'صور المنتجات'], ['product_attributes', 'خصائص المنتجات'], ['product_deals', 'عروض المنتجات'], ['storefront_banners', 'البانرات'], ['store_notification_throttle', 'تهدئة إشعارات المتاجر']] },
  rapid_pricing: { labelAr: 'التسعير السريع', tables: [['products', 'المنتجات والأسعار']] },
  recipes: { labelAr: 'الوصفات الذكية', tables: [['recipes', 'الوصفات'], ['recipe_ingredient_groups', 'مجموعات المكونات'], ['recipe_ingredients', 'المكونات'], ['recipe_ingredient_products', 'منتجات المكونات'], ['recipe_steps', 'خطوات التحضير']] },
  rewards: { labelAr: 'المكافآت افتّحها', tables: [['rewards_settings', 'الإعدادات'], ['reward_boxes', 'الصناديق'], ['reward_prizes', 'الجوائز'], ['reward_box_prizes', 'جوائز الصناديق'], ['reward_campaigns', 'الحملات'], ['customer_reward_accounts', 'حسابات العملاء'], ['customer_rewards', 'جوائز العملاء'], ['reward_key_ledger', 'سجل المفاتيح'], ['reward_box_openings', 'فتح الصناديق'], ['reward_audit_logs', 'سجل التدقيق'], ['radar_challenges', 'تحديات الرادار'], ['radar_settings', 'إعدادات الرادار'], ['scratch_coupon_cards', 'كروت كوبون الخدش'], ['scratch_coupon_settings', 'إعدادات كوبون الخدش']] },
  invoice_design: { labelAr: 'تصميم الفاتورة', tables: [['invoice_design_settings', 'إعدادات الفاتورة']] },
  merchant_onboarding: { labelAr: 'طلبات انضمام التجار', tables: [['merchant_onboarding_applications', 'طلبات الانضمام'], ['merchant_onboarding_documents', 'المستندات'], ['merchant_onboarding_history', 'السجل']] },
  orders: { labelAr: 'الطلبات', clearTables: ['orders', 'order_stores', 'order_dispatch_attempts', 'order_chat_messages', 'order_offer_migrations'], tables: [['orders', 'الطلبات'], ['order_stores', 'متاجر الطلب'], ['deliveries', 'التوصيلات'], ['order_dispatch_attempts', 'محاولات الإسناد'], ['order_chat_messages', 'شات الطلبات'], ['merchants', 'المتاجر'], ['merchant_staff_members', 'موظفو المتاجر'], ['merchant_branding_media', 'وسائط المتاجر'], ['order_offer_migrations', 'سجل ترحيل العروض']] },
  store_reviews: { labelAr: 'تقييمات المتاجر', tables: [['store_reviews', 'التقييمات'], ['review_reports', 'بلاغات التقييمات'], ['store_review_settings', 'الإعدادات'], ['product_reviews', 'تقييمات المنتجات']] },
  rides_management: { labelAr: 'المشاوير', clearTables: ['trips', 'trip_chat_messages', 'ride_offers', 'ride_status_history', 'ride_fare_snapshots', 'ride_location_logs', 'ride_disputes', 'travel_bookings'], tables: [['trips', 'المشاوير'], ['trip_chat_messages', 'شات المشاوير'], ['ride_offers', 'عروض المشاوير'], ['ride_status_history', 'سجل الحالة'], ['ride_fare_snapshots', 'لقطات الأجرة'], ['ride_vehicle_types', 'أنواع المركبات'], ['ride_fare_settings', 'إعدادات الأجرة'], ['ride_fare_history', 'سجل الأجرة'], ['ride_location_logs', 'سجل المواقع'], ['ride_disputes', 'نزاعات المشاوير'], ['travel_trips', 'رحلات السفر'], ['travel_bookings', 'حجوزات السفر']] },
  parcels_cargo: { labelAr: 'الطرود والنقل', tables: [['cargo_move_requests', 'طلبات النقل'], ['cargo_move_media', 'وسائط النقل']] },
  home_services: { labelAr: 'خدمات المنزل والصنايعية', clearTables: ['home_service_requests', 'home_service_messages'], tables: [['home_service_categories', 'أقسام الخدمات'], ['service_providers', 'مقدمو الخدمة'], ['service_provider_media', 'وسائط المقدمين'], ['home_service_requests', 'طلبات الخدمة'], ['home_services_catalog', 'كتالوج الخدمات'], ['home_services_settings', 'إعدادات الخدمات'], ['service_provider_services', 'وظائف المقدمين'], ['home_service_messages', 'شات الخدمات'], ['chat_moderation_warnings', 'تحذيرات الشات'], ['banned_phones', 'الهواتف المحظورة'], ['provider_support_messages', 'دعم الصنايعية']] },
  customers: { labelAr: 'العملاء', clearTables: ['customers', 'store_follows', 'customer_carts'], tables: [['customers', 'العملاء'], ['store_follows', 'متابعة المتاجر'], ['customer_carts', 'سلال العملاء'], ['abandoned_cart_settings', 'إعدادات السلة المتروكة']] },
  captains: { labelAr: 'الكباتن', tables: [['captains', 'الكباتن'], ['captain_documents', 'المستندات'], ['captain_ratings', 'التقييمات'], ['captain_wallet_chat_messages', 'شات المحفظة'], ['captain_wallet_transactions', 'معاملات المحفظة']] },
  market: { labelAr: 'السوق', tables: [['market_listings', 'إعلانات السوق']] },
  support: { labelAr: 'التواصل والدعم والشاتات', tables: [['support_tickets', 'تذاكر الدعم'], ['support_messages', 'رسائل الشات'], ['complaints', 'الشكاوى']] },
  auto_chat: { labelAr: 'رسائل الشات التلقائية', tables: [['admin_auto_chat_config', 'الإعدادات']] },
  notifications: { labelAr: 'الإشعارات والحملات', tables: [['notifications', 'الإشعارات'], ['admin_alerts', 'تنبيهات الإدارة'], ['push_device_tokens', 'أجهزة الإشعارات'], ['admin_alert_settings', 'إعدادات التنبيهات']] },
  whatsapp_alerts: { labelAr: 'إشعارات الواتساب', tables: [['whatsapp_settings', 'الإعدادات'], ['whatsapp_message_logs', 'سجل الرسائل']] },
  pricing: { labelAr: 'التسعير والتوزيع', tables: [['pricing_rules', 'قواعد التسعير'], ['dispatch_config', 'إعدادات التوزيع'], ['commission_settings', 'إعدادات العمولة'], ['financial_model_settings', 'النموذج المالي'], ['payment_settings', 'إعدادات الدفع']] },
  services: { labelAr: 'الخدمات والمناطق', tables: [['service_configs', 'الخدمات'], ['service_zones', 'مناطق التوصيل']] },
  finance: { labelAr: 'الدفتر المالي والمحافظ', clearTables: ['ledger_entries', 'settlements', 'driver_earnings_ledger', 'pos_invoices', 'daily_shift_operations'], tables: [['ledger_entries', 'قيود الدفتر'], ['wallets', 'المحافظ'], ['settlements', 'التسويات'], ['driver_earnings_ledger', 'أرباح الكباتن'], ['pos_invoices', 'فواتير نقاط البيع'], ['coupons', 'الكوبونات'], ['daily_shift_operations', 'سجل عمليات الوردية']] },
  daily_shift: { labelAr: 'سجل عمليات الوردية اليومية', tables: [['daily_shift_operations', 'سجل عمليات الوردية']] },
  cloud_db: { labelAr: 'قاعدة البيانات السحابية', tables: [['audit_logs', 'سجل التدقيق']] },
  governance: { labelAr: 'الصلاحيات والشكاوى والتدقيق', tables: [['audit_logs', 'سجل التدقيق'], ['complaints', 'الشكاوى'], ['admin_tasks', 'المهام'], ['admin_task_events', 'أحداث المهام'], ['account_deletion_requests', 'طلبات حذف الحساب']] },
};

const SENSITIVE_COLUMN = /(password|passwd|secret|token|otp|hash|private_key|api_key|session)/i;

const COLUMN_AR: Record<string, string> = {
  id: 'المعرّف', name: 'الاسم', name_ar: 'الاسم بالعربي', name_en: 'الاسم بالإنجليزي',
  full_name: 'الاسم الكامل', email: 'البريد الإلكتروني', phone: 'رقم الهاتف', mobile: 'رقم الجوال',
  status: 'الحالة', created_at: 'تاريخ الإنشاء', updated_at: 'تاريخ التحديث', deleted_at: 'تاريخ الحذف',
  total: 'الإجمالي', total_amount: 'المبلغ الإجمالي', amount: 'المبلغ', price: 'السعر',
  customer_id: 'معرّف العميل', merchant_id: 'معرّف المتجر', captain_id: 'معرّف الكابتن',
  order_id: 'معرّف الطلب', product_id: 'معرّف المنتج', category_id: 'معرّف القسم',
  address: 'العنوان', city: 'المدينة', notes: 'ملاحظات', description: 'الوصف', title: 'العنوان',
  image_url: 'رابط الصورة', is_active: 'مفعّل', is_available: 'متاح', rating: 'التقييم',
  balance: 'الرصيد', currency: 'العملة', payment_method: 'طريقة الدفع', zone_id: 'معرّف المنطقة',
  message: 'الرسالة', message_text: 'نص الرسالة', sender_type: 'نوع المرسل', sender_id: 'معرّف المرسل',
};

function tableExists(table: string): boolean {
  const row = db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name=?").get(table) as any;
  return Boolean(row);
}

function tableColumns(table: string): Array<{ name: string; pk: number; notnull: number; dflt_value: any }> {
  return (db.prepare(`PRAGMA table_info("${table}")`).all() as any[]).filter(
    (c) => !SENSITIVE_COLUMN.test(c.name)
  );
}

function headerFor(column: string): string {
  const ar = COLUMN_AR[column];
  return ar ? `${ar} (${column})` : column;
}

function columnFromHeader(header: string): string {
  const m = /\(([a-zA-Z0-9_]+)\)\s*$/.exec(String(header || '').trim());
  if (m) return m[1];
  const byAr = Object.entries(COLUMN_AR).find(([, ar]) => ar === String(header).trim());
  return byAr ? byAr[0] : String(header || '').trim();
}

// Excel cells cap at 32767 characters; live rows carry base64 receipt/avatar
// images far beyond that, and SheetJS throws on them, killing the whole
// export (and clear, which exports first). Truncate with a visible marker.
const MAX_CELL_CHARS = 32000;
export function cellValue(value: unknown): string | number | boolean {
  if (value === null || value === undefined) return '';
  if (typeof value === 'string') {
    return value.length > MAX_CELL_CHARS
      ? `${value.slice(0, MAX_CELL_CHARS)}…[مقتطع: النص الأصلي ${value.length} حرفًا، أطول من حد خلية إكسل]`
      : value;
  }
  if (typeof value === 'number' || typeof value === 'boolean') return value;
  if (typeof value === 'bigint') return value.toString();
  if (Buffer.isBuffer(value)) return `[بيانات ثنائية ${value.length} بايت]`;
  return String(value);
}

function uniqueSheetName(wb: XLSX.WorkBook, wanted: string): string {
  const clean = wanted.replace(/[\\/?*[\]:]/g, ' ').trim().slice(0, 31) || 'شيت';
  if (!wb.SheetNames.includes(clean)) return clean;
  for (let i = 2; ; i += 1) {
    const suffix = ` ${i}`;
    const candidate = `${clean.slice(0, 31 - suffix.length)}${suffix}`;
    if (!wb.SheetNames.includes(candidate)) return candidate;
  }
}

export function buildWorkbook(section: SectionDef): XLSX.WorkBook {
  const wb = XLSX.utils.book_new();
  const meta: any[][] = [['الصفحة', section.labelAr], ['تاريخ التصدير', new Date().toISOString()], [], ['اسم الشيت', 'الجدول', 'عدد الصفوف']];
  for (const [table, sheetAr] of section.tables) {
    if (!tableExists(table)) continue;
    const cols = tableColumns(table).map((c) => c.name);
    if (!cols.length) continue;
    const rows = db.prepare(`SELECT ${cols.map((c) => `"${c}"`).join(', ')} FROM "${table}"`).all() as any[];
    const aoa = [cols.map(headerFor), ...rows.map((r) => cols.map((c) => cellValue(r[c])))];
    const ws = XLSX.utils.aoa_to_sheet(aoa);
    (ws as any)['!cols'] = cols.map((c) => ({ wch: Math.min(42, Math.max(14, headerFor(c).length + 4)) }));
    const sheetName = uniqueSheetName(wb, sheetAr);
    XLSX.utils.book_append_sheet(wb, ws, sheetName);
    meta.push([sheetName, table, rows.length]);
  }
  const metaWs = XLSX.utils.aoa_to_sheet(meta);
  (metaWs as any)['!cols'] = [{ wch: 28 }, { wch: 34 }, { wch: 16 }];
  XLSX.utils.book_append_sheet(wb, metaWs, 'بيانات الصفحة');
  return wb;
}

export function registerAdminDataToolsRoutes(app: Express): void {
  const guard = [requireAuth, requireRole('super_admin')];

  app.get('/api/admin/data-tools/:section/export.xlsx', ...guard, (req, res) => {
    const section = ADMIN_DATA_SECTIONS[String(req.params.section)];
    if (!section) return res.status(404).json({ error: 'صفحة غير معروفة' });
    let buf: Buffer;
    try {
      const wb = buildWorkbook(section);
      buf = XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }) as Buffer;
    } catch (err: any) {
      console.error('[admin-data-tools] export failed', req.params.section, err);
      return res.status(500).json({ error: `فشل تصدير إكسل لصفحة ${section.labelAr}: ${err?.message || 'خطأ غير معروف'}` });
    }
    try {
      recordAuditLog({
        actor_name: (req as any).auth?.fullName || 'الإدارة العليا',
        actor_role: 'super_admin',
        action: 'admin_data_export',
        entity_type: 'admin_page',
        entity_id: String(req.params.section),
        details: `تصدير إكسل لصفحة ${section.labelAr}`,
      });
    } catch (err) {
      console.error('[admin-data-tools] export audit failed', err);
    }
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename="otlobha-${req.params.section}-${new Date().toISOString().slice(0, 10)}.xlsx"`);
    return res.send(buf);
  });

  // Import: client parses the .xlsx and sends { sheets: { <table>: [ {header: value}, ... ] } }.
  // Rows are upserted by primary key so exported data can be restored.
  app.post('/api/admin/data-tools/:section/import', ...guard, (req, res) => {
    const section = ADMIN_DATA_SECTIONS[String(req.params.section)];
    if (!section) return res.status(404).json({ error: 'صفحة غير معروفة' });
    const sheets = (req.body?.sheets || {}) as Record<string, Array<Record<string, unknown>>>;
    let result: ReturnType<typeof importSectionRows>;
    try {
      result = importSectionRows(section, sheets);
    } catch (err: any) {
      console.error('[admin-data-tools] import failed', req.params.section, err);
      return res.status(500).json({ error: `فشل استيراد إكسل لصفحة ${section.labelAr}: ${err?.message || 'خطأ غير معروف'}` });
    }
    const { imported, failed, perTable } = result;
    try {
      recordAuditLog({
        actor_name: (req as any).auth?.fullName || 'الإدارة العليا',
        actor_role: 'super_admin',
        action: 'admin_data_import',
        entity_type: 'admin_page',
        entity_id: String(req.params.section),
        details: `استيراد إكسل لصفحة ${section.labelAr}: ${imported} صف، فشل ${failed}`,
      });
    } catch (err) {
      console.error('[admin-data-tools] import audit failed', err);
    }
    return res.json({ ok: true, imported, failed, per_table: perTable });
  });

  // Clear: requires the exact confirmation phrase and proof the export was
  // downloaded first (export_ack). Never touches accounts/roles/sessions.
  app.post('/api/admin/data-tools/:section/clear', ...guard, (req, res) => {
    const section = ADMIN_DATA_SECTIONS[String(req.params.section)];
    if (!section) return res.status(404).json({ error: 'صفحة غير معروفة' });
    if (String(req.body?.confirm || '') !== 'مسح البيانات' || req.body?.export_ack !== true) {
      return res.status(400).json({ error: 'لازم تصدّر نسخة إكسل الأول وتكتب «مسح البيانات» للتأكيد' });
    }
    let deleted: Record<string, number>;
    try {
      deleted = clearSectionData(section);
    } catch (err: any) {
      return res.status(500).json({ error: err?.message || 'فشل مسح البيانات' });
    }
    try {
      recordAuditLog({
        actor_name: (req as any).auth?.fullName || 'الإدارة العليا',
        actor_role: 'super_admin',
        action: 'admin_data_clear',
        entity_type: 'admin_page',
        entity_id: String(req.params.section),
        details: `مسح بيانات صفحة ${section.labelAr} بعد تصدير إكسل: ${JSON.stringify(deleted)}`,
      });
    } catch (err) {
      console.error('[admin-data-tools] clear audit failed', err);
    }
    return res.json({ ok: true, deleted });
  });
}

export function importSectionRows(
  section: SectionDef,
  sheets: Record<string, Array<Record<string, unknown>>>
): { imported: number; failed: number; perTable: Record<string, { imported: number; failed: number }> } {
    const allowed = new Map(section.tables.map(([t]) => [t, t]));
    let imported = 0;
    let failed = 0;
    const perTable: Record<string, { imported: number; failed: number }> = {};
    const run = db.transaction(() => {
      for (const [table, rows] of Object.entries(sheets)) {
        if (!allowed.has(table) || !tableExists(table) || !Array.isArray(rows)) continue;
        const cols = tableColumns(table);
        const colNames = new Set(cols.map((c) => c.name));
        const pkCols = cols.filter((c) => c.pk > 0).sort((a, b) => a.pk - b.pk).map((c) => c.name);
        perTable[table] = { imported: 0, failed: 0 };
        for (const raw of rows) {
          const entry: Record<string, unknown> = {};
          for (const [header, value] of Object.entries(raw || {})) {
            const col = columnFromHeader(header);
            if (colNames.has(col) && value !== '' && value !== null && value !== undefined) entry[col] = value;
          }
          const keys = Object.keys(entry);
          if (!keys.length) continue;
          try {
            const placeholders = keys.map(() => '?').join(', ');
            let sql = `INSERT INTO "${table}" (${keys.map((k) => `"${k}"`).join(', ')}) VALUES (${placeholders})`;
            if (pkCols.length && pkCols.every((p) => keys.includes(p))) {
              const updates = keys.filter((k) => !pkCols.includes(k));
              sql += updates.length
                ? ` ON CONFLICT(${pkCols.map((p) => `"${p}"`).join(', ')}) DO UPDATE SET ${updates.map((k) => `"${k}"=excluded."${k}"`).join(', ')}`
                : ` ON CONFLICT(${pkCols.map((p) => `"${p}"`).join(', ')}) DO NOTHING`;
            }
            db.prepare(sql).run(...keys.map((k) => entry[k] as any));
            imported += 1;
            perTable[table].imported += 1;
          } catch {
            failed += 1;
            perTable[table].failed += 1;
          }
        }
      }
    });
    run();
    return { imported, failed, perTable };
}

export function clearSectionData(section: SectionDef): Record<string, number> {
    const sectionTables = new Set(section.tables.map(([t]) => t));
    const clearTables = (section.clearTables || section.tables.map(([t]) => t)).filter((t) =>
      sectionTables.has(t)
    );
    const clearSet = new Set(clearTables);
    const deleted: Record<string, number> = {};
    const allTables = () =>
      (db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'").all() as any[])
        .map((r) => String(r.name));
    const counts = () => {
      const out = new Map<string, number>();
      for (const table of allTables()) {
        out.set(table, Number((db.prepare(`SELECT COUNT(*) AS c FROM "${table}"`).get() as any).c));
      }
      return out;
    };
    // PRAGMA foreign_keys is a no-op inside a transaction, so it must be
    // switched off BEFORE the transaction starts; setting it inside (the
    // old code) left ON DELETE CASCADE live and clearing the orders page
    // cascade-deleted store products, recipe links and merchant media
    // that were never in the export.
    const fkWasOn = Number((db.pragma('foreign_keys', { simple: true }) as any) || 0) === 1;
    db.pragma('foreign_keys = OFF');
    try {
      const before = counts();
      const run = db.transaction(() => {
        for (const table of [...clearTables].reverse()) {
          if (!tableExists(table)) continue;
          const info = db.prepare(`DELETE FROM "${table}"`).run();
          deleted[table] = Number(info.changes || 0);
        }
        // Guard: nothing outside the clear scope may lose rows. Any
        // cascade (or trigger) reaching another table rolls the whole
        // clear back instead of silently destroying unrelated data.
        const after = counts();
        for (const [table, count] of before) {
          if (clearSet.has(table)) continue;
          if ((after.get(table) ?? 0) < count) {
            throw new Error(
              `توقف المسح حماية للبيانات: جدول ${table} خارج نطاق الصفحة كان سيتأثر`
            );
          }
        }
      });
      run();
    } finally {
      db.pragma(`foreign_keys = ${fkWasOn ? 'ON' : 'OFF'}`);
    }
    try {
      db.exec('VACUUM');
    } catch (err) {
      // Rows are already deleted; a failed VACUUM only delays reclaiming
      // space and must not report the clear itself as failed.
      console.error('[admin-data-tools] VACUUM after clear failed', err);
    }
    return deleted;
}
