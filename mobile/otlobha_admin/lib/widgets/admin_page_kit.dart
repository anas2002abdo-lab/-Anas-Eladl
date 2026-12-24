import 'package:flutter/material.dart';
import '../core/admin_theme.dart';
import 'admin_ui.dart';

/// مكوّنات موحّدة لكل صفحات تطبيق الإدارة (إعادة البناء صفحة صفحة):
/// هيدر أحمر بشعار «اطلبها»، عناوين أقسام، كروت مؤشرات، بحث وفلترة،
/// كروت صفوف، ولوحة تعديل سفلية — كلها بألوان المنصة وليلي/نهاري.

Map<String, dynamic> asMap(dynamic v) =>
    v is Map ? Map<String, dynamic>.from(v) : <String, dynamic>{};

List<Map<String, dynamic>> asMapList(dynamic v) => v is List
    ? v.whereType<Map>().map((e) => Map<String, dynamic>.from(e)).toList()
    : <Map<String, dynamic>>[];

double numVal(dynamic v) => double.tryParse('${v ?? 0}') ?? 0;
int intVal(dynamic v) => int.tryParse('${v ?? 0}') ?? numVal(v).round();
String strVal(dynamic v, [String fallback = '']) {
  final s = '${v ?? ''}'.trim();
  return s.isEmpty ? fallback : s;
}

bool boolVal(dynamic v) => v == true || v == 1 || v == '1' || v == 'true';

/// وجهة الإشعار: كل إشعار يفتح صفحته بالظبط.
String adminDeepLinkTarget(String deepLink) {
  final link = deepLink.trim().toLowerCase();
  if (link.isEmpty) return 'alerts';
  if (link.startsWith('order:') || link == 'orders') return 'orders';
  if (link.startsWith('task:') || link == 'tasks') return 'tasks';
  if (link.startsWith('rides:') || link.startsWith('trip:') || link == 'trip' || link == 'ride_offer') return 'rides';
  const known = <String, String>{
    'alerts': 'alerts',
    'notifications': 'alerts',
    'support': 'support',
    'finance': 'finance',
    'fleet': 'captains',
    'captains': 'captains',
    'merchants': 'merchants',
    'daily_shift': 'daily_shift',
    'shift': 'daily_shift',
    'rewards': 'rewards',
    'gift': 'rewards',
    'radar': 'rewards',
    'whatsapp': 'whatsapp',
    'storefront': 'storefront',
    'banners': 'storefront',
    'craftsman_support': 'craftsman_support',
    'provider_support': 'craftsman_support',
    'services': 'services_craftsmen',
    'rides': 'rides',
    'parcels': 'parcels',
    'customers': 'customers',
    'catalog': 'central_catalog',
    'products': 'merchant_products',
    'recipes': 'smart_recipes',
    'pricing': 'pricing_finance',
    'zones': 'services_zones',
    'governance': 'governance',
    'dashboard': 'dashboard',
    'home': 'dashboard',
  };
  return known[link] ?? 'alerts';
}

/// هيدر الصفحة: أحمر المنصة + الشعار + العنوان + وصف قصير + إجراءات.
class AdminPageHeader extends StatelessWidget {
  final String title;
  final String subtitle;
  final IconData icon;
  final List<Widget> actions;

  const AdminPageHeader({
    super.key,
    required this.title,
    required this.subtitle,
    required this.icon,
    this.actions = const [],
  });

  @override
  Widget build(BuildContext context) {
    return Container(
      decoration: BoxDecoration(
        gradient: const LinearGradient(
          colors: [AdminPalette.brandRed, AdminPalette.brandRedDeep],
          begin: Alignment.topRight,
          end: Alignment.bottomLeft,
        ),
        borderRadius: BorderRadius.circular(20),
        boxShadow: [
          BoxShadow(
            color: AdminPalette.brandRed.withValues(alpha: 0.28),
            blurRadius: 16,
            offset: const Offset(0, 8),
          ),
        ],
      ),
      padding: const EdgeInsets.all(16),
      child: Row(
        children: [
          Container(
            width: 52,
            height: 52,
            decoration: BoxDecoration(
              color: Colors.white.withValues(alpha: 0.94),
              shape: BoxShape.circle,
              border: Border.all(color: AdminPalette.brandYellow, width: 2),
            ),
            child: ClipOval(
              child: Image.asset(
                'assets/images/otlobha_logo.jpg',
                fit: BoxFit.cover,
                errorBuilder: (_, __, ___) =>
                    const Icon(Icons.delivery_dining_rounded, color: AdminPalette.brandRed, size: 28),
              ),
            ),
          ),
          const SizedBox(width: 12),
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Row(
                  children: [
                    Icon(icon, color: AdminPalette.brandYellow, size: 19),
                    const SizedBox(width: 6),
                    Expanded(
                      child: Text(
                        title,
                        maxLines: 1,
                        overflow: TextOverflow.ellipsis,
                        style: const TextStyle(
                          color: Colors.white,
                          fontSize: 17,
                          fontWeight: FontWeight.w900,
                        ),
                      ),
                    ),
                  ],
                ),
                const SizedBox(height: 3),
                Text(
                  subtitle,
                  maxLines: 2,
                  overflow: TextOverflow.ellipsis,
                  style: TextStyle(
                    color: Colors.white.withValues(alpha: 0.88),
                    fontSize: 12,
                    fontWeight: FontWeight.w600,
                  ),
                ),
                const SizedBox(height: 2),
                const Text(
                  'اطلبها · المنزلة، الدقهلية',
                  style: TextStyle(
                    color: AdminPalette.brandYellow,
                    fontSize: 11,
                    fontWeight: FontWeight.w800,
                  ),
                ),
              ],
            ),
          ),
          ...actions,
        ],
      ),
    );
  }
}

class AdminSectionTitle extends StatelessWidget {
  final String title;
  final IconData icon;
  final Widget? trailing;

  const AdminSectionTitle({super.key, required this.title, required this.icon, this.trailing});

  @override
  Widget build(BuildContext context) {
    final p = AdminPalette.of(context);
    return Padding(
      padding: const EdgeInsets.only(top: 18, bottom: 10),
      child: Row(
        children: [
          Container(
            width: 34,
            height: 34,
            decoration: BoxDecoration(
              color: AdminPalette.brandRed.withValues(alpha: 0.12),
              borderRadius: BorderRadius.circular(10),
            ),
            child: Icon(icon, color: AdminPalette.brandRed, size: 19),
          ),
          const SizedBox(width: 9),
          Expanded(
            child: Text(
              title,
              style: TextStyle(color: p.ink, fontSize: 15.5, fontWeight: FontWeight.w900),
            ),
          ),
          if (trailing != null) trailing!,
        ],
      ),
    );
  }
}

/// كارت مؤشر واحد من مؤشرات الصفحة.
class AdminStatCard extends StatelessWidget {
  final String label;
  final String value;
  final IconData icon;
  final Color color;
  final VoidCallback? onTap;

  const AdminStatCard({
    super.key,
    required this.label,
    required this.value,
    required this.icon,
    this.color = AdminPalette.brandRed,
    this.onTap,
  });

  @override
  Widget build(BuildContext context) {
    final p = AdminPalette.of(context);
    return InkWell(
      onTap: onTap,
      borderRadius: BorderRadius.circular(16),
      child: Container(
        padding: const EdgeInsets.all(13),
        decoration: BoxDecoration(
          color: p.surface,
          borderRadius: BorderRadius.circular(16),
          border: Border.all(color: p.border),
        ),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          mainAxisAlignment: MainAxisAlignment.center,
          children: [
            Container(
              width: 36,
              height: 36,
              decoration: BoxDecoration(
                color: color.withValues(alpha: 0.14),
                borderRadius: BorderRadius.circular(11),
              ),
              child: Icon(icon, color: color, size: 20),
            ),
            const SizedBox(height: 9),
            Text(
              value,
              maxLines: 1,
              overflow: TextOverflow.ellipsis,
              style: TextStyle(color: p.ink, fontSize: 18, fontWeight: FontWeight.w900),
            ),
            const SizedBox(height: 2),
            Text(
              label,
              maxLines: 1,
              overflow: TextOverflow.ellipsis,
              style: TextStyle(color: p.muted, fontSize: 11.5, fontWeight: FontWeight.w700),
            ),
          ],
        ),
      ),
    );
  }
}

/// شبكة مؤشرات: 2 في الصف على الموبايل.
class AdminStatsGrid extends StatelessWidget {
  final List<AdminStatCard> cards;
  const AdminStatsGrid({super.key, required this.cards});

  @override
  Widget build(BuildContext context) {
    if (cards.isEmpty) return const SizedBox.shrink();
    return GridView.builder(
      shrinkWrap: true,
      physics: const NeverScrollableScrollPhysics(),
      itemCount: cards.length,
      gridDelegate: const SliverGridDelegateWithFixedCrossAxisCount(
        crossAxisCount: 2,
        mainAxisSpacing: 10,
        crossAxisSpacing: 10,
        childAspectRatio: 1.55,
      ),
      itemBuilder: (_, i) => cards[i],
    );
  }
}

class AdminSearchField extends StatelessWidget {
  final String hint;
  final ValueChanged<String> onChanged;
  const AdminSearchField({super.key, required this.hint, required this.onChanged});

  @override
  Widget build(BuildContext context) {
    final p = AdminPalette.of(context);
    return TextField(
      onChanged: onChanged,
      style: TextStyle(color: p.ink, fontSize: 14),
      decoration: InputDecoration(
        hintText: hint,
        hintStyle: TextStyle(color: p.muted, fontSize: 13),
        prefixIcon: Icon(Icons.search_rounded, color: p.muted, size: 21),
        filled: true,
        fillColor: p.surface,
        contentPadding: const EdgeInsets.symmetric(horizontal: 14, vertical: 12),
        border: OutlineInputBorder(
          borderRadius: BorderRadius.circular(14),
          borderSide: BorderSide(color: p.border),
        ),
        enabledBorder: OutlineInputBorder(
          borderRadius: BorderRadius.circular(14),
          borderSide: BorderSide(color: p.border),
        ),
        focusedBorder: OutlineInputBorder(
          borderRadius: BorderRadius.circular(14),
          borderSide: const BorderSide(color: AdminPalette.brandRed, width: 1.6),
        ),
      ),
    );
  }
}

/// شرائح فلترة: المفعّلة حمرا.
class AdminFilterChips extends StatelessWidget {
  final List<(String, String)> options; // (key, label)
  final String selected;
  final ValueChanged<String> onSelected;

  const AdminFilterChips({
    super.key,
    required this.options,
    required this.selected,
    required this.onSelected,
  });

  @override
  Widget build(BuildContext context) {
    final p = AdminPalette.of(context);
    return SingleChildScrollView(
      scrollDirection: Axis.horizontal,
      child: Row(
        children: [
          for (final (key, label) in options) ...[
            InkWell(
              onTap: () => onSelected(key),
              borderRadius: BorderRadius.circular(20),
              child: Container(
                padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 8),
                decoration: BoxDecoration(
                  color: selected == key ? AdminPalette.brandRed : p.surface,
                  borderRadius: BorderRadius.circular(20),
                  border: Border.all(
                    color: selected == key ? AdminPalette.brandRed : p.border,
                  ),
                ),
                child: Text(
                  label,
                  style: TextStyle(
                    color: selected == key ? Colors.white : p.ink,
                    fontSize: 12.5,
                    fontWeight: FontWeight.w800,
                  ),
                ),
              ),
            ),
            const SizedBox(width: 8),
          ],
        ],
      ),
    );
  }
}

/// معلومة واحدة في خانة لوحدها جوه الكارت: عنوان صغير وقيمة واضحة،
/// عشان الأرقام ما تدخلش في بعضها في سطر واحد (طلب أنس في الوردية).
class AdminInfoTile {
  final String label;
  final String value;
  final IconData icon;
  final Color color;

  const AdminInfoTile({
    required this.label,
    required this.value,
    required this.icon,
    this.color = AdminPalette.brandAmber,
  });
}

/// شبكة خانات المعلومات: كل معلومة في دايرة/خانة منفصلة.
class AdminInfoTiles extends StatelessWidget {
  final List<AdminInfoTile> tiles;
  const AdminInfoTiles({super.key, required this.tiles});

  @override
  Widget build(BuildContext context) {
    final p = AdminPalette.of(context);
    return LayoutBuilder(
      builder: (context, constraints) {
        final columns = constraints.maxWidth >= 330 ? 3 : 2;
        final tileWidth = (constraints.maxWidth - (columns - 1) * 8) / columns;
        return Wrap(
          spacing: 8,
          runSpacing: 8,
          children: [
            for (final tile in tiles)
              SizedBox(
                width: tileWidth,
                child: Container(
                  padding: const EdgeInsets.symmetric(horizontal: 9, vertical: 9),
                  decoration: BoxDecoration(
                    color: tile.color.withValues(alpha: 0.10),
                    borderRadius: BorderRadius.circular(14),
                    border: Border.all(color: tile.color.withValues(alpha: 0.28)),
                  ),
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Row(
                        children: [
                          Icon(tile.icon, color: tile.color, size: 15),
                          const SizedBox(width: 4),
                          Expanded(
                            child: Text(
                              tile.label,
                              maxLines: 1,
                              overflow: TextOverflow.ellipsis,
                              style: TextStyle(
                                color: p.muted,
                                fontSize: 10.5,
                                fontWeight: FontWeight.w800,
                              ),
                            ),
                          ),
                        ],
                      ),
                      const SizedBox(height: 4),
                      Text(
                        tile.value,
                        maxLines: 1,
                        overflow: TextOverflow.ellipsis,
                        style: TextStyle(
                          color: p.ink,
                          fontSize: 14.5,
                          fontWeight: FontWeight.w900,
                        ),
                      ),
                    ],
                  ),
                ),
              ),
          ],
        );
      },
    );
  }
}

/// كارت صف: عنوان ووصف وشارة حالة وإجراءات — الضغط يفتح التعديل.
/// لو فيه [tiles] كل معلومة بتظهر في خانة لوحدها تحت العنوان،
/// والإجراءات بتروح في [footer] تحت الخانات عشان ما تزحمش الاسم.
class AdminRowCard extends StatelessWidget {
  final String title;
  final String subtitle;
  final String? badge;
  final Color badgeColor;
  final IconData icon;
  final Widget? trailing;
  final List<AdminInfoTile> tiles;
  final Widget? footer;
  final VoidCallback? onTap;

  const AdminRowCard({
    super.key,
    required this.title,
    required this.subtitle,
    required this.icon,
    this.badge,
    this.badgeColor = AdminPalette.emerald,
    this.trailing,
    this.tiles = const [],
    this.footer,
    this.onTap,
  });

  @override
  Widget build(BuildContext context) {
    final p = AdminPalette.of(context);
    return Padding(
      padding: const EdgeInsets.only(bottom: 10),
      child: InkWell(
        onTap: onTap,
        borderRadius: BorderRadius.circular(16),
        child: Container(
          padding: const EdgeInsets.all(13),
          decoration: BoxDecoration(
            color: p.surface,
            borderRadius: BorderRadius.circular(16),
            border: Border.all(color: p.border),
          ),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              Row(
                children: [
                  Container(
                    width: 44,
                    height: 44,
                    decoration: BoxDecoration(
                      color: AdminPalette.brandYellow.withValues(alpha: 0.18),
                      borderRadius: BorderRadius.circular(13),
                    ),
                    child: Icon(icon, color: AdminPalette.brandAmber, size: 23),
                  ),
                  const SizedBox(width: 11),
                  Expanded(
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Text(
                          title,
                          maxLines: 1,
                          overflow: TextOverflow.ellipsis,
                          style: TextStyle(color: p.ink, fontSize: 14, fontWeight: FontWeight.w900),
                        ),
                        if (subtitle.isNotEmpty) ...[
                          const SizedBox(height: 3),
                          Text(
                            subtitle,
                            maxLines: 2,
                            overflow: TextOverflow.ellipsis,
                            style: TextStyle(color: p.muted, fontSize: 12, height: 1.35),
                          ),
                        ],
                      ],
                    ),
                  ),
                  if (badge != null) ...[
                    const SizedBox(width: 8),
                    StatusPill(text: badge!, color: badgeColor, solid: true),
                  ],
                  if (trailing != null) ...[const SizedBox(width: 4), trailing!],
                ],
              ),
              if (tiles.isNotEmpty) ...[
                const SizedBox(height: 11),
                AdminInfoTiles(tiles: tiles),
              ],
              if (footer != null) ...[
                const SizedBox(height: 11),
                footer!,
              ],
            ],
          ),
        ),
      ),
    );
  }
}

/// حقل في لوحة التعديل.
class AdminEditField {
  final String key;
  final String label;
  final String initial;
  final bool isNumber;
  final bool isSwitch;
  final bool switchInitial;

  const AdminEditField({
    required this.key,
    required this.label,
    this.initial = '',
    this.isNumber = false,
    this.isSwitch = false,
    this.switchInitial = false,
  });
}

/// لوحة تعديل سفلية: تعديل وحفظ من التطبيق نفسه من غير متصفح.
/// ترجع خريطة القيم أو null لو اتلغت.
Future<Map<String, dynamic>?> showAdminEditSheet(
  BuildContext context, {
  required String title,
  required List<AdminEditField> fields,
  String saveLabel = 'حفظ التعديل',
}) {
  final controllers = <String, TextEditingController>{
    for (final f in fields)
      if (!f.isSwitch) f.key: TextEditingController(text: f.initial),
  };
  final switches = <String, bool>{
    for (final f in fields)
      if (f.isSwitch) f.key: f.switchInitial,
  };
  return showModalBottomSheet<Map<String, dynamic>>(
    context: context,
    isScrollControlled: true,
    backgroundColor: Colors.transparent,
    builder: (ctx) {
      final p = AdminPalette.of(ctx);
      return StatefulBuilder(
        builder: (ctx, setSheetState) => Container(
          decoration: BoxDecoration(
            color: p.surface,
            borderRadius: const BorderRadius.vertical(top: Radius.circular(24)),
          ),
          padding: EdgeInsets.fromLTRB(
            18,
            14,
            18,
            18 + MediaQuery.of(ctx).viewInsets.bottom,
          ),
          child: SingleChildScrollView(
            child: Column(
              mainAxisSize: MainAxisSize.min,
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                Center(
                  child: Container(
                    width: 44,
                    height: 5,
                    decoration: BoxDecoration(
                      color: p.border,
                      borderRadius: BorderRadius.circular(4),
                    ),
                  ),
                ),
                const SizedBox(height: 14),
                Text(
                  title,
                  style: TextStyle(color: p.ink, fontSize: 16.5, fontWeight: FontWeight.w900),
                ),
                const SizedBox(height: 14),
                for (final f in fields) ...[
                  if (f.isSwitch)
                    SwitchListTile(
                      contentPadding: EdgeInsets.zero,
                      title: Text(
                        f.label,
                        style: TextStyle(color: p.ink, fontSize: 14, fontWeight: FontWeight.w800),
                      ),
                      value: switches[f.key] ?? false,
                      activeThumbColor: AdminPalette.brandRed,
                      onChanged: (v) => setSheetState(() => switches[f.key] = v),
                    )
                  else
                    TextField(
                      controller: controllers[f.key],
                      keyboardType: f.isNumber
                          ? const TextInputType.numberWithOptions(decimal: true)
                          : TextInputType.text,
                      style: TextStyle(color: p.ink, fontSize: 14),
                      decoration: InputDecoration(
                        labelText: f.label,
                        labelStyle: TextStyle(color: p.muted, fontSize: 13),
                        filled: true,
                        fillColor: p.surfaceAlt,
                        border: OutlineInputBorder(
                          borderRadius: BorderRadius.circular(13),
                          borderSide: BorderSide(color: p.border),
                        ),
                        enabledBorder: OutlineInputBorder(
                          borderRadius: BorderRadius.circular(13),
                          borderSide: BorderSide(color: p.border),
                        ),
                        focusedBorder: OutlineInputBorder(
                          borderRadius: BorderRadius.circular(13),
                          borderSide: const BorderSide(color: AdminPalette.brandRed, width: 1.6),
                        ),
                      ),
                    ),
                  const SizedBox(height: 12),
                ],
                const SizedBox(height: 4),
                Row(
                  children: [
                    Expanded(
                      child: OutlinedButton(
                        onPressed: () => Navigator.pop(ctx),
                        style: OutlinedButton.styleFrom(
                          foregroundColor: p.ink,
                          side: BorderSide(color: p.border),
                          padding: const EdgeInsets.symmetric(vertical: 14),
                          shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(13)),
                        ),
                        child: const Text('إلغاء', style: TextStyle(fontWeight: FontWeight.w800)),
                      ),
                    ),
                    const SizedBox(width: 10),
                    Expanded(
                      flex: 2,
                      child: FilledButton(
                        onPressed: () {
                          final result = <String, dynamic>{};
                          for (final f in fields) {
                            if (f.isSwitch) {
                              result[f.key] = switches[f.key] ?? false;
                            } else if (f.isNumber) {
                              result[f.key] =
                                  double.tryParse(controllers[f.key]!.text.trim()) ?? 0;
                            } else {
                              result[f.key] = controllers[f.key]!.text.trim();
                            }
                          }
                          Navigator.pop(ctx, result);
                        },
                        style: FilledButton.styleFrom(
                          backgroundColor: AdminPalette.brandRed,
                          foregroundColor: Colors.white,
                          padding: const EdgeInsets.symmetric(vertical: 14),
                          shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(13)),
                        ),
                        child: Text(saveLabel, style: const TextStyle(fontWeight: FontWeight.w900)),
                      ),
                    ),
                  ],
                ),
              ],
            ),
          ),
        ),
      );
    },
  );
}

/// تأكيد قبل أي إجراء مهم (تسوية، حذف، إيقاف).
Future<bool> confirmAdminAction(
  BuildContext context, {
  required String title,
  required String message,
  String confirmLabel = 'تأكيد',
  bool danger = false,
}) async {
  final p = AdminPalette.of(context);
  final result = await showDialog<bool>(
    context: context,
    builder: (ctx) => AlertDialog(
      backgroundColor: p.surface,
      shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(18)),
      title: Text(title, style: TextStyle(color: p.ink, fontWeight: FontWeight.w900, fontSize: 16)),
      content: Text(message, style: TextStyle(color: p.muted, height: 1.5)),
      actions: [
        TextButton(
          onPressed: () => Navigator.pop(ctx, false),
          child: Text('إلغاء', style: TextStyle(color: p.ink, fontWeight: FontWeight.w800)),
        ),
        FilledButton(
          onPressed: () => Navigator.pop(ctx, true),
          style: FilledButton.styleFrom(
            backgroundColor: danger ? AdminPalette.danger : AdminPalette.brandRed,
            foregroundColor: Colors.white,
          ),
          child: Text(confirmLabel, style: const TextStyle(fontWeight: FontWeight.w900)),
        ),
      ],
    ),
  );
  return result == true;
}

/// زرار إجراء أحمر بعرض الصفحة.
class AdminPrimaryButton extends StatelessWidget {
  final String label;
  final IconData icon;
  final VoidCallback? onPressed;
  final bool busy;

  const AdminPrimaryButton({
    super.key,
    required this.label,
    required this.icon,
    required this.onPressed,
    this.busy = false,
  });

  @override
  Widget build(BuildContext context) {
    return FilledButton.icon(
      onPressed: busy ? null : onPressed,
      icon: busy
          ? const SizedBox(
              width: 18,
              height: 18,
              child: CircularProgressIndicator(strokeWidth: 2.4, color: Colors.white),
            )
          : Icon(icon, size: 20),
      label: Text(label, style: const TextStyle(fontWeight: FontWeight.w900, fontSize: 14.5)),
      style: FilledButton.styleFrom(
        backgroundColor: AdminPalette.brandRed,
        foregroundColor: Colors.white,
        padding: const EdgeInsets.symmetric(vertical: 15),
        shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(14)),
      ),
    );
  }
}

/// حالة فارغة موحّدة.
class AdminEmptyNote extends StatelessWidget {
  final String text;
  const AdminEmptyNote({super.key, required this.text});

  @override
  Widget build(BuildContext context) {
    final p = AdminPalette.of(context);
    return Container(
      width: double.infinity,
      padding: const EdgeInsets.symmetric(vertical: 26, horizontal: 16),
      decoration: BoxDecoration(
        color: p.surface,
        borderRadius: BorderRadius.circular(16),
        border: Border.all(color: p.border),
      ),
      child: Column(
        children: [
          Icon(Icons.inbox_rounded, color: p.muted, size: 34),
          const SizedBox(height: 8),
          Text(
            text,
            textAlign: TextAlign.center,
            style: TextStyle(color: p.muted, fontSize: 13, fontWeight: FontWeight.w700),
          ),
        ],
      ),
    );
  }
}
