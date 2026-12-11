import 'dart:convert';
import 'package:flutter/material.dart';
import '../core/api_client.dart';
import '../core/captain_theme.dart';
import 'register_kyc_screen.dart';

class CaptainProfileScreen extends StatelessWidget {
  final OtlobhaCaptainApi api;
  final Map<String, dynamic> captain;
  final void Function(String captainId) onCaptainSelected;
  final Future<void> Function() onRefresh;
  final VoidCallback onLogout;
  final VoidCallback onDeleteAccount;
  final VoidCallback? onOpenTravelScreen;

  const CaptainProfileScreen({
    super.key,
    required this.api,
    required this.captain,
    required this.onCaptainSelected,
    required this.onRefresh,
    required this.onLogout,
    required this.onDeleteAccount,
    this.onOpenTravelScreen,
  });

  Widget _docPreview(String? imageUrl) {
    if (imageUrl != null && imageUrl.startsWith('data:image')) {
      final idx = imageUrl.indexOf(',');
      if (idx != -1) {
        try {
          return ClipRRect(
            borderRadius: BorderRadius.circular(10),
            child: Image.memory(base64Decode(imageUrl.substring(idx + 1)), width: 52, height: 46, fit: BoxFit.cover),
          );
        } catch (_) {}
      }
    }
    return Container(
      width: 52,
      height: 46,
      decoration: BoxDecoration(
        color: CaptainBrand.crimsonSoft,
        borderRadius: BorderRadius.circular(10),
      ),
      child: const Icon(Icons.description_outlined, color: CaptainBrand.crimson),
    );
  }

  @override
  Widget build(BuildContext context) {
    final docs = (captain['documents'] as List?) ?? [];
    final username = captain['username']?.toString() ?? '';
    final ratingAvg = (captain['rating_avg'] is num) ? (captain['rating_avg'] as num).toDouble() : 5.0;
    final ratingCount = (captain['rating_count'] is num) ? (captain['rating_count'] as num).toInt() : 0;

    return RefreshIndicator(
      color: CaptainBrand.crimson,
      onRefresh: onRefresh,
      child: ListView(
        padding: const EdgeInsets.fromLTRB(16, 12, 16, 28),
        children: [
          // Profile Identity Card
          Container(
            padding: const EdgeInsets.all(18),
            decoration: CaptainBrand.elevatedCard(radius: 24),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Row(
                  children: [
                    Stack(
                      clipBehavior: Clip.none,
                      children: [
                        Container(
                          width: 68,
                          height: 68,
                          padding: const EdgeInsets.all(3),
                          decoration: BoxDecoration(
                            shape: BoxShape.circle,
                            border: Border.all(color: CaptainBrand.crimson, width: 2.5),
                            color: Colors.white,
                          ),
                          child: ClipOval(
                            child: Image.asset('assets/images/otlobha_logo.jpg', fit: BoxFit.contain),
                          ),
                        ),
                        Positioned(
                          bottom: -2,
                          left: -2,
                          child: Container(
                            width: 24,
                            height: 24,
                            decoration: BoxDecoration(
                              color: CaptainBrand.gold,
                              shape: BoxShape.circle,
                              border: Border.all(color: Colors.white, width: 2),
                            ),
                            child: const Icon(Icons.star_rounded, color: Colors.white, size: 14),
                          ),
                        ),
                      ],
                    ),
                    const SizedBox(width: 14),
                    Expanded(
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          Text(
                            '${captain['full_name'] ?? 'كابتن اطلبها'}',
                            style: const TextStyle(fontWeight: FontWeight.w900, fontSize: 17, color: CaptainBrand.ink),
                          ),
                          if (username.isNotEmpty)
                            Text(
                              '@$username',
                              textDirection: TextDirection.ltr,
                              style: const TextStyle(fontSize: 12, fontWeight: FontWeight.w800, color: CaptainBrand.crimson),
                            ),
                          const SizedBox(height: 2),
                          Text(
                            '${captain['phone'] ?? ''} · ${captain['zone_name'] ?? 'المنزلة'}',
                            style: const TextStyle(fontSize: 12, color: CaptainBrand.muted),
                          ),
                        ],
                      ),
                    ),
                  ],
                ),
                const Divider(height: 24, color: CaptainBrand.hairline),
                Row(
                  children: [
                    const Icon(Icons.two_wheeler_rounded, size: 18, color: CaptainBrand.crimson),
                    const SizedBox(width: 8),
                    Expanded(
                      child: Text(
                        'المركبة: ${captain['vehicle_model'] ?? '—'} · اللوحة: ${captain['plate_number'] ?? '—'}',
                        style: const TextStyle(fontSize: 13, fontWeight: FontWeight.w700, color: CaptainBrand.ink),
                      ),
                    ),
                  ],
                ),
                const SizedBox(height: 6),
                Row(
                  children: [
                    const Icon(Icons.verified_user_rounded, size: 18, color: CaptainBrand.onlineGreen),
                    const SizedBox(width: 8),
                    Text(
                      'حالة التوثيق: ${captain['verification_status'] == 'approved' ? 'معتمد ونشط' : captain['verification_status']}',
                      style: const TextStyle(fontSize: 12.5, color: CaptainBrand.onlineGreenDark, fontWeight: FontWeight.w800),
                    ),
                  ],
                ),
                const SizedBox(height: 16),
                Container(
                  padding: const EdgeInsets.symmetric(vertical: 12),
                  decoration: BoxDecoration(
                    color: CaptainBrand.canvas,
                    borderRadius: BorderRadius.circular(16),
                  ),
                  child: Row(
                    mainAxisAlignment: MainAxisAlignment.spaceAround,
                    children: [
                      _StatCell(
                        label: ratingCount > 0 ? 'التقييم ($ratingCount)' : 'التقييم',
                        value: '★ ${ratingAvg.toStringAsFixed(2)}',
                        valueColor: CaptainBrand.goldDark,
                      ),
                      Container(width: 1, height: 32, color: CaptainBrand.hairline),
                      _StatCell(
                        label: 'القبول',
                        value: '${captain['acceptance_rate'] ?? 100}%',
                        valueColor: CaptainBrand.onlineGreenDark,
                      ),
                      Container(width: 1, height: 32, color: CaptainBrand.hairline),
                      _StatCell(
                        label: 'المكتملة',
                        value: '${captain['completed_count'] ?? 0}',
                        valueColor: CaptainBrand.crimson,
                      ),
                    ],
                  ),
                ),
              ],
            ),
          ),
          const SizedBox(height: 12),

          if (onOpenTravelScreen != null) ...[
            SizedBox(
              width: double.infinity,
              child: ElevatedButton.icon(
                style: ElevatedButton.styleFrom(
                  backgroundColor: const Color(0xFF3730A3),
                  foregroundColor: Colors.white,
                  minimumSize: const Size.fromHeight(48),
                  elevation: 0,
                  shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(16)),
                ),
                onPressed: onOpenTravelScreen,
                icon: const Icon(Icons.commute_rounded),
                label: const Text('نشر وإدارة إعلانات رحلات السفر', style: TextStyle(fontWeight: FontWeight.w800)),
              ),
            ),
            const SizedBox(height: 10),
          ],

          SizedBox(
            width: double.infinity,
            child: ElevatedButton.icon(
              style: ElevatedButton.styleFrom(
                backgroundColor: CaptainBrand.crimson,
                foregroundColor: Colors.white,
                minimumSize: const Size.fromHeight(48),
                elevation: 0,
                shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(16)),
              ),
              onPressed: () async {
                await Navigator.push(
                  context,
                  MaterialPageRoute(
                    builder: (_) => RegisterKycScreen(
                      api: api,
                      onRegistered: (newId) {
                        Navigator.pop(context);
                        onCaptainSelected(newId);
                        onRefresh();
                      },
                    ),
                  ),
                );
              },
              icon: const Icon(Icons.person_add_alt_1_rounded),
              label: const Text('تسجيل كابتن جديد ورفع صور المركبة (9 مستندات)', style: TextStyle(fontWeight: FontWeight.w800)),
            ),
          ),
          const SizedBox(height: 10),
          SizedBox(
            width: double.infinity,
            child: OutlinedButton.icon(
              style: OutlinedButton.styleFrom(
                foregroundColor: CaptainBrand.crimson,
                side: const BorderSide(color: CaptainBrand.crimsonBorder, width: 1.4),
                backgroundColor: Colors.white,
                minimumSize: const Size.fromHeight(46),
                shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(16)),
              ),
              onPressed: onLogout,
              icon: const Icon(Icons.logout_rounded),
              label: const Text('تسجيل الخروج', style: TextStyle(fontWeight: FontWeight.w800)),
            ),
          ),
          const SizedBox(height: 6),
          SizedBox(
            width: double.infinity,
            child: TextButton.icon(
              style: TextButton.styleFrom(
                foregroundColor: const Color(0xFF991B1B),
                minimumSize: const Size.fromHeight(42),
              ),
              onPressed: onDeleteAccount,
              icon: const Icon(Icons.delete_forever_outlined, size: 19),
              label: const Text('حذف الحساب نهائيًا', style: TextStyle(fontWeight: FontWeight.w700)),
            ),
          ),
          const SizedBox(height: 16),
          Text(
            'مستندات التوثيق وصور المركبة (${docs.length})',
            style: const TextStyle(fontWeight: FontWeight.w900, fontSize: 15, color: CaptainBrand.ink),
          ),
          const SizedBox(height: 8),
          ...docs.map((d) => Container(
                margin: const EdgeInsets.only(bottom: 8),
                decoration: CaptainBrand.elevatedCard(radius: 16),
                child: ListTile(
                  leading: _docPreview(d['image_url']?.toString()),
                  title: Text('${d['label_ar']}', style: const TextStyle(fontSize: 13, fontWeight: FontWeight.w700)),
                  subtitle: Text(
                    'الحالة: ${d['review_status']}',
                    style: const TextStyle(fontSize: 11.5, color: CaptainBrand.onlineGreenDark, fontWeight: FontWeight.w700),
                  ),
                ),
              )),
        ],
      ),
    );
  }
}

class _StatCell extends StatelessWidget {
  final String label;
  final String value;
  final Color valueColor;

  const _StatCell({required this.label, required this.value, required this.valueColor});

  @override
  Widget build(BuildContext context) {
    return Column(
      children: [
        Text(label, style: const TextStyle(fontSize: 11, color: CaptainBrand.muted, fontWeight: FontWeight.w600)),
        const SizedBox(height: 3),
        Text(value, style: TextStyle(fontWeight: FontWeight.w900, fontSize: 15.5, color: valueColor)),
      ],
    );
  }
}
