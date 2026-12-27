import type { Express, Request, Response } from 'express';
import { db, recordAuditLog } from './db.ts';
import { requireAuth, requireRole } from './auth.ts';

// فقاعة تنزيل التطبيق العائمة في موقع العميل (أنس 2026-12-27):
// فقاعة دائرية زي رسائل ماسنجر، ولوحة تحكم ليها في الإدارة تضبط
// الرسالة وفعل الضغط (تثبيت / رابط / ملف) وموعد الظهور والرجوع.
// - الإعدادات في جدول جديد مسجل OPTIONAL في cloudSqlPersistence بنفس
//   نمط جداول السوق: لو PostgreSQL رفض إنشاء الجدول تعيش محليًا
//   والمزامنة تتخطاها بتحذير بدل ما توقّع المنصة.
// - الافتراضي من الكود، لا صف محلي مزروع، عشان نسخة محلية فاضية
//   ما تكتبش فوق نسخة السحابة في أول مزامنة.
// - الملف المرفوع في جدول منفصل: رد الإعدادات العام يفضل خفيفًا
//   على كل زائر، والملف نفسه ينزل من مسار تنزيل مخصص.

export type DownloadBubbleAction = 'install' | 'link' | 'file';

export interface DownloadBubbleSettings {
  is_enabled: boolean;
  message_ar: string;
  action_type: DownloadBubbleAction;
  action_url: string;
  file_name: string;
  has_file: boolean;
  show_delay_seconds: number;
  message_seconds: number;
  reshow_after_days: number;
  side: 'left' | 'right';
}

export const DOWNLOAD_BUBBLE_DEFAULTS: DownloadBubbleSettings = {
  is_enabled: true,
  message_ar: 'نزّل تطبيق اطلبها',
  action_type: 'install',
  action_url: '',
  file_name: '',
  has_file: false,
  show_delay_seconds: 5,
  message_seconds: 6,
  reshow_after_days: 7,
  side: 'left',
};

// حد رفع الملف من لوحة التحكم: ملف التطبيق الكامل أكبر من كده بكتير،
// فمكانه فعل «رابط»؛ الرفع المباشر للملفات الصغيرة بس.
export const DOWNLOAD_BUBBLE_MAX_FILE_BYTES = 8 * 1024 * 1024;

const BUBBLE_ADMIN_ROLES = ['super_admin', 'general_manager', 'operations_manager'];

export function initDownloadBubbleTables(): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS download_bubble_settings (
      id TEXT PRIMARY KEY,
      is_enabled INTEGER NOT NULL DEFAULT 1,
      message_ar TEXT NOT NULL DEFAULT 'نزّل تطبيق اطلبها',
      action_type TEXT NOT NULL DEFAULT 'install',
      action_url TEXT NOT NULL DEFAULT '',
      file_name TEXT NOT NULL DEFAULT '',
      show_delay_seconds INTEGER NOT NULL DEFAULT 5,
      message_seconds INTEGER NOT NULL DEFAULT 6,
      reshow_after_days INTEGER NOT NULL DEFAULT 7,
      side TEXT NOT NULL DEFAULT 'left',
      updated_by TEXT NOT NULL DEFAULT '',
      updated_at TEXT NOT NULL DEFAULT ''
    );
    CREATE TABLE IF NOT EXISTS download_bubble_file (
      id TEXT PRIMARY KEY,
      file_name TEXT NOT NULL DEFAULT '',
      mime_type TEXT NOT NULL DEFAULT 'application/octet-stream',
      data_base64 TEXT NOT NULL DEFAULT '',
      byte_size INTEGER NOT NULL DEFAULT 0,
      updated_at TEXT NOT NULL DEFAULT ''
    );
  `);
}

type Row = Record<string, unknown>;

function clampInt(value: unknown, fallback: number, min: number, max: number): number {
  const n = Math.trunc(Number(value));
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, n));
}

export function getDownloadBubbleSettings(): DownloadBubbleSettings {
  const row = db
    .prepare('SELECT * FROM download_bubble_settings WHERE id = ?')
    .get('default') as Row | undefined;
  const fileRow = db
    .prepare('SELECT file_name, byte_size FROM download_bubble_file WHERE id = ?')
    .get('default') as Row | undefined;
  const hasFile = Boolean(fileRow && Number(fileRow.byte_size || 0) > 0);
  if (!row) {
    return {
      ...DOWNLOAD_BUBBLE_DEFAULTS,
      has_file: hasFile,
      file_name: hasFile ? String(fileRow?.file_name || '') : '',
    };
  }
  const action = String(row.action_type || 'install');
  return {
    is_enabled: Number(row.is_enabled ?? 1) !== 0,
    message_ar: String(row.message_ar || DOWNLOAD_BUBBLE_DEFAULTS.message_ar),
    action_type: action === 'link' || action === 'file' ? action : 'install',
    action_url: String(row.action_url || ''),
    file_name: hasFile ? String(fileRow?.file_name || row.file_name || '') : String(row.file_name || ''),
    has_file: hasFile,
    show_delay_seconds: clampInt(row.show_delay_seconds, 5, 0, 3600),
    message_seconds: clampInt(row.message_seconds, 6, 0, 120),
    reshow_after_days: clampInt(row.reshow_after_days, 7, 0, 365),
    side: String(row.side || 'left') === 'right' ? 'right' : 'left',
  };
}

function isSafeHttpUrl(raw: string): boolean {
  try {
    const url = new URL(raw);
    return url.protocol === 'https:' || url.protocol === 'http:';
  } catch {
    return false;
  }
}

export function registerDownloadBubbleRoutes(app: Express): void {
  // Public: the customer website reads the bubble config as a guest.
  app.get('/api/download-bubble', (_req: Request, res: Response) => {
    res.set('Cache-Control', 'no-store');
    return res.json(getDownloadBubbleSettings());
  });

  // Public file download for action_type=file. The file only ever comes
  // from an admin upload; nothing user-supplied is served from here.
  app.get('/api/download-bubble/file', (_req: Request, res: Response) => {
    const settings = getDownloadBubbleSettings();
    if (!settings.is_enabled || settings.action_type !== 'file' || !settings.has_file) {
      return res.status(404).json({ error: 'الملف غير متاح حاليًا' });
    }
    const row = db
      .prepare('SELECT file_name, mime_type, data_base64 FROM download_bubble_file WHERE id = ?')
      .get('default') as Row | undefined;
    if (!row || !String(row.data_base64 || '')) {
      return res.status(404).json({ error: 'الملف غير متاح حاليًا' });
    }
    const buffer = Buffer.from(String(row.data_base64), 'base64');
    const fileName = String(row.file_name || 'otlobha-download').replace(/["\r\n]/g, '');
    res.set('Content-Type', String(row.mime_type || 'application/octet-stream'));
    res.set('Content-Length', String(buffer.length));
    res.set(
      'Content-Disposition',
      `attachment; filename*=UTF-8''${encodeURIComponent(fileName)}`
    );
    res.set('Cache-Control', 'no-store');
    return res.send(buffer);
  });

  app.put(
    '/api/download-bubble',
    requireAuth,
    requireRole(...BUBBLE_ADMIN_ROLES),
    (req: Request, res: Response) => {
      const auth = req.auth!;
      const body = (req.body || {}) as Row;
      const current = getDownloadBubbleSettings();

      const isEnabled =
        body.is_enabled !== undefined ? Boolean(body.is_enabled) : current.is_enabled;
      const messageAr =
        body.message_ar !== undefined
          ? String(body.message_ar || '').trim().slice(0, 120)
          : current.message_ar;
      if (!messageAr) {
        return res.status(400).json({ error: 'رسالة الفقاعة لا يمكن أن تكون فارغة' });
      }
      const rawAction = body.action_type !== undefined ? String(body.action_type) : current.action_type;
      if (!['install', 'link', 'file'].includes(rawAction)) {
        return res.status(400).json({ error: 'فعل الضغط غير معروف' });
      }
      const actionType = rawAction as DownloadBubbleAction;
      const actionUrl =
        body.action_url !== undefined ? String(body.action_url || '').trim() : current.action_url;
      if (actionType === 'link' && !isSafeHttpUrl(actionUrl)) {
        return res.status(400).json({ error: 'رابط الفقاعة لازم يكون رابطًا صحيحًا يبدأ بـ https' });
      }
      const showDelay = clampInt(body.show_delay_seconds, current.show_delay_seconds, 0, 3600);
      const messageSeconds = clampInt(body.message_seconds, current.message_seconds, 0, 120);
      const reshowDays = clampInt(body.reshow_after_days, current.reshow_after_days, 0, 365);
      const side = body.side !== undefined ? (String(body.side) === 'right' ? 'right' : 'left') : current.side;

      // Optional file upload (base64 data URL from the admin panel).
      let fileName = current.file_name;
      if (body.file_data_url !== undefined && String(body.file_data_url || '').trim()) {
        const dataUrl = String(body.file_data_url).trim();
        const match = /^data:([^;,]+)?(;base64)?,([\s\S]*)$/.exec(dataUrl);
        if (!match || !match[2]) {
          return res.status(400).json({ error: 'صيغة الملف المرفوع غير صالحة' });
        }
        const mimeType = (match[1] || 'application/octet-stream').toLowerCase();
        const base64 = match[3].replace(/\s+/g, '');
        const byteSize = Buffer.byteLength(base64, 'base64');
        if (byteSize === 0 || byteSize > DOWNLOAD_BUBBLE_MAX_FILE_BYTES) {
          return res.status(413).json({
            error: 'حجم الملف يتجاوز 8 ميجابايت؛ للملفات الكبيرة استخدم فعل «رابط» وحط رابط الملف',
          });
        }
        fileName = String(body.file_name || 'otlobha-download').trim().slice(0, 160) || 'otlobha-download';
        db.prepare(
          `INSERT INTO download_bubble_file (id, file_name, mime_type, data_base64, byte_size, updated_at)
           VALUES ('default', ?, ?, ?, ?, ?)
           ON CONFLICT(id) DO UPDATE SET
             file_name = excluded.file_name,
             mime_type = excluded.mime_type,
             data_base64 = excluded.data_base64,
             byte_size = excluded.byte_size,
             updated_at = excluded.updated_at`
        ).run(fileName, mimeType, base64, byteSize, new Date().toISOString());
      }
      if (body.remove_file === true) {
        db.prepare("DELETE FROM download_bubble_file WHERE id = 'default'").run();
        fileName = '';
      }
      if (actionType === 'file' && !getDownloadBubbleSettings().has_file && !fileName) {
        return res.status(400).json({ error: 'ارفع ملفًا أولًا أو اختر فعلًا آخر للفقاعة' });
      }

      db.prepare(
        `INSERT INTO download_bubble_settings
           (id, is_enabled, message_ar, action_type, action_url, file_name,
            show_delay_seconds, message_seconds, reshow_after_days, side, updated_by, updated_at)
         VALUES ('default', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET
           is_enabled = excluded.is_enabled,
           message_ar = excluded.message_ar,
           action_type = excluded.action_type,
           action_url = excluded.action_url,
           file_name = excluded.file_name,
           show_delay_seconds = excluded.show_delay_seconds,
           message_seconds = excluded.message_seconds,
           reshow_after_days = excluded.reshow_after_days,
           side = excluded.side,
           updated_by = excluded.updated_by,
           updated_at = excluded.updated_at`
      ).run(
        isEnabled ? 1 : 0,
        messageAr,
        actionType,
        actionUrl,
        fileName,
        showDelay,
        messageSeconds,
        reshowDays,
        side,
        auth.fullName,
        new Date().toISOString()
      );
      recordAuditLog({
        actor_name: auth.fullName,
        actor_role: auth.role,
        action: 'DOWNLOAD_BUBBLE_SETTINGS_UPDATED',
        entity_type: 'download_bubble_settings',
        entity_id: 'default',
        details: `فقاعة التنزيل ${isEnabled ? 'مفعّلة' : 'موقوفة'}، الرسالة «${messageAr}»، الفعل ${actionType}، الظهور بعد ${showDelay} ثانية، الرجوع بعد القفل ${reshowDays} يوم`,
      });
      return res.json({ ok: true, settings: getDownloadBubbleSettings() });
    }
  );
}
