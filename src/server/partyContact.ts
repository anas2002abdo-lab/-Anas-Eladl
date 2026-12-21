import type { Express } from 'express';
import { db, recordAuditLog } from './db.ts';
import { requireAuth, requirePermission } from './auth.ts';
import { createAndSendNotification } from './pushService.ts';

// Admin phone change for merchants/captains + settlement notifications.
// أنس: الإدارة تقدر تغيّر رقم التاجر أو الكابتن (مش معتمدين على الرقم
// اللي اتحط أول مرة)، ويوصل إشعار لصاحب الرقم إن رقمه اتغيّر، وكمان
// إشعار للتاجر والكابتن عند التسوية إنه تمت التسوية.

export type PartyType = 'merchant' | 'captain';

const money = (n: unknown) => `${Number(n || 0).toFixed(2)} ج.م`;

export function normalizePhone(raw: unknown): string {
  return String(raw ?? '').replace(/[\s()-]/g, '').trim();
}

export function changePartyPhone(partyType: PartyType, partyId: string, rawPhone: unknown) {
  const phone = normalizePhone(rawPhone);
  if (!/^\+?\d{7,15}$/.test(phone)) {
    throw new Error('رقم الهاتف غير صحيح، اكتبه بالأرقام بس');
  }
  const table = partyType === 'merchant' ? 'merchants' : 'captains';
  const existing = db.prepare(`SELECT * FROM ${table} WHERE id = ?`).get(partyId) as any;
  if (!existing) throw new Error(partyType === 'merchant' ? 'التاجر غير موجود' : 'الكابتن غير موجود');
  const oldPhone = String(existing.phone || '');
  if (oldPhone === phone) throw new Error('ده نفس الرقم الحالي');
  const conflict = db
    .prepare(`SELECT id FROM ${table} WHERE phone = ? AND id != ?`)
    .get(phone, partyId) as any;
  if (conflict) throw new Error('الرقم ده مستخدم بالفعل لحساب تاني');
  if (partyType === 'merchant') {
    // Keep WhatsApp in sync when it was the same as the old phone (or empty),
    // so order notifications keep reaching the merchant on the new number.
    const wa = String(existing.whatsapp_phone || '');
    const nextWa = !wa || wa === oldPhone ? phone : wa;
    db.prepare('UPDATE merchants SET phone = ?, whatsapp_phone = ? WHERE id = ?').run(phone, nextWa, partyId);
  } else {
    db.prepare('UPDATE captains SET phone = ? WHERE id = ?').run(phone, partyId);
  }
  return {
    party_type: partyType,
    party_id: partyId,
    name: String(existing.business_name_ar || existing.full_name || ''),
    old_phone: oldPhone,
    new_phone: phone,
  };
}

export async function notifyPartyPhoneChanged(change: ReturnType<typeof changePartyPhone>): Promise<void> {
  await createAndSendNotification({
    targetApp: change.party_type,
    recipientId: change.party_id,
    category: 'operational',
    titleAr: 'تم تغيير رقم هاتفك 📱',
    bodyAr: `إدارة اطلبها غيّرت رقم هاتفك المسجل عندنا إلى ${change.new_phone}. لو ده مش بطلبك، كلّم الإدارة فورًا.`,
    deepLink: 'notifications',
    sentBy: 'الإدارة',
  });
}

export async function notifyPartySettlement(operation: any): Promise<void> {
  const partyType = String(operation?.party_type || '');
  if (partyType !== 'merchant' && partyType !== 'captain' && partyType !== 'service_provider') return;
  const net = Number(operation.cash_amount || 0) + Number(operation.network_amount || 0);
  const body =
    partyType === 'service_provider'
      ? `تمت تسوية حسابك: ${operation.orders_count} خدمة، إجمالي ${money(operation.gross_amount)}، وعمولة المنصة ${money(operation.commission_amount)}.`
      : partyType === 'merchant'
      ? `تمت تسوية حسابك: ${operation.orders_count} طلب، مبيعات ${money(operation.gross_amount)}، عمولة المنصة ${money(operation.commission_amount)}، وصافي مستحقاتك ${money(net)}. شوف التفاصيل في «حساباتي».`
      : `تمت تسوية حسابك: ${operation.orders_count} طلب، إجمالي ${money(operation.gross_amount)}، عمولة المنصة ${money(operation.commission_amount)}، كاش ${money(operation.cash_amount)} وشبكة ${money(operation.network_amount)}.`;
  await createAndSendNotification({
    targetApp: partyType === 'service_provider' ? 'merchant' : (partyType as PartyType),
    recipientId: String(operation.party_id),
    category: 'operational',
    titleAr: 'تمت التسوية ✅',
    bodyAr: body,
    deepLink: partyType === 'merchant' ? 'finance' : partyType === 'service_provider' ? 'service_provider_requests' : 'wallet',
    sentBy: 'الإدارة',
  });
}

export function registerPartyContactRoutes(app: Express): void {
  const handler = (partyType: PartyType) => async (req: any, res: any) => {
    try {
      const change = changePartyPhone(partyType, String(req.params.id || ''), req.body?.phone);
      try {
        recordAuditLog({
          actor_name: req.auth?.fullName || 'الإدارة',
          actor_role: req.auth?.role || '',
          action: partyType === 'merchant' ? 'MERCHANT_PHONE_CHANGED' : 'CAPTAIN_PHONE_CHANGED',
          entity_type: partyType === 'merchant' ? 'merchants' : 'captains',
          entity_id: change.party_id,
          details: `تغيير رقم ${partyType === 'merchant' ? 'التاجر' : 'الكابتن'} ${change.name} من ${change.old_phone} إلى ${change.new_phone}`,
        });
      } catch (err) {
        console.error('[party-contact] audit failed', err);
      }
      // Notify the owner on his app; a push failure must not undo the change.
      notifyPartyPhoneChanged(change).catch((err) =>
        console.error('[party-contact] phone-change notification failed', err)
      );
      return res.json({ ok: true, ...change });
    } catch (err: any) {
      return res.status(400).json({ error: err?.message || 'فشل تغيير الرقم' });
    }
  };

  app.patch(
    '/api/admin/merchants/:id/phone',
    requireAuth,
    requirePermission('merchants.verify'),
    handler('merchant')
  );
  app.patch(
    '/api/admin/captains/:id/phone',
    requireAuth,
    requirePermission('captains.review'),
    handler('captain')
  );
}
