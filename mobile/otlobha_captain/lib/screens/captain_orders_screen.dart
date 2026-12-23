import 'package:flutter/material.dart';
import 'package:url_launcher/url_launcher.dart';
import '../core/api_client.dart';
import '../core/captain_theme.dart';
import '../widgets/captain_order_details_block.dart';
import '../widgets/captain_order_offer_actions.dart';
import '../widgets/cargo_driver_order_card.dart';
import 'captain_order_chat_screen.dart';

class CaptainOrdersScreen extends StatefulWidget {
  final OtlobhaCaptainApi api;
  final Map<String, dynamic> captain;
  final List<dynamic> orders;
  final Future<void> Function() onRefresh;
  final String initialFilter;

  const CaptainOrdersScreen({
    super.key,
    required this.api,
    required this.captain,
    required this.orders,
    required this.onRefresh,
    this.initialFilter = 'all',
  });

  @override
  State<CaptainOrdersScreen> createState() => _CaptainOrdersScreenState();
}

class _CaptainOrdersScreenState extends State<CaptainOrdersScreen> {
  late String _filter = widget.initialFilter;
  // أنس 2026-12-23: cargo orders belong in the orders section too.
  List<Map<String, dynamic>> _cargoMoves = [];

  @override
  void initState() {
    super.initState();
    _loadCargo();
  }

  Future<void> _loadCargo() async {
    try {
      final cargo = await widget.api.getAssignedCargoMoves();
      if (mounted) setState(() => _cargoMoves = cargo);
    } catch (_) {}
  }

  Future<void> _refreshAll() async {
    await Future.wait([widget.onRefresh(), _loadCargo()]);
  }

  @override
  void didUpdateWidget(covariant CaptainOrdersScreen oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (oldWidget.initialFilter != widget.initialFilter) {
      _filter = widget.initialFilter;
    }
  }

  Future<void> _openChat(Map<String, dynamic> order) async {
    await Navigator.push(
      context,
      MaterialPageRoute(
        builder: (_) => CaptainOrderChatScreen(
          api: widget.api,
          orderId: order['id'].toString(),
          captainId: widget.captain['id'].toString(),
          captainName: widget.captain['full_name']?.toString() ?? 'الكابتن',
        ),
      ),
    );
    await widget.onRefresh();
  }

  bool _isCompletedToday(Map<String, dynamic> o, String todayDate) {
    final raw = (o['delivered_at'] ?? o['created_at'] ?? '').toString();
    if (raw.isEmpty) return false;
    final dt = DateTime.tryParse(raw.contains('T') ? raw : '${raw.replaceFirst(' ', 'T')}Z');
    if (dt != null) {
      final local = dt.toLocal();
      final y = local.year.toString().padLeft(4, '0');
      final m = local.month.toString().padLeft(2, '0');
      final d = local.day.toString().padLeft(2, '0');
      return '$y-$m-$d' == todayDate;
    }
    return raw.startsWith(todayDate);
  }

  @override
  Widget build(BuildContext context) {
    final capId = widget.captain['id'].toString();
    final capOrders = widget.orders.where((o) => o['captain_id'] == capId).toList();
    final nowLocal = DateTime.now();
    final fallbackToday =
        '${nowLocal.year.toString().padLeft(4, '0')}-${nowLocal.month.toString().padLeft(2, '0')}-${nowLocal.day.toString().padLeft(2, '0')}';
    final todayDate = (widget.captain['today_date_cairo']?.toString().isNotEmpty == true)
        ? widget.captain['today_date_cairo'].toString()
        : fallbackToday;

    final openOrders = capOrders.where((o) => o['status'] != 'delivered' && o['status'] != 'cancelled').toList();
    final allCompleted = capOrders.where((o) => o['status'] == 'delivered').toList();
    final completedToday = allCompleted
        .where((o) => _isCompletedToday(Map<String, dynamic>.from(o as Map), todayDate))
        .toList();

    final serverTodayOrders = (widget.captain['today_orders_count'] as num?)?.toInt() ?? completedToday.length;
    final serverTodayEarnings = (widget.captain['today_earnings'] as num?)?.toDouble() ?? 0.0;

    final activeCargo = _cargoMoves
        .where((m) => m['status'] != 'delivered' && m['status'] != 'cancelled')
        .toList();
    final shownCargo = (_filter == 'all' || _filter == 'open')
        ? activeCargo
        : const <Map<String, dynamic>>[];

    final shownOrders = _filter == 'open'
        ? openOrders
        : _filter == 'completed'
            ? completedToday
            : _filter == 'history'
                ? allCompleted
                : [...openOrders, ...completedToday];

    return RefreshIndicator(
      color: CaptainBrand.crimson,
      onRefresh: _refreshAll,
      child: ListView(
        padding: const EdgeInsets.fromLTRB(16, 12, 16, 28),
        children: [
          // 3-column Daily Orders Header Strip
          Container(
            padding: const EdgeInsets.symmetric(vertical: 14, horizontal: 10),
            decoration: CaptainBrand.elevatedCard(radius: 22),
            child: Row(
              children: [
                _OrderKpiCell(
                  icon: Icons.assignment_rounded,
                  iconColor: CaptainBrand.crimson,
                  label: 'الأوردرات المفتوحة',
                  value: '${openOrders.length + activeCargo.length}',
                  valueColor: CaptainBrand.crimson,
                ),
                const _HairlineV(),
                _OrderKpiCell(
                  icon: Icons.event_available_rounded,
                  iconColor: CaptainBrand.crimson,
                  label: 'أوردرات اليوم',
                  value: '$serverTodayOrders',
                  valueColor: CaptainBrand.ink,
                ),
                const _HairlineV(),
                _OrderKpiCell(
                  icon: Icons.monetization_on_rounded,
                  iconColor: CaptainBrand.gold,
                  label: 'أرباح اليوم',
                  value: '${serverTodayEarnings.toStringAsFixed(2)} ج.م',
                  valueColor: CaptainBrand.ink,
                ),
              ],
            ),
          ),
          const SizedBox(height: 12),

          // Clean Segmented Filter Bar
          SingleChildScrollView(
            scrollDirection: Axis.horizontal,
            child: Row(
              children: [
                _FilterTabBtn(
                  label: 'الكل (${openOrders.length + activeCargo.length + completedToday.length})',
                  active: _filter == 'all',
                  onTap: () => setState(() => _filter = 'all'),
                ),
                const SizedBox(width: 8),
                _FilterTabBtn(
                  label: 'المفتوحة (${openOrders.length + activeCargo.length})',
                  active: _filter == 'open',
                  onTap: () => setState(() => _filter = 'open'),
                ),
                const SizedBox(width: 8),
                _FilterTabBtn(
                  label: 'تمت اليوم (${completedToday.length})',
                  active: _filter == 'completed',
                  onTap: () => setState(() => _filter = 'completed'),
                ),
                const SizedBox(width: 8),
                _FilterTabBtn(
                  label: 'السجل السابق (${allCompleted.length})',
                  active: _filter == 'history',
                  onTap: () => setState(() => _filter = 'history'),
                ),
              ],
            ),
          ),
          const SizedBox(height: 14),

          if (shownOrders.isEmpty && shownCargo.isEmpty)
            Container(
              padding: const EdgeInsets.symmetric(vertical: 34, horizontal: 20),
              decoration: CaptainBrand.elevatedCard(radius: 22),
              child: const Column(
                children: [
                  Icon(Icons.inbox_outlined, size: 42, color: CaptainBrand.muted),
                  SizedBox(height: 10),
                  Text(
                    'لا توجد أوردرات في هذا التصنيف حالياً',
                    style: TextStyle(fontSize: 13.5, fontWeight: FontWeight.w700, color: CaptainBrand.muted),
                  ),
                ],
              ),
            )
          else ...[
            ...shownCargo.map((m) {
              final mid = m['id'].toString();
              return Padding(
                padding: const EdgeInsets.only(bottom: 12),
                child: CargoDriverOrderCard(
                  move: m,
                  onDirections: (lat, lng, name) {
                    final la = (lat as num?)?.toDouble();
                    final ln = (lng as num?)?.toDouble();
                    if (la != null && ln != null) {
                      launchUrl(
                        Uri.parse('https://www.google.com/maps/search/?api=1&query=$la,$ln'),
                        mode: LaunchMode.externalApplication,
                      );
                    }
                  },
                  onRespondOffer: (accept) async {
                    await widget.api.respondCargoOffer(mid, accept);
                    await _refreshAll();
                  },
                  onAdvance: (status, {otp}) async {
                    await widget.api.updateCargoMoveStatus(mid, status,
                        deliveryOtp: otp);
                    await _refreshAll();
                  },
                ),
              );
            }),
            ...shownOrders.map((raw) {
              final o = Map<String, dynamic>.from(raw as Map);
              final hasProof = o['delivery_proof_image_url'] != null && o['delivery_proof_image_url'].toString().isNotEmpty;
              final isDelivered = o['status'] == 'delivered';
              final sections = (o['store_sections'] as List?) ?? [];
              final isMulti = sections.length > 1;

              return Container(
                margin: const EdgeInsets.only(bottom: 12),
                padding: const EdgeInsets.all(14),
                decoration: CaptainBrand.elevatedCard(
                  color: isDelivered ? Colors.white : CaptainBrand.crimsonSoft.withValues(alpha: 0.45),
                  radius: 22,
                  borderColor: isDelivered ? CaptainBrand.hairline : CaptainBrand.crimsonBorder,
                ),
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    if (isMulti) ...[
                      Container(
                        margin: const EdgeInsets.only(bottom: 8),
                        padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 4),
                        decoration: BoxDecoration(
                          color: CaptainBrand.goldSoft,
                          borderRadius: BorderRadius.circular(8),
                          border: Border.all(color: CaptainBrand.gold),
                        ),
                        child: Text(
                          'مهمة مجمعة (${sections.length} متاجر)',
                          style: const TextStyle(fontSize: 11, fontWeight: FontWeight.w800, color: Color(0xFFB45309)),
                        ),
                      ),
                    ],
                    CaptainOrderDetailsBlock(order: o),
                    const SizedBox(height: 6),
                    if (sections.isNotEmpty) ...[
                      ...sections.map((sec) {
                        final s = Map<String, dynamic>.from(sec as Map);
                        final isPicked =
                            s['captain_picked_up_at'] != null || s['prep_status'] == 'on_the_way' || s['prep_status'] == 'delivered';
                        final isReady = s['prep_status'] == 'ready_for_pickup';
                        return Container(
                          margin: const EdgeInsets.only(top: 4),
                          padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 6),
                          decoration: BoxDecoration(
                            color: isPicked ? CaptainBrand.onlineGreenSoft : Colors.white,
                            borderRadius: BorderRadius.circular(10),
                            border: Border.all(
                              color: isPicked ? CaptainBrand.onlineGreen.withValues(alpha: 0.35) : CaptainBrand.hairline,
                            ),
                          ),
                          child: Row(
                            children: [
                              Icon(
                                isPicked
                                    ? Icons.check_circle_rounded
                                    : (isReady ? Icons.storefront_rounded : Icons.hourglass_top_rounded),
                                size: 15,
                                color: isPicked
                                    ? CaptainBrand.onlineGreenDark
                                    : (isReady ? CaptainBrand.goldDark : CaptainBrand.muted),
                              ),
                              const SizedBox(width: 6),
                              Expanded(
                                child: Text(
                                  'محطة: ${s['merchant_name']} (${isPicked ? 'تم الاستلام' : (isReady ? 'جاهز للاستلام' : 'قيد التجهيز')})',
                                  style: TextStyle(
                                    fontSize: 11.5,
                                    fontWeight: FontWeight.w700,
                                    color: isPicked ? CaptainBrand.onlineGreenDark : CaptainBrand.ink,
                                  ),
                                ),
                              ),
                            ],
                          ),
                        );
                      }),
                      const SizedBox(height: 8),
                    ],
                    Text(
                      hasProof
                          ? 'تم تصوير الأوردر عند منزل العميل ✓'
                          : isDelivered
                              ? 'مكتمل ✓'
                              : o['status'] == 'on_the_way'
                                  ? 'مطلوب تصوير الأوردر عند منزل العميل في الشات قبل التسليم'
                                  : 'الحالة: ${o['status']}',
                      style: TextStyle(
                        fontSize: 11.5,
                        fontWeight: FontWeight.w700,
                        color: hasProof || isDelivered ? CaptainBrand.onlineGreenDark : CaptainBrand.goldDark,
                      ),
                    ),
                    const SizedBox(height: 10),
                    if (CaptainOrderOfferActions.isOffered(o)) ...[
                      CaptainOrderOfferActions(api: widget.api, order: o, onRefresh: widget.onRefresh),
                      const SizedBox(height: 10),
                    ],
                    Wrap(
                      spacing: 8,
                      runSpacing: 8,
                      children: [
                        OutlinedButton.icon(
                          style: OutlinedButton.styleFrom(
                            foregroundColor: CaptainBrand.ink,
                            side: const BorderSide(color: CaptainBrand.hairline),
                            backgroundColor: Colors.white,
                            shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(12)),
                          ),
                          onPressed: () => _openChat(o),
                          icon: const Icon(Icons.chat_bubble_outline_rounded, size: 16),
                          label: Text('الشات (${o['chat_count'] ?? 0})', style: const TextStyle(fontSize: 12, fontWeight: FontWeight.w700)),
                        ),
                        if (!isDelivered) ...[
                          if (o['status'] != 'on_the_way' && !CaptainOrderOfferActions.isOffered(o))
                            ElevatedButton.icon(
                              style: ElevatedButton.styleFrom(
                                backgroundColor: CaptainBrand.crimson,
                                foregroundColor: Colors.white,
                                elevation: 0,
                                shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(12)),
                              ),
                              onPressed: () async {
                                try {
                                  await widget.api.updateOrderStatus(capId, o['id'].toString(), 'on_the_way');
                                  await widget.onRefresh();
                                  if (mounted) await _openChat(o);
                                } catch (e) {
                                  if (mounted) {
                                    ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text('$e')));
                                  }
                                }
                              },
                              icon: const Icon(Icons.navigation_rounded, size: 15),
                              label: const Text('تم الاستلام', style: TextStyle(fontSize: 12, fontWeight: FontWeight.w800)),
                            ),
                          ElevatedButton.icon(
                            style: ElevatedButton.styleFrom(
                              backgroundColor: CaptainBrand.onlineGreen,
                              foregroundColor: Colors.white,
                              elevation: 0,
                              shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(12)),
                            ),
                            onPressed: () async {
                              if (!hasProof) {
                                ScaffoldMessenger.of(context).showSnackBar(
                                  const SnackBar(content: Text('شرط إلزامي: صوّر الأوردر عند منزل العميل وأرسله في الشات أولًا')),
                                );
                                await _openChat(o);
                                return;
                              }
                              try {
                                await widget.api.updateOrderStatus(capId, o['id'].toString(), 'delivered');
                                await widget.onRefresh();
                              } catch (e) {
                                if (mounted) {
                                  ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text('$e')));
                                  await _openChat(o);
                                }
                              }
                            },
                            icon: const Icon(Icons.check_circle_outline_rounded, size: 15),
                            label: const Text('تم التسليم', style: TextStyle(fontSize: 12, fontWeight: FontWeight.w800)),
                          ),
                        ],
                      ],
                    ),
                  ],
                ),
              );
            }),
          ],
        ],
      ),
    );
  }
}

class _OrderKpiCell extends StatelessWidget {
  final IconData icon;
  final Color iconColor;
  final String label;
  final String value;
  final Color valueColor;

  const _OrderKpiCell({
    required this.icon,
    required this.iconColor,
    required this.label,
    required this.value,
    required this.valueColor,
  });

  @override
  Widget build(BuildContext context) {
    return Expanded(
      child: Column(
        children: [
          Icon(icon, color: iconColor, size: 22),
          const SizedBox(height: 5),
          Text(
            label,
            textAlign: TextAlign.center,
            maxLines: 1,
            overflow: TextOverflow.ellipsis,
            style: const TextStyle(fontSize: 11, color: CaptainBrand.muted, fontWeight: FontWeight.w700),
          ),
          const SizedBox(height: 4),
          Text(
            value,
            textAlign: TextAlign.center,
            style: TextStyle(fontSize: 15.5, fontWeight: FontWeight.w900, color: valueColor),
          ),
        ],
      ),
    );
  }
}

class _HairlineV extends StatelessWidget {
  const _HairlineV();

  @override
  Widget build(BuildContext context) {
    return Container(width: 1, height: 48, color: CaptainBrand.hairline);
  }
}

class _FilterTabBtn extends StatelessWidget {
  final String label;
  final bool active;
  final VoidCallback onTap;

  const _FilterTabBtn({
    required this.label,
    required this.active,
    required this.onTap,
  });

  @override
  Widget build(BuildContext context) {
    return InkWell(
      onTap: onTap,
      borderRadius: BorderRadius.circular(14),
      child: AnimatedContainer(
        duration: const Duration(milliseconds: 160),
        padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 9),
        decoration: BoxDecoration(
          color: active ? CaptainBrand.crimson : Colors.white,
          borderRadius: BorderRadius.circular(14),
          border: Border.all(color: active ? CaptainBrand.crimson : CaptainBrand.hairline),
        ),
        child: Text(
          label,
          style: TextStyle(
            fontSize: 12,
            fontWeight: FontWeight.w800,
            color: active ? Colors.white : CaptainBrand.ink,
          ),
        ),
      ),
    );
  }
}
