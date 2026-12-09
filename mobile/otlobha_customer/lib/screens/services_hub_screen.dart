import 'package:flutter/material.dart';
import '../core/api_client.dart';
import 'stores_order_screen.dart';
import 'pharmacy_screen.dart';
import 'rides_parcels_screen.dart';
import 'parcels_hub_screen.dart';
import 'home_services_screen.dart';
import 'market_wallet_screen.dart';
import 'travel_booking_screen.dart';

class ServicesHubScreen extends StatelessWidget {
  final OtlobhaCustomerApi api;
  final Map<String, dynamic> bootstrap;
  final Map<String, int> cart;
  final Map<String, Map<String, dynamic>> cartProductsCache;
  final void Function(Map<String, dynamic> product, int delta) onAddProduct;
  final VoidCallback onOpenCart;
  final Future<void> Function() onRefresh;
  final String activeSubView; // 'hub' | 'stores' | 'pharmacy' | 'rides' | 'travel' | 'parcels' | 'cargo_move' | 'market'
  final void Function(String subView) onSelectSubView;
  final VoidCallback onOpenFreeOrderCart;
  final String customerName;
  final String customerPhone;
  final String selectedZoneId;
  final String addressLandmark;
  final double? customerLat;
  final double? customerLng;
  final void Function(double lat, double lng)? onLocationUpdated;
  final void Function(String tripId) onOpenTripChat;
  final void Function(String merchantId, String merchantName)? onOpenStore;

  const ServicesHubScreen({
    super.key,
    required this.api,
    required this.bootstrap,
    required this.cart,
    this.cartProductsCache = const {},
    required this.onAddProduct,
    required this.onOpenCart,
    required this.onRefresh,
    required this.activeSubView,
    required this.onSelectSubView,
    required this.onOpenFreeOrderCart,
    required this.customerName,
    required this.customerPhone,
    this.selectedZoneId = 'zn_city_center',
    this.addressLandmark = '',
    this.customerLat,
    this.customerLng,
    this.onLocationUpdated,
    required this.onOpenTripChat,
    this.onOpenStore,
  });

  static const String _defaultPausedMsgAr =
      'الخدمة متوقفة مؤقتاً، نأسف على إزعاجكم، سيتم الإصلاح في أقرب وقت';

  String _serviceKeyForSubView(String sub) {
    switch (sub) {
      case 'stores':
        return 'stores';
      case 'pharmacy':
        return 'pharmacy';
      case 'rides':
      case 'rides_parcels':
        return 'rides';
      case 'travel':
        return 'travel';
      case 'parcels':
      case 'cargo_move':
        return 'parcels';
      case 'home_services':
        return 'home_services';
      case 'market':
        return 'market';
      case 'free':
        return 'free_order';
      default:
        return sub;
    }
  }

  bool _isServiceEnabled(Map<dynamic, dynamic> serviceMap, String key) {
    final cfg = serviceMap[key];
    if (cfg == null) return true;
    final val = cfg['is_enabled'];
    return val == true || val == 1;
  }

  String _pausedMessageFor(Map<dynamic, dynamic> serviceMap, String key) {
    final cfg = serviceMap[key];
    final msg = (cfg?['maintenance_msg_ar'] ?? '').toString().trim();
    return msg.isNotEmpty ? msg : _defaultPausedMsgAr;
  }

  void _showPausedDialog(BuildContext context, String title, String message) {
    showDialog<void>(
      context: context,
      builder: (ctx) => Directionality(
        textDirection: TextDirection.rtl,
        child: AlertDialog(
          shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(18)),
          title: Row(
            children: [
              const Icon(Icons.warning_amber_rounded, color: Color(0xFFD97706)),
              const SizedBox(width: 8),
              Expanded(child: Text(title, style: const TextStyle(fontWeight: FontWeight.w900, fontSize: 15))),
            ],
          ),
          content: Text(
            message,
            style: const TextStyle(fontSize: 13.5, height: 1.5, color: Color(0xFF334155)),
          ),
          actions: [
            FilledButton(
              style: FilledButton.styleFrom(backgroundColor: const Color(0xFFA92224)),
              onPressed: () => Navigator.pop(ctx),
              child: const Text('حسناً'),
            ),
          ],
        ),
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    final services = (bootstrap['services'] as List?) ?? [];
    final serviceMap = {for (var s in services) s['service_key']: s};

    if (activeSubView != 'hub') {
      final subKey = _serviceKeyForSubView(activeSubView);
      if (!_isServiceEnabled(serviceMap, subKey)) {
        final cfg = serviceMap[subKey];
        final title = (cfg?['name_ar'] ?? subKey).toString();
        final msg = _pausedMessageFor(serviceMap, subKey);
        return Center(
          child: Padding(
            padding: const EdgeInsets.all(24),
            child: Card(
              shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(18)),
              child: Padding(
                padding: const EdgeInsets.all(20),
                child: Column(
                  mainAxisSize: MainAxisSize.min,
                  children: [
                    const CircleAvatar(
                      radius: 28,
                      backgroundColor: Color(0xFFFEF3C7),
                      child: Icon(Icons.warning_amber_rounded, color: Color(0xFFD97706), size: 32),
                    ),
                    const SizedBox(height: 12),
                    Text(title, style: const TextStyle(fontWeight: FontWeight.w900, fontSize: 16)),
                    const SizedBox(height: 8),
                    Text(
                      msg,
                      textAlign: TextAlign.center,
                      style: const TextStyle(fontSize: 13.5, height: 1.55, color: Color(0xFF475569)),
                    ),
                    const SizedBox(height: 16),
                    FilledButton.icon(
                      style: FilledButton.styleFrom(backgroundColor: const Color(0xFFA92224)),
                      onPressed: () => onSelectSubView('hub'),
                      icon: const Icon(Icons.arrow_back_rounded, size: 18),
                      label: const Text('العودة لجميع الخدمات'),
                    ),
                  ],
                ),
              ),
            ),
          ),
        );
      }

      Widget body;
      switch (activeSubView) {
        case 'stores':
          body = StoresOrderScreen(
            api: api,
            bootstrap: bootstrap,
            cart: cart,
            cartProductsCache: cartProductsCache,
            selectedZoneId: selectedZoneId,
            addressLandmark: addressLandmark,
            customerLat: customerLat,
            customerLng: customerLng,
            onLocationUpdated: onLocationUpdated,
            onAddProduct: onAddProduct,
            onOpenCart: onOpenCart,
            onRefresh: onRefresh,
            onOpenStore: onOpenStore,
          );
          break;
        case 'pharmacy':
          body = PharmacyScreen(
            api: api,
            bootstrap: bootstrap,
            selectedZoneId: selectedZoneId,
            addressLandmark: addressLandmark,
            customerLat: customerLat,
            customerLng: customerLng,
            onLocationUpdated: onLocationUpdated,
            onRefresh: onRefresh,
          );
          break;
        case 'rides':
        case 'rides_parcels':
          body = RidesParcelsScreen(
            api: api,
            bootstrap: bootstrap,
            customerName: customerName,
            customerPhone: customerPhone,
            selectedZoneId: selectedZoneId,
            onRefresh: onRefresh,
            onOpenTripChat: onOpenTripChat,
          );
          break;
        case 'travel':
          body = TravelBookingScreen(
            api: api,
            onRefresh: onRefresh,
          );
          break;
        case 'parcels':
        case 'cargo_move':
          body = ParcelsHubScreen(
            api: api,
            bootstrap: bootstrap,
            customerName: customerName,
            customerPhone: customerPhone,
            selectedZoneId: selectedZoneId,
            onRefresh: onRefresh,
            initialTab: activeSubView == 'cargo_move' ? 1 : 0,
          );
          break;
        case 'home_services':
          body = HomeServicesScreen(
            api: api,
            customerName: customerName,
            customerPhone: customerPhone,
            selectedZoneId: selectedZoneId,
            addressLandmark: addressLandmark,
            onRefresh: onRefresh,
          );
          break;
        case 'market':
        default:
          body = MarketWalletScreen(
            api: api,
            bootstrap: bootstrap,
            customerName: customerName,
            customerPhone: customerPhone,
            selectedZoneId: selectedZoneId,
            onRefresh: onRefresh,
          );
          break;
      }

      return body;
    }

    final cards = [
      {
        'key': 'stores',
        'sub': 'stores',
        'title': 'المتاجر والمطاعم',
        'desc': 'بقالة، مطاعم، أسماك، ومستلزمات يومية في المنزلة',
        'icon': Icons.storefront,
        'color': const Color(0xFFEA580C),
      },
      {
        'key': 'pharmacy',
        'sub': 'pharmacy',
        'title': 'الصيدلية والروشتة',
        'desc': 'إرسال روشتة أو صورة دواء لصيدلي مرخص للتسعير والصرف',
        'icon': Icons.medication,
        'color': const Color(0xFF0D9488),
      },
      {
        'key': 'parcels',
        'sub': 'parcels',
        'title': 'اطلبها طرود (طرود + انقل أشيائك)',
        'desc': 'توصيل طرود بـ OTP + نقل أثاث وأغراض بربع نقل أو تروسيكل',
        'icon': Icons.inventory_2,
        'color': const Color(0xFF0F172A),
      },
      {
        'key': 'home_services',
        'sub': 'home_services',
        'title': 'اطلبها خدمات (صنايعية وفنيون)',
        'desc': 'سباكة، كهرباء، نجارة، تكييف، أجهزة، نقاشة، تنظيف وعمالة',
        'icon': Icons.handyman,
        'color': const Color(0xFF0F766E),
      },
      {
        'key': 'rides',
        'sub': 'rides',
        'title': 'اطلبها مشوار',
        'desc': 'حجز سيارة أو موتوسيكل أو توك توك للتنقل السريع',
        'icon': Icons.directions_car,
        'color': const Color(0xFFD97706),
      },
      {
        'key': 'travel',
        'sub': 'travel',
        'title': 'حجز للسفر (عام وخاص)',
        'desc': 'حجز مقاعد سفر بين المحافظات والمدن (رحلات عامة أو خاصة)',
        'icon': Icons.commute_rounded,
        'color': const Color(0xFF4F46E5),
      },
      {
        'key': 'market',
        'sub': 'market',
        'title': 'سوق اطلبها (بيع وشراء)',
        'desc': 'إعلانات محلية بين أهالي المنزلة والقرى المجاورة',
        'icon': Icons.shopping_bag,
        'color': const Color(0xFF4F46E5),
      },
      {
        'key': 'free_order',
        'sub': 'free',
        'title': 'طلب نصي حر لأي محل',
        'desc': 'اكتب قائمة مقاضيك وسنرسلها لأقرب متجر وكابتن فورًا',
        'icon': Icons.edit_note,
        'color': const Color(0xFFE11D48),
      },
    ];

    return ListView(
      padding: const EdgeInsets.all(14),
      children: [
        const Text('جميع خدمات اطلبها – المنزلة', style: TextStyle(fontSize: 16, fontWeight: FontWeight.bold)),
        const SizedBox(height: 10),
        ...cards.map((c) {
          final key = c['key'] as String;
          final cfg = serviceMap[key];
          final enabled = _isServiceEnabled(serviceMap, key);
          final displayTitle = ((cfg?['name_ar'] ?? '').toString().trim().isNotEmpty)
              ? cfg!['name_ar'].toString().trim()
              : c['title'] as String;
          final color = c['color'] as Color;
          return Card(
            margin: const EdgeInsets.only(bottom: 10),
            child: ListTile(
              contentPadding: const EdgeInsets.symmetric(horizontal: 14, vertical: 8),
              leading: Container(
                width: 46,
                height: 46,
                decoration: BoxDecoration(
                  color: enabled ? color : Colors.grey.shade500,
                  borderRadius: BorderRadius.circular(12),
                ),
                child: Icon(c['icon'] as IconData, color: Colors.white),
              ),
              title: Row(
                children: [
                  Expanded(
                    child: Text(displayTitle, style: const TextStyle(fontWeight: FontWeight.bold, fontSize: 14)),
                  ),
                  if (!enabled)
                    Container(
                      padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 3),
                      decoration: BoxDecoration(
                        color: const Color(0xFFFEF2F2),
                        borderRadius: BorderRadius.circular(8),
                        border: Border.all(color: const Color(0xFFFCA5A5)),
                      ),
                      child: const Text(
                        'متوقفة مؤقتاً',
                        style: TextStyle(color: Color(0xFFB91C1C), fontSize: 10.5, fontWeight: FontWeight.bold),
                      ),
                    ),
                ],
              ),
              subtitle: Padding(
                padding: const EdgeInsets.only(top: 4),
                child: Text(
                  enabled ? (c['desc'] as String) : _pausedMessageFor(serviceMap, key),
                  style: TextStyle(
                    fontSize: 12,
                    color: enabled ? null : const Color(0xFFB45309),
                  ),
                ),
              ),
              trailing: const Icon(Icons.chevron_left),
              onTap: () {
                if (!enabled) {
                  _showPausedDialog(context, displayTitle, _pausedMessageFor(serviceMap, key));
                  return;
                }
                if (c['sub'] == 'free') {
                  onOpenFreeOrderCart();
                } else {
                  onSelectSubView(c['sub'] as String);
                }
              },
            ),
          );
        }),
      ],
    );
  }
}

