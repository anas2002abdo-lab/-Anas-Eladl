export function formatEgyptWhatsappPhone(raw?: string | null): string {
  const digits = String(raw || '').replace(/[^0-9]/g, '');
  if (!digits) return '';
  if (digits.startsWith('0020') && digits.length >= 14) return digits.slice(2);
  if (digits.startsWith('20') && digits.length >= 12) return digits;
  if (digits.startsWith('0') && digits.length === 11) return `2${digits}`;
  if (digits.startsWith('1') && digits.length === 10) return `20${digits}`;
  return digits;
}

export function computeOrderElapsedMinutes(createdAt?: string | null): number {
  if (!createdAt) return 0;
  const s = String(createdAt).trim();
  if (!s) return 0;
  const normalized = s.includes('T') ? s : `${s.replace(' ', 'T')}Z`;
  const parsed = Date.parse(normalized);
  if (!Number.isFinite(parsed)) return 0;
  return Math.max(0, Math.floor((Date.now() - parsed) / 60000));
}

export function formatElapsedArabic(totalMinutes: number): string {
  if (totalMinutes <= 0) return 'أقل من دقيقة';
  if (totalMinutes === 1) return 'دقيقة واحدة';
  if (totalMinutes === 2) return 'دقيقتين';
  if (totalMinutes <= 10) return `${totalMinutes} دقائق`;
  if (totalMinutes < 60) return `${totalMinutes} دقيقة`;
  const hrs = Math.floor(totalMinutes / 60);
  const rem = totalMinutes % 60;
  const hrText =
    hrs === 1 ? 'ساعة' : hrs === 2 ? 'ساعتين' : hrs <= 10 ? `${hrs} ساعات` : `${hrs} ساعة`;
  if (rem === 0) return hrText;
  const remText =
    rem === 1 ? 'دقيقة' : rem === 2 ? 'دقيقتين' : rem <= 10 ? `${rem} دقائق` : `${rem} دقيقة`;
  return `${hrText} و${remText}`;
}

export function buildMerchantWhatsappUrl(params: {
  phone?: string | null;
  orderNumber: string;
  merchantName: string;
  customerName?: string | null;
  prepStatus?: string | null;
  createdAt?: string | null;
}): string | null {
  const formatted = formatEgyptWhatsappPhone(params.phone);
  if (!formatted) return null;
  const orderNum = String(params.orderNumber || '').replace(/^#/, '');
  const elapsedAr = formatElapsedArabic(computeOrderElapsedMinutes(params.createdAt));
  const customerName = String(params.customerName || 'العميل').trim();
  const st = String(params.prepStatus || '');
  const isReady = st === 'ready_for_pickup' || st === 'on_the_way';

  const statusLine = isReady
    ? `الطلب مطلوب من بدري وبقاله ${elapsedAr} حتى الآن، برجاء التأكد من تسليم الطلب للطيار فورًا وموافاتنا بحالة التجهيز.`
    : `الطلب مطلوب من بدري وبقاله ${elapsedAr} حتى الآن ولسه متحضّرش.\nبرجاء سرعة تجهيز الطلب وتأكيد جاهزيته على التطبيق فورًا حتى لا يتأخر على العميل.`;

  const text =
    `السلام عليكم ورحمة الله وبركاته 👋\n` +
    `مع حضرتك إدارة عمليات منصة اطلبها.\n\n` +
    `بخصوص الطلب رقم #${orderNum}\n` +
    `المتجر: ${params.merchantName}\n` +
    `العميل: ${customerName}\n\n` +
    `${statusLine}\n\n` +
    `شكرًا لتعاونكم المستمر مع منصة اطلبها 🙏`;

  return `https://wa.me/${formatted}?text=${encodeURIComponent(text)}`;
}

export function buildCaptainWhatsappUrl(params: {
  phone?: string | null;
  orderNumber: string;
  captainName?: string | null;
  merchantName: string;
  customerName?: string | null;
  zoneName?: string | null;
  status?: string | null;
  createdAt?: string | null;
}): string | null {
  const formatted = formatEgyptWhatsappPhone(params.phone);
  if (!formatted) return null;
  const orderNum = String(params.orderNumber || '').replace(/^#/, '');
  const elapsedAr = formatElapsedArabic(computeOrderElapsedMinutes(params.createdAt));
  const captainName = String(params.captainName || '').trim();
  const greetingName = captainName ? ` يا كابتن ${captainName}` : ' يا كابتن';
  const customerName = String(params.customerName || 'العميل').trim();
  const zoneName = String(params.zoneName || '').trim();
  const st = String(params.status || '');
  const isOnWay = st === 'on_the_way' || st === 'picked_up';

  const statusLine = isOnWay
    ? `الطلب مطلوب من بدري وبقاله ${elapsedAr} حتى الآن ولسه ما وصلش للعميل.\nبرجاء سرعة توصيل الطلب للعميل فورًا وموافاتنا بالوقت المتبقي للوصول الآن.`
    : `الطلب مطلوب من بدري وبقاله ${elapsedAr} حتى الآن ولسه ما تمش استلامه وتوصيله للعميل.\nبرجاء سرعة التوجه للمتجر واستلام الطلب وتوصيله للعميل فورًا وموافاتنا بحالة الطلب الآن.`;

  const text =
    `السلام عليكم${greetingName} 👋\n` +
    `معاك إدارة عمليات منصة اطلبها.\n\n` +
    `بخصوص الطلب رقم #${orderNum}\n` +
    `المتجر: ${params.merchantName}\n` +
    `العميل: ${customerName}${zoneName ? ` (${zoneName})` : ''}\n\n` +
    `${statusLine}\n\n` +
    `بالتوفيق وشكرًا لمجهودك 🙏`;

  return `https://wa.me/${formatted}?text=${encodeURIComponent(text)}`;
}

export function buildMerchantTransferVerifyWhatsappUrl(params: {
  adminPhone?: string | null;
  orderNumber: string;
  merchantName: string;
  customerName?: string | null;
  methodLabel: string;
  totalAmount: number;
  storeSubtotal?: number;
}): string | null {
  const formatted = formatEgyptWhatsappPhone(params.adminPhone);
  if (!formatted) return null;
  const orderNum = String(params.orderNumber || '').replace(/^#/, '');
  const customerName = String(params.customerName || 'العميل').trim();
  const subtotalLine =
    params.storeSubtotal && params.storeSubtotal > 0 && params.storeSubtotal !== params.totalAmount
      ? ` (أصناف متجرنا: ${params.storeSubtotal} ج.م)`
      : '';

  const text =
    `السلام عليكم ورحمة الله وبركاته 👋\n` +
    `مع حضرتك متجر: ${params.merchantName}\n\n` +
    `استفسار وتأكيد تحويل للطلب رقم #${orderNum}\n` +
    `العميل: ${customerName}\n` +
    `طريقة الدفع: ${params.methodLabel}\n` +
    `إجمالي الطلب: ${params.totalAmount} ج.م${subtotalLine}\n\n` +
    `برجاء تأكيد هل التحويل ده صحيح ووصل لحساب المنصة فعلاً ولا لأ قبل ما نبدأ تجهيز الطلب؟\n` +
    `شكرًا لحضراتكم 🙏`;

  return `https://wa.me/${formatted}?text=${encodeURIComponent(text)}`;
}

