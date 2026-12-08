import 'package:flutter/material.dart';
import '../core/admin_api_client.dart';
import '../core/admin_theme.dart';
import 'captains_fleet_screen.dart';
import 'merchants_prep_screen.dart';

class FleetAndMerchantsScreen extends StatefulWidget {
  final OtlobhaAdminApi api;
  final AdminSessionUser user;
  final int initialTab;

  const FleetAndMerchantsScreen({
    super.key,
    required this.api,
    required this.user,
    this.initialTab = 0,
  });

  @override
  State<FleetAndMerchantsScreen> createState() => _FleetAndMerchantsScreenState();
}

class _FleetAndMerchantsScreenState extends State<FleetAndMerchantsScreen>
    with SingleTickerProviderStateMixin {
  late TabController _tabCtrl;

  @override
  void initState() {
    super.initState();
    _tabCtrl = TabController(length: 2, vsync: this, initialIndex: widget.initialTab.clamp(0, 1));
  }

  @override
  void didUpdateWidget(covariant FleetAndMerchantsScreen oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (oldWidget.initialTab != widget.initialTab) {
      _tabCtrl.animateTo(widget.initialTab.clamp(0, 1));
    }
  }

  @override
  void dispose() {
    _tabCtrl.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final p = AdminPalette.of(context);
    return Column(
      children: [
        Container(
          margin: const EdgeInsets.fromLTRB(14, 8, 14, 4),
          decoration: BoxDecoration(
            color: p.surface,
            borderRadius: BorderRadius.circular(14),
            border: Border.all(color: p.border),
          ),
          child: TabBar(
            controller: _tabCtrl,
            indicatorSize: TabBarIndicatorSize.tab,
            dividerColor: Colors.transparent,
            indicator: BoxDecoration(
              gradient: const LinearGradient(colors: [AdminPalette.purpleBright, AdminPalette.purple]),
              borderRadius: BorderRadius.circular(12),
            ),
            labelColor: Colors.white,
            unselectedLabelColor: p.muted,
            labelStyle: const TextStyle(fontWeight: FontWeight.w800, fontSize: 12.5),
            tabs: const [
              Tab(text: 'الكباتن والأسطول'),
              Tab(text: 'المتاجر والتجهيز'),
            ],
          ),
        ),
        Expanded(
          child: TabBarView(
            controller: _tabCtrl,
            children: [
              CaptainsFleetScreen(api: widget.api, user: widget.user),
              MerchantsPrepScreen(api: widget.api, user: widget.user),
            ],
          ),
        ),
      ],
    );
  }
}
