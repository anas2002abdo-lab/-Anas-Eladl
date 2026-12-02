import 'package:flutter/material.dart';
import '../core/config.dart';

/// Displays the full 10-article Otlobha Merchant Agreement / Rules & Laws inside
/// the Flutter Merchant App (mirroring the Web Merchant Portal agreement).
///
/// When [showAcceptAction] is true (during registration/onboarding), returns
/// `true` if the merchant taps «أوافق على الاتفاقية وأوقّع على العقد», or `false`
/// if dismissed.
Future<bool> showMerchantTermsDialog(
  BuildContext context, {
  bool showAcceptAction = true,
}) async {
  final accepted = await showModalBottomSheet<bool>(
    context: context,
    isScrollControlled: true,
    useSafeArea: true,
    backgroundColor: Colors.transparent,
    builder: (ctx) => _MerchantTermsSheet(showAcceptAction: showAcceptAction),
  );
  return accepted == true;
}

class _MerchantTermsSheet extends StatelessWidget {
  final bool showAcceptAction;

  const _MerchantTermsSheet({required this.showAcceptAction});

  @override
  Widget build(BuildContext context) {
    final maxHeight = MediaQuery.of(context).size.height * 0.88;
    return Directionality(
      textDirection: TextDirection.rtl,
      child: Container(
        constraints: BoxConstraints(maxHeight: maxHeight),
        decoration: const BoxDecoration(
          color: Colors.white,
          borderRadius: BorderRadius.vertical(top: Radius.circular(24)),
        ),
        child: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            // Header
            Container(
              padding: const EdgeInsets.fromLTRB(16, 16, 16, 14),
              decoration: const BoxDecoration(
                color: MerchantAppConfig.brandRed,
                borderRadius: BorderRadius.vertical(top: Radius.circular(24)),
              ),
              child: Row(
                children: [
                  Container(
                    width: 40,
                    height: 40,
                    decoration: BoxDecoration(
                      color: Colors.white.withOpacity(0.16),
                      borderRadius: BorderRadius.circular(12),
                    ),
                    child: const Icon(Icons.gavel_rounded, color: Colors.white, size: 22),
                  ),
                  const SizedBox(width: 10),
                  const Expanded(
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Text(
                          'اتفاقية انضمام التاجر — القواعد والقوانين',
                          style: TextStyle(
                            color: Colors.white,
                            fontSize: 15,
                            fontWeight: FontWeight.w900,
                          ),
                        ),
                        SizedBox(height: 2),
                        Text(
                          'منصة اطلبها للتجارة والخدمات (10 مواد ملزمة)',
                          style: TextStyle(
                            color: Color(0xFFFEE2E2),
                            fontSize: 11.5,
                            fontWeight: FontWeight.w600,
                          ),
                        ),
                      ],
                    ),
                  ),
                  IconButton(
                    onPressed: () => Navigator.pop(context, false),
                    icon: const Icon(Icons.close_rounded, color: Colors.white),
                  ),
                ],
              ),
            ),

            // Body
            Flexible(
              child: SingleChildScrollView(
                padding: const EdgeInsets.fromLTRB(16, 14, 16, 16),
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Container(
                      width: double.infinity,
                      padding: const EdgeInsets.all(12),
                      decoration: BoxDecoration(
                        color: const Color(0xFFFFFBEB),
                        borderRadius: BorderRadius.circular(14),
                        border: Border.all(color: const Color(0xFFFDE68A)),
                      ),
                      child: const Row(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          Icon(Icons.info_outline_rounded, color: Color(0xFFB45309), size: 20),
                          SizedBox(width: 8),
                          Expanded(
                            child: Text(
                              'ملاحظة هامة: لا يتم نشر حساب التاجر أو متجره أو منتجاته على منصة «اطلبها» للعملاء إلا بعد مراجعة البيانات والتراخيص وموافقة الإدارة.',
                              style: TextStyle(
                                fontSize: 12,
                                height: 1.55,
                                fontWeight: FontWeight.w700,
                                color: Color(0xFF78350F),
                              ),
                            ),
                          ),
                        ],
                      ),
                    ),
                    const SizedBox(height: 14),

                    const _ArticleBlock(
                      title: 'المادة الأولى: موضوع الاتفاقية',
                      paragraphs: [
                        'تهدف هذه الاتفاقية إلى تنظيم التعاون بين المنصة والتاجر، بحيث تتيح المنصة للتاجر عرض منتجاته وخدماته من خلال تطبيق «اطلبها»، واستقبال طلبات العملاء وإدارتها من خلال النظام الإلكتروني للمنصة.',
                      ],
                    ),

                    const _ArticleBlock(
                      title: 'المادة الثانية: عمولة المنصة',
                      bullets: [
                        '1. يستحق تطبيق «اطلبها» عمولة بنسبة 5% (خمسة بالمائة) من قيمة كل طلب مكتمل يتم استقباله من خلال المنصة.',
                        '2. تُحسب العمولة على قيمة المنتجات أو الخدمات المباعة، قبل رسوم التوصيل، ما لم يتفق الطرفان كتابةً على خلاف ذلك.',
                        '3. تُستحق العمولة عند اكتمال الطلب وتسليمه للعميل.',
                        '4. لا تُحتسب عمولة على الطلبات الملغاة قبل إتمامها.',
                        '5. في حالة الاسترداد الجزئي، تُسوّى العمولة بما يتناسب مع القيمة النهائية للطلب.',
                        '6. تتم تسوية مستحقات المنصة والتاجر وفق دورة التسوية المتفق عليها بين الطرفين.',
                      ],
                    ),

                    const _ArticleBlock(
                      title: 'المادة الثالثة: التزامات التاجر',
                      lead: 'يلتزم التاجر بما يلي:',
                      bullets: [
                        '1. تقديم منتجات أصلية وسليمة ومطابقة للمواصفات المعلنة.',
                        '2. الالتزام بالأسعار المتفق عليها والمعلنة داخل التطبيق.',
                        '3. تحديث المنتجات والأسعار وتوافرها بصورة مستمرة.',
                        '4. تجهيز الطلبات في الوقت المتفق عليه.',
                        '5. تحمل مسؤولية جودة المنتجات وصلاحيتها وسلامتها.',
                        '6. الالتزام بجميع التراخيص والاشتراطات النظامية الخاصة بنشاطه.',
                        '7. عدم التلاعب بالطلبات أو تسجيل عمليات وهمية أو التحايل على عمولة المنصة.',
                        '8. التعامل باحترافية مع العملاء والمحافظة على سمعة المنصة.',
                      ],
                    ),

                    const _ArticleBlock(
                      title: 'المادة الرابعة: التزامات المنصة',
                      lead: 'تلتزم منصة «اطلبها» بما يلي:',
                      bullets: [
                        '1. توفير مساحة إلكترونية لعرض منتجات التاجر.',
                        '2. إتاحة استقبال الطلبات وإدارتها من خلال التطبيق.',
                        '3. توفير الدعم الفني المتعلق باستخدام المنصة.',
                        '4. عرض بيانات المنتجات والأسعار التي يقدمها التاجر وفق النظام.',
                        '5. إجراء التسويات المالية وفق الاتفاق.',
                        '6. المحافظة على سرية بيانات التاجر وعدم استخدامها خارج نطاق تقديم الخدمة، وفق الأنظمة المعمول بها.',
                      ],
                    ),

                    const _ArticleBlock(
                      title: 'المادة الخامسة: الطلبات والإلغاء والاسترجاع',
                      bullets: [
                        '1. يتحمل التاجر مسؤولية أي خطأ ناتج عن عدم مطابقة المنتج للمواصفات المعلنة.',
                        '2. تُعالج طلبات الإلغاء والاسترجاع وفق سياسة المنصة والأنظمة المعمول بها.',
                        '3. في حالة وجود نقص أو تلف أو خطأ في تجهيز الطلب، يتحمل الطرف المسؤول عن الخطأ التكاليف المترتبة عليه وفق ما يثبت من الواقعة.',
                        '4. لا يجوز تحميل العميل أي رسوم غير معلنة مسبقًا.',
                      ],
                    ),

                    const _ArticleBlock(
                      title: 'المادة السادسة: التسويات المالية',
                      bullets: [
                        '1. يتم إعداد كشف دوري بالطلبات المكتملة وقيمة المبيعات والعمولات المستحقة.',
                        '2. تُخصم عمولة المنصة البالغة 5% من مستحقات التاجر.',
                        '3. يتم تحويل صافي المستحقات للتاجر وفق دورة التسوية المتفق عليها.',
                        '4. يحق لكل طرف مراجعة كشف الحساب والاعتراض على العمليات خلال مدة يتفق عليها الطرفان.',
                      ],
                    ),

                    const _ArticleBlock(
                      title: 'المادة السابعة: مدة الاتفاقية وإنهاؤها',
                      bullets: [
                        '1. تبدأ الاتفاقية من تاريخ توقيعها.',
                        '2. تكون مدة الاتفاقية سنة واحدة، وتتجدد تلقائيًا ما لم يخطر أحد الطرفين الآخر برغبته في عدم التجديد قبل 30 يومًا.',
                        '3. يجوز لأي طرف إنهاء الاتفاقية بإشعار كتابي مسبق مدته 30 يومًا.',
                        '4. يحق للمنصة تعليق حساب التاجر عند وجود مخالفة جسيمة أو احتيال أو تهديد لسلامة العملاء، مع إخطار التاجر وبيان أسباب الإجراء.',
                        '5. لا يعفي إنهاء الاتفاقية أي طرف من الالتزامات المالية السابقة على تاريخ الإنهاء.',
                      ],
                    ),

                    const _ArticleBlock(
                      title: 'المادة الثامنة: السرية وحماية البيانات',
                      paragraphs: [
                        'يلتزم الطرفان بالحفاظ على سرية البيانات التجارية وبيانات العملاء التي يطلعان عليها نتيجة التعاون، وعدم الإفصاح عنها أو استخدامها لغير أغراض تنفيذ الاتفاقية، وفق الأنظمة المعمول بها.',
                      ],
                    ),

                    const _ArticleBlock(
                      title: 'المادة التاسعة: أحكام عامة',
                      bullets: [
                        '1. لا يجوز تعديل أي بند من بنود الاتفاقية إلا بموافقة كتابية من الطرفين.',
                        '2. لا يجوز للتاجر استخدام اسم أو شعار المنصة في إعلانات مستقلة دون موافقة المنصة.',
                        '3. لا تنشئ هذه الاتفاقية علاقة عمل أو شراكة في الملكية بين الطرفين.',
                        '4. تخضع الاتفاقية للأنظمة والقوانين المعمول بها، ويُختص القضاء المختص بالفصل في أي نزاع ينشأ عن تنفيذها أو تفسيرها.',
                      ],
                    ),

                    // Article 10 signature card
                    Container(
                      width: double.infinity,
                      padding: const EdgeInsets.all(14),
                      decoration: BoxDecoration(
                        color: const Color(0xFF0F172A),
                        borderRadius: BorderRadius.circular(14),
                      ),
                      child: const Column(
                        children: [
                          Text(
                            'المادة العاشرة: التوقيعات',
                            style: TextStyle(
                              color: Color(0xFFFCD34D),
                              fontSize: 13.5,
                              fontWeight: FontWeight.w900,
                            ),
                          ),
                          SizedBox(height: 6),
                          Text(
                            'وبمجرد الموافقة فقد وقعت على العقد',
                            textAlign: TextAlign.center,
                            style: TextStyle(
                              color: Colors.white,
                              fontSize: 13,
                              fontWeight: FontWeight.w800,
                            ),
                          ),
                          SizedBox(height: 3),
                          Text(
                            'نتمنى تعاونًا مفيدًا للطرفين',
                            textAlign: TextAlign.center,
                            style: TextStyle(
                              color: Color(0xFFCBD5E1),
                              fontSize: 12,
                            ),
                          ),
                        ],
                      ),
                    ),
                  ],
                ),
              ),
            ),

            // Footer buttons
            Container(
              padding: const EdgeInsets.fromLTRB(16, 12, 16, 16),
              decoration: const BoxDecoration(
                color: Color(0xFFF8FAFC),
                border: Border(top: BorderSide(color: Color(0xFFE2E8F0))),
              ),
              child: Row(
                children: [
                  OutlinedButton(
                    onPressed: () => Navigator.pop(context, false),
                    style: OutlinedButton.styleFrom(
                      foregroundColor: const Color(0xFF334155),
                      side: const BorderSide(color: Color(0xFFCBD5E1)),
                      padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 12),
                      shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(12)),
                    ),
                    child: const Text('إغلاق', style: TextStyle(fontWeight: FontWeight.w800)),
                  ),
                  if (showAcceptAction) ...[
                    const SizedBox(width: 10),
                    Expanded(
                      child: FilledButton.icon(
                        onPressed: () => Navigator.pop(context, true),
                        style: FilledButton.styleFrom(
                          backgroundColor: MerchantAppConfig.brandRed,
                          padding: const EdgeInsets.symmetric(vertical: 12),
                          shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(12)),
                        ),
                        icon: const Icon(Icons.verified_rounded, size: 18),
                        label: const Text(
                          'أوافق على الاتفاقية وأوقّع على العقد',
                          style: TextStyle(fontWeight: FontWeight.w900, fontSize: 12.5),
                        ),
                      ),
                    ),
                  ],
                ],
              ),
            ),
          ],
        ),
      ),
    );
  }
}

class _ArticleBlock extends StatelessWidget {
  final String title;
  final String? lead;
  final List<String> paragraphs;
  final List<String> bullets;

  const _ArticleBlock({
    required this.title,
    this.lead,
    this.paragraphs = const [],
    this.bullets = const [],
  });

  @override
  Widget build(BuildContext context) {
    return Container(
      width: double.infinity,
      margin: const EdgeInsets.only(bottom: 12),
      padding: const EdgeInsets.all(12),
      decoration: BoxDecoration(
        color: const Color(0xFFF8FAFC),
        borderRadius: BorderRadius.circular(14),
        border: Border.all(color: const Color(0xFFE2E8F0)),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Text(
            title,
            style: const TextStyle(
              fontSize: 13.5,
              fontWeight: FontWeight.w900,
              color: Color(0xFF0F172A),
            ),
          ),
          if (lead != null) ...[
            const SizedBox(height: 4),
            Text(
              lead!,
              style: const TextStyle(
                fontSize: 12,
                fontWeight: FontWeight.w700,
                color: Color(0xFF334155),
              ),
            ),
          ],
          for (final p in paragraphs) ...[
            const SizedBox(height: 5),
            Text(
              p,
              style: const TextStyle(
                fontSize: 12,
                height: 1.6,
                color: Color(0xFF334155),
              ),
            ),
          ],
          for (final b in bullets) ...[
            const SizedBox(height: 4),
            Text(
              b,
              style: const TextStyle(
                fontSize: 12,
                height: 1.55,
                color: Color(0xFF334155),
              ),
            ),
          ],
        ],
      ),
    );
  }
}
