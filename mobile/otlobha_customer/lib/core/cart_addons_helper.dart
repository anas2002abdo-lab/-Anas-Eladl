import 'dart:convert';

String normalizeAddonLabelKey(String label) {
  return label.trim().toLowerCase().replaceAll(RegExp(r'\s+'), ' ');
}

List<Map<String, dynamic>> normalizeProductAddonsList(dynamic rawAddons, [dynamic rawText]) {
  final out = <Map<String, dynamic>>[];
  final seen = <String>{};

  void addOption(String labelRaw, double priceRaw) {
    final label = labelRaw.trim();
    if (label.isEmpty) return;
    final key = normalizeAddonLabelKey(label);
    if (seen.contains(key)) return;
    seen.add(key);
    final safePrice = priceRaw.isFinite && priceRaw > 0
        ? double.parse(priceRaw.toStringAsFixed(2))
        : 0.0;
    out.add({
      'label': label,
      'name_ar': label,
      'price': safePrice,
    });
  }

  dynamic source = rawAddons;
  if (source is String && source.trim().isNotEmpty) {
    try {
      source = jsonDecode(source.trim());
    } catch (_) {
      source = null;
    }
  }

  if (source is List) {
    for (final entry in source) {
      if (entry is Map) {
        final label = (entry['label'] ?? entry['name_ar'] ?? entry['name'] ?? '').toString();
        final pRaw = entry['price'];
        final price = pRaw is num ? pRaw.toDouble() : (double.tryParse('${pRaw ?? 0}') ?? 0.0);
        addOption(label, price);
      } else if (entry is String && entry.trim().isNotEmpty) {
        final idx = entry.lastIndexOf(':');
        if (idx > 0) {
          final label = entry.substring(0, idx);
          final price = double.tryParse(entry.substring(idx + 1).trim()) ?? 0.0;
          addOption(label, price);
        } else {
          addOption(entry, 0.0);
        }
      }
    }
  }

  if (out.isEmpty && rawText != null) {
    final text = rawText.toString().trim();
    if (text.isNotEmpty) {
      final parts = text.split(RegExp(r'[\n,،]+'));
      for (final part in parts) {
        final cleaned = part.trim();
        if (cleaned.isEmpty) continue;
        final colonIdx = cleaned.lastIndexOf(':');
        if (colonIdx > 0) {
          final label = cleaned.substring(0, colonIdx);
          final price = double.tryParse(cleaned.substring(colonIdx + 1).trim()) ?? 0.0;
          addOption(label, price);
        } else {
          addOption(cleaned, 0.0);
        }
      }
    }
  }

  return out;
}

List<Map<String, dynamic>> extractProductAddons(
  Map<String, dynamic> product, {
  Map<String, dynamic>? fallbackPreview,
}) {
  final primary = normalizeProductAddonsList(product['addons'], product['addons_text']);
  if (primary.isNotEmpty) return primary;
  if (fallbackPreview != null) {
    return normalizeProductAddonsList(fallbackPreview['addons'], fallbackPreview['addons_text']);
  }
  return const [];
}

List<Map<String, dynamic>> extractSelectedAddons(Map<String, dynamic> product) {
  return normalizeProductAddonsList(product['selected_addons']);
}

double computeAddonsTotal(List<Map<String, dynamic>> addons) {
  double sum = 0;
  for (final a in addons) {
    final p = a['price'];
    final v = p is num ? p.toDouble() : (double.tryParse('${p ?? 0}') ?? 0.0);
    if (v.isFinite && v > 0) sum += v;
  }
  return double.parse(sum.toStringAsFixed(2));
}

String makeCartLineKey(String productId, List<Map<String, dynamic>> selectedAddons) {
  final cleanId = productId.trim();
  if (cleanId.isEmpty || selectedAddons.isEmpty) return cleanId;
  final keys = selectedAddons
      .map((a) => normalizeAddonLabelKey((a['label'] ?? a['name_ar'] ?? '').toString()))
      .where((k) => k.isNotEmpty)
      .toSet()
      .toList()
    ..sort();
  if (keys.isEmpty) return cleanId;
  return '$cleanId::${Uri.encodeComponent(keys.join('|'))}';
}

String baseProductIdFromCartKey(String cartKey) {
  final idx = cartKey.indexOf('::');
  if (idx < 0) return cartKey;
  return cartKey.substring(0, idx);
}

int getCartProductTotalQty(Map<String, int> cart, String productId) {
  final cleanId = productId.trim();
  if (cleanId.isEmpty || cart.isEmpty) return 0;
  int total = 0;
  for (final entry in cart.entries) {
    if (entry.value > 0 && baseProductIdFromCartKey(entry.key) == cleanId) {
      total += entry.value;
    }
  }
  return total;
}

String formatAddonPriceTag(double price) {
  if (!price.isFinite || price <= 0) return 'مجانًا';
  final pStr = price == price.roundToDouble() ? '${price.toInt()}' : price.toStringAsFixed(2);
  return '+$pStr ج.م';
}

String formatSelectedAddonsSummary(List<Map<String, dynamic>> addons) {
  if (addons.isEmpty) return '';
  return addons.map((a) {
    final label = (a['label'] ?? a['name_ar'] ?? '').toString().trim();
    final p = a['price'] is num ? (a['price'] as num).toDouble() : (double.tryParse('${a['price'] ?? 0}') ?? 0.0);
    return p > 0 ? '$label (${formatAddonPriceTag(p)})' : '$label (مجانًا)';
  }).join(' + ');
}

String formatMerchantAddonsTextCustomer(List<Map<String, dynamic>> addons) {
  return addons
      .where((a) => (a['label'] ?? a['name_ar'] ?? '').toString().trim().isNotEmpty)
      .map((a) {
        final label = (a['label'] ?? a['name_ar'] ?? '').toString().trim();
        final p = a['price'] is num ? (a['price'] as num).toDouble() : (double.tryParse('${a['price'] ?? 0}') ?? 0.0);
        final pStr = p == p.roundToDouble() ? '${p.toInt()}' : p.toStringAsFixed(2);
        return '$label:${p > 0 ? pStr : '0'}';
      })
      .join(', ');
}
