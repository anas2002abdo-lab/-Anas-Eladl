import 'dart:async';

import 'package:flutter/material.dart';

import '../core/api_client.dart';
import '../core/captain_theme.dart';

/// Accept / reject buttons for an order offered to this captain with a
/// deadline. Rejecting (or letting the deadline pass) rotates the order
/// to another captain on the server.
class CaptainOrderOfferActions extends StatefulWidget {
  final OtlobhaCaptainApi api;
  final Map<String, dynamic> order;
  final Future<void> Function() onRefresh;

  const CaptainOrderOfferActions({
    super.key,
    required this.api,
    required this.order,
    required this.onRefresh,
  });

  static bool isOffered(Map<String, dynamic> order) =>
      order['captain_offer_status']?.toString() == 'offered';

  @override
  State<CaptainOrderOfferActions> createState() => _CaptainOrderOfferActionsState();
}

class _CaptainOrderOfferActionsState extends State<CaptainOrderOfferActions> {
  Timer? _timer;
  bool _busy = false;

  int get _secondsLeft {
    final expires = DateTime.tryParse(widget.order['captain_offer_expires_at']?.toString() ?? '');
    if (expires == null) return 0;
    final left = expires.difference(DateTime.now()).inSeconds;
    return left < 0 ? 0 : left;
  }

  @override
  void initState() {
    super.initState();
    _timer = Timer.periodic(const Duration(seconds: 1), (_) {
      if (!mounted) return;
      setState(() {});
      if (_secondsLeft <= 0) {
        _timer?.cancel();
        unawaited(widget.onRefresh());
      }
    });
  }

  @override
  void dispose() {
    _timer?.cancel();
    super.dispose();
  }

  Future<void> _respond(String action) async {
    if (_busy) return;
    setState(() => _busy = true);
    try {
      await widget.api.respondToOrderOffer(widget.order['id'].toString(), action);
      await widget.onRefresh();
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(content: Text(action == 'accept' ? 'وافقت على الطلب، بالتوفيق' : 'رفضت الطلب وهيتحول لكابتن غيرك')),
        );
      }
    } catch (e) {
      if (mounted) ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text('$e')));
      await widget.onRefresh();
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final secondsLeft = _secondsLeft;
    return Container(
      padding: const EdgeInsets.all(10),
      decoration: BoxDecoration(
        color: CaptainBrand.goldSoft,
        borderRadius: BorderRadius.circular(14),
        border: Border.all(color: CaptainBrand.gold),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Text(
            secondsLeft > 0
                ? 'الطلب معروض عليك — وافق خلال $secondsLeft ثانية وإلا هيتحول لكابتن غيرك'
                : 'مهلة الموافقة خلصت، الطلب بيتحول لكابتن غيرك',
            style: const TextStyle(fontSize: 12.5, fontWeight: FontWeight.w900, color: CaptainBrand.goldDark),
          ),
          const SizedBox(height: 8),
          Row(
            children: [
              Expanded(
                child: ElevatedButton.icon(
                  style: ElevatedButton.styleFrom(
                    backgroundColor: CaptainBrand.onlineGreen,
                    foregroundColor: Colors.white,
                    shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(12)),
                  ),
                  onPressed: _busy || secondsLeft <= 0 ? null : () => _respond('accept'),
                  icon: const Icon(Icons.check_rounded, size: 16),
                  label: const Text('موافق على الطلب', style: TextStyle(fontSize: 12.5, fontWeight: FontWeight.w900)),
                ),
              ),
              const SizedBox(width: 8),
              Expanded(
                child: OutlinedButton.icon(
                  style: OutlinedButton.styleFrom(
                    foregroundColor: CaptainBrand.crimson,
                    side: const BorderSide(color: CaptainBrand.crimson),
                    backgroundColor: Colors.white,
                    shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(12)),
                  ),
                  onPressed: _busy ? null : () => _respond('reject'),
                  icon: const Icon(Icons.close_rounded, size: 16),
                  label: const Text('رفض الطلب', style: TextStyle(fontSize: 12.5, fontWeight: FontWeight.w900)),
                ),
              ),
            ],
          ),
        ],
      ),
    );
  }
}
