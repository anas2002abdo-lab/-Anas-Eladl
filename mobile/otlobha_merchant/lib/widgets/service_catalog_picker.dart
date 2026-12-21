import 'package:flutter/material.dart';
import 'package:geolocator/geolocator.dart';

/// Helpers shared by provider registration and profile editing.
bool catalogIsActive(Map<String, dynamic> row) =>
    row['is_active'] != false &&
    row['is_active'] != 0 &&
    row['is_active'] != '0';

bool catalogWarrantyAllowed(Map<String, dynamic> row) =>
    row['warranty_allowed'] == true ||
    row['warranty_allowed'] == 1 ||
    row['warranty_allowed'] == '1';

String catalogSectionIdOf(Map<String, dynamic> service) =>
    (service['section_id'] ?? service['category_id'] ?? '').toString();

/// Searchable multi-select over the full services catalog (the 135),
/// grouped by section. Hidden services (is_active=false) are shown
/// disabled so a provider sees they exist but cannot pick them.
class ServiceCatalogPicker extends StatefulWidget {
  final List<Map<String, dynamic>> sections;
  final List<Map<String, dynamic>> services;
  final Set<String> selectedIds;
  final ValueChanged<Set<String>> onChanged;

  const ServiceCatalogPicker({
    super.key,
    required this.sections,
    required this.services,
    required this.selectedIds,
    required this.onChanged,
  });

  @override
  State<ServiceCatalogPicker> createState() => _ServiceCatalogPickerState();
}

class _ServiceCatalogPickerState extends State<ServiceCatalogPicker> {
  final TextEditingController _searchCtrl = TextEditingController();
  String _query = '';

  @override
  void dispose() {
    _searchCtrl.dispose();
    super.dispose();
  }

  String _sectionName(String id) {
    for (final s in widget.sections) {
      if (s['id'].toString() == id) return (s['name_ar'] ?? '').toString();
    }
    return '';
  }

  @override
  Widget build(BuildContext context) {
    final q = _query.trim();
    final visible = widget.services.where((s) {
      if (q.isEmpty) return true;
      final name = (s['name_ar'] ?? s['name'] ?? '').toString();
      return name.contains(q) ||
          _sectionName(catalogSectionIdOf(s)).contains(q);
    }).toList();

    // Group by section, preserving catalog order.
    final groups = <String, List<Map<String, dynamic>>>{};
    for (final s in visible) {
      groups.putIfAbsent(catalogSectionIdOf(s), () => []).add(s);
    }
    final orderedSectionIds = <String>[
      for (final s in widget.sections)
        if (groups.containsKey(s['id'].toString())) s['id'].toString(),
      for (final id in groups.keys)
        if (!widget.sections.any((s) => s['id'].toString() == id)) id,
    ];

    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        TextField(
          controller: _searchCtrl,
          onChanged: (v) => setState(() => _query = v),
          decoration: InputDecoration(
            labelText: 'ابحث في الخدمات (${widget.services.length} خدمة)',
            hintText: 'مثال: سباك، تكييف، كاوتش…',
            prefixIcon: const Icon(Icons.search),
            border: const OutlineInputBorder(),
            isDense: true,
          ),
        ),
        const SizedBox(height: 8),
        Text(
          widget.selectedIds.isEmpty
              ? 'لسه ما اخترتش أي وظيفة — اختار واحدة على الأقل، وتقدر تختار كذا وظيفة.'
              : 'اخترت ${widget.selectedIds.length} وظيفة',
          style: TextStyle(
            fontSize: 12.5,
            fontWeight: FontWeight.w800,
            color: widget.selectedIds.isEmpty
                ? const Color(0xFFB45309)
                : const Color(0xFF0F766E),
          ),
        ),
        if (widget.selectedIds.isNotEmpty) ...[
          const SizedBox(height: 6),
          Wrap(
            spacing: 6,
            runSpacing: 6,
            children: [
              for (final s in widget.services.where(
                  (s) => widget.selectedIds.contains(s['id'].toString())))
                Chip(
                  label: Text((s['name_ar'] ?? '').toString(),
                      style: const TextStyle(fontSize: 11.5)),
                  deleteIcon: const Icon(Icons.close, size: 15),
                  onDeleted: () {
                    final next = Set<String>.from(widget.selectedIds)
                      ..remove(s['id'].toString());
                    widget.onChanged(next);
                  },
                ),
            ],
          ),
        ],
        const SizedBox(height: 8),
        Container(
          constraints: const BoxConstraints(maxHeight: 380),
          decoration: BoxDecoration(
            border: Border.all(color: const Color(0xFFE2E8F0)),
            borderRadius: BorderRadius.circular(12),
          ),
          child: visible.isEmpty
              ? const Padding(
                  padding: EdgeInsets.all(18),
                  child: Center(child: Text('مفيش خدمة مطابقة لبحثك')),
                )
              : ListView(
                  shrinkWrap: true,
                  children: [
                    for (final sectionId in orderedSectionIds) ...[
                      Container(
                        width: double.infinity,
                        padding: const EdgeInsets.symmetric(
                            horizontal: 12, vertical: 7),
                        color: const Color(0xFFF1F5F9),
                        child: Text(
                          _sectionName(sectionId).isEmpty
                              ? 'خدمات أخرى'
                              : _sectionName(sectionId),
                          style: const TextStyle(
                              fontWeight: FontWeight.w900, fontSize: 12.5),
                        ),
                      ),
                      for (final s in groups[sectionId]!)
                        Builder(builder: (_) {
                          final id = s['id'].toString();
                          final active = catalogIsActive(s);
                          final checked = widget.selectedIds.contains(id);
                          return CheckboxListTile(
                            dense: true,
                            value: checked,
                            onChanged: active
                                ? (v) {
                                    final next =
                                        Set<String>.from(widget.selectedIds);
                                    if (v == true) {
                                      next.add(id);
                                    } else {
                                      next.remove(id);
                                    }
                                    widget.onChanged(next);
                                  }
                                : null,
                            title: Text(
                              (s['name_ar'] ?? s['name'] ?? '').toString(),
                              style: TextStyle(
                                fontSize: 13,
                                color: active ? null : Colors.grey,
                                decoration:
                                    active ? null : TextDecoration.lineThrough,
                              ),
                            ),
                            subtitle: !active
                                ? const Text('مخفية حاليًا من الإدارة',
                                    style: TextStyle(fontSize: 11))
                                : catalogWarrantyAllowed(s)
                                    ? const Text('متاح عليها ضمان',
                                        style: TextStyle(
                                            fontSize: 11,
                                            color: Color(0xFF0F766E)))
                                    : null,
                            controlAffinity: ListTileControlAffinity.leading,
                          );
                        }),
                    ],
                  ],
                ),
        ),
      ],
    );
  }
}

/// Captures the current GPS position; returns null with a user-facing
/// message in [error] when permission/service is unavailable.
Future<({double lat, double lng})?> captureCurrentLocation(
  BuildContext context, {
  required void Function(String message) onError,
}) async {
  try {
    final serviceOn = await Geolocator.isLocationServiceEnabled();
    if (!serviceOn) {
      onError('شغّل خدمة الموقع (GPS) في موبايلك الأول.');
      return null;
    }
    var permission = await Geolocator.checkPermission();
    if (permission == LocationPermission.denied) {
      permission = await Geolocator.requestPermission();
    }
    if (permission == LocationPermission.denied ||
        permission == LocationPermission.deniedForever) {
      onError('محتاجين إذن الموقع عشان نحدد مكانك. فعّله من إعدادات التطبيق.');
      return null;
    }
    final pos = await Geolocator.getCurrentPosition(
      locationSettings: const LocationSettings(accuracy: LocationAccuracy.high),
    ).timeout(const Duration(seconds: 20));
    return (lat: pos.latitude, lng: pos.longitude);
  } catch (_) {
    onError('تعذر تحديد موقعك دلوقتي، جرّب تاني.');
    return null;
  }
}
