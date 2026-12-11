import 'dart:async';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import '../core/admin_api_client.dart';
import '../core/admin_theme.dart';
import '../core/report_file_saver.dart';
import '../widgets/admin_ui.dart';

class _UndoBatch {
  final String label;
  final List<Map<String, dynamic>> items;

  const _UndoBatch({
    required this.label,
    required this.items,
  });
}

/// مركز التسعير السريع للمنتجات (تطبيق الإدارة للموبايل):
/// - الجدول السريع: تعديل فوري للسعر مع حفظ تلقائي عند Enter/Next وانتقال تلقائي للمنتج التالي
/// - البحث الخاطف / الباركود: ابحث أو امسح الكود -> ادخل السعر -> حفظ فوري مع سجل وتراجع
/// - التعديل الجماعي: زيادة/خصم نسبة أو مبلغ ثابت + تقريب ذكي + معاينة قبل التطبيق
/// - تصدير Excel (.xlsx) واستيراد فروقات الأسعار السريع باللصق مع معاينة الفروقات
class RapidPricingScreen extends StatefulWidget {
  final OtlobhaAdminApi api;
  final AdminSessionUser user;
  final bool standalone;

  const RapidPricingScreen({
    super.key,
    required this.api,
    required this.user,
    this.standalone = false,
  });

  @override
  State<RapidPricingScreen> createState() => _RapidPricingScreenState();
}

class _RapidPricingScreenState extends State<RapidPricingScreen> {
  // Active tab: 0 = Inline Grid, 1 = Rapid Search / Barcode
  int _activeTab = 0;

  // Filters
  String _merchantId = 'all';
  String _categoryId = 'all';
  String _filterKind = 'all';
  final _searchCtrl = TextEditingController();
  Timer? _searchDebounce;

  // Core data
  bool _loading = true;
  String? _error;
  int _page = 1;
  int _totalPages = 1;
  int _totalCount = 0;
  Map<String, dynamic> _summary = {};
  List<Map<String, dynamic>> _items = [];
  List<Map<String, dynamic>> _merchants = [];
  List<Map<String, dynamic>> _categories = [];

  // Per-row controllers, focus nodes, and live save states
  final Map<String, TextEditingController> _baseCtrls = {};
  final Map<String, TextEditingController> _saleCtrls = {};
  final Map<String, FocusNode> _baseFocus = {};
  final Map<String, String> _rowState = {}; // idle | saving | saved | error
  final Map<String, String> _rowError = {};

  // Session Undo stack
  final List<_UndoBatch> _undoStack = [];
  bool _undoBusy = false;

  // Rapid Search / Barcode Mode state
  final _rapidQueryCtrl = TextEditingController();
  final _rapidBaseCtrl = TextEditingController();
  final _rapidSaleCtrl = TextEditingController();
  final _rapidQueryFocus = FocusNode();
  final _rapidBaseFocus = FocusNode();
  Timer? _rapidDebounce;
  bool _rapidLoading = false;
  bool _rapidSaving = false;
  List<Map<String, dynamic>> _rapidMatches = [];
  Map<String, dynamic>? _rapidSelected;
  final List<Map<String, dynamic>> _rapidHistory = [];

  @override
  void initState() {
    super.initState();
    _loadFiltersAndProducts();
  }

  @override
  void dispose() {
    _searchDebounce?.cancel();
    _rapidDebounce?.cancel();
    _searchCtrl.dispose();
    _rapidQueryCtrl.dispose();
    _rapidBaseCtrl.dispose();
    _rapidSaleCtrl.dispose();
    _rapidQueryFocus.dispose();
    _rapidBaseFocus.dispose();
    for (final c in _baseCtrls.values) {
      c.dispose();
    }
    for (final c in _saleCtrls.values) {
      c.dispose();
    }
    for (final f in _baseFocus.values) {
      f.dispose();
    }
    super.dispose();
  }

  double _toDouble(dynamic v) {
    if (v is num) return v.toDouble();
    return double.tryParse((v ?? '').toString().trim()) ?? 0;
  }

  String _fmtNum(dynamic v) {
    if (v == null) return '';
    final d = _toDouble(v);
    if (d == d.roundToDouble()) return d.toInt().toString();
    return d.toStringAsFixed(2);
  }

  void _syncRowControllers(List<Map<String, dynamic>> items) {
    final activeIds = items.map((e) => (e['id'] ?? '').toString()).toSet();
    final staleIds = _baseCtrls.keys.where((k) => !activeIds.contains(k)).toList();
    for (final id in staleIds) {
      _baseCtrls.remove(id)?.dispose();
      _saleCtrls.remove(id)?.dispose();
      _baseFocus.remove(id)?.dispose();
      _rowState.remove(id);
      _rowError.remove(id);
    }

    for (final item in items) {
      final id = (item['id'] ?? '').toString();
      final baseText = _fmtNum(item['base_price']);
      final saleText = item['sale_price'] != null ? _fmtNum(item['sale_price']) : '';

      if (!_baseCtrls.containsKey(id)) {
        _baseCtrls[id] = TextEditingController(text: baseText);
      } else if (_baseFocus[id]?.hasFocus != true) {
        _baseCtrls[id]!.text = baseText;
      }

      if (!_saleCtrls.containsKey(id)) {
        _saleCtrls[id] = TextEditingController(text: saleText);
      } else {
        _saleCtrls[id]!.text = saleText;
      }

      _baseFocus.putIfAbsent(id, () => FocusNode());
    }
  }

  Future<void> _loadFiltersAndProducts() async {
    setState(() {
      _loading = true;
      _error = null;
    });
    try {
      final results = await Future.wait([
        widget.api.fetchMerchantsOverview().catchError((_) => <String, dynamic>{}),
        widget.api.fetchCategories().catchError((_) => <Map<String, dynamic>>[]),
        widget.api.fetchRapidPricingProducts(
          merchantId: _merchantId,
          categoryId: _categoryId,
          q: _searchCtrl.text,
          filter: _filterKind,
          page: _page,
          limit: 40,
        ),
      ]);

      final merchantsRes = results[0] as Map<String, dynamic>;
      final rawMerchants = merchantsRes['merchants'];
      final parsedMerchants = rawMerchants is List
          ? rawMerchants.map((e) => Map<String, dynamic>.from(e as Map)).toList()
          : <Map<String, dynamic>>[];

      final cats = results[1] as List<Map<String, dynamic>>;
      final prodRes = results[2] as Map<String, dynamic>;
      final rawItems = prodRes['items'];
      final parsedItems = rawItems is List
          ? rawItems.map((e) => Map<String, dynamic>.from(e as Map)).toList()
          : <Map<String, dynamic>>[];

      _syncRowControllers(parsedItems);

      if (!mounted) return;
      setState(() {
        _merchants = parsedMerchants;
        _categories = cats;
        _items = parsedItems;
        _totalCount = (prodRes['total'] as num?)?.toInt() ?? parsedItems.length;
        _totalPages = (prodRes['total_pages'] as num?)?.toInt() ?? 1;
        _summary = prodRes['summary'] is Map
            ? Map<String, dynamic>.from(prodRes['summary'] as Map)
            : {};
        _loading = false;
      });
    } catch (e) {
      if (!mounted) return;
      setState(() {
        _error = e.toString();
        _loading = false;
      });
    }
  }

  Future<void> _loadProducts({int? targetPage}) async {
    final nextPage = targetPage ?? _page;
    setState(() {
      _loading = true;
      _error = null;
      _page = nextPage;
    });
    try {
      final prodRes = await widget.api.fetchRapidPricingProducts(
        merchantId: _merchantId,
        categoryId: _categoryId,
        q: _searchCtrl.text,
        filter: _filterKind,
        page: nextPage,
        limit: 40,
      );
      final rawItems = prodRes['items'];
      final parsedItems = rawItems is List
          ? rawItems.map((e) => Map<String, dynamic>.from(e as Map)).toList()
          : <Map<String, dynamic>>[];

      _syncRowControllers(parsedItems);

      if (!mounted) return;
      setState(() {
        _items = parsedItems;
        _totalCount = (prodRes['total'] as num?)?.toInt() ?? parsedItems.length;
        _totalPages = (prodRes['total_pages'] as num?)?.toInt() ?? 1;
        _summary = prodRes['summary'] is Map
            ? Map<String, dynamic>.from(prodRes['summary'] as Map)
            : {};
        _loading = false;
      });
    } catch (e) {
      if (!mounted) return;
      setState(() {
        _error = e.toString();
        _loading = false;
      });
    }
  }

  void _pushUndo(String label, List<Map<String, dynamic>> items) {
    if (items.isEmpty) return;
    setState(() {
      _undoStack.insert(0, _UndoBatch(label: label, items: items));
      if (_undoStack.length > 25) {
        _undoStack.removeLast();
      }
    });
  }

  Future<void> _handleUndoLatest() async {
    if (_undoStack.isEmpty || _undoBusy) return;
    final latest = _undoStack.first;
    setState(() => _undoBusy = true);
    try {
      final undoPayload = latest.items
          .map((item) => {
                'product_id': (item['product_id'] ?? item['id'] ?? '').toString(),
                'prev_base_price': _toDouble(item['prev_base_price']),
                'prev_sale_price': item['prev_sale_price'] == null ? null : _toDouble(item['prev_sale_price']),
                'prev_is_available': item['prev_is_available'] == true || item['prev_is_available'] == 1,
              })
          .toList();
      final res = await widget.api.undoRapidPricing(undoPayload);
      if (!mounted) return;
      setState(() {
        _undoStack.removeAt(0);
        _undoBusy = false;
      });
      final restored = (res['restored_count'] as num?)?.toInt() ?? undoPayload.length;
      showAdminSnack(context, 'تم التراجع واستعادة $restored منتج بنجاح');
      await _loadProducts();
    } catch (e) {
      if (!mounted) return;
      setState(() => _undoBusy = false);
      showAdminSnack(context, e.toString(), isError: true);
    }
  }

  Future<void> _saveRowPrice(
    Map<String, dynamic> row, {
    required int rowIndex,
    bool jumpNext = false,
  }) async {
    final id = (row['id'] ?? '').toString();
    final baseStr = (_baseCtrls[id]?.text ?? '').trim();
    final saleStr = (_saleCtrls[id]?.text ?? '').trim();

    final parsedBase = double.tryParse(baseStr);
    if (parsedBase == null || parsedBase < 0) {
      setState(() {
        _rowState[id] = 'error';
        _rowError[id] = 'سعر أساسي غير صالح';
      });
      return;
    }

    double? parsedSale;
    bool clearSale = false;
    if (saleStr.isEmpty) {
      clearSale = true;
    } else {
      parsedSale = double.tryParse(saleStr);
      if (parsedSale == null || parsedSale < 0) {
        setState(() {
          _rowState[id] = 'error';
          _rowError[id] = 'سعر عرض غير صالح';
        });
        return;
      }
      if (parsedSale > parsedBase) {
        setState(() {
          _rowState[id] = 'error';
          _rowError[id] = 'سعر العرض أكبر من الأساسي';
        });
        return;
      }
    }

    final prevBase = _toDouble(row['base_price']);
    final prevSale = row['sale_price'] == null ? null : _toDouble(row['sale_price']);
    final prevAvail = row['is_available'] == true || row['is_available'] == 1;

    final unchanged = (parsedBase - prevBase).abs() < 0.001 &&
        ((clearSale && prevSale == null) ||
            (!clearSale && parsedSale != null && prevSale != null && (parsedSale - prevSale).abs() < 0.001));

    if (unchanged) {
      if (jumpNext) _focusNextRow(rowIndex);
      return;
    }

    setState(() {
      _rowState[id] = 'saving';
      _rowError.remove(id);
    });

    try {
      final res = await widget.api.rapidUpdateProductPrice(
        id,
        basePrice: parsedBase,
        salePrice: clearSale ? null : parsedSale,
        clearSalePrice: clearSale,
      );
      if (!mounted) return;
      final updated = res['product'] is Map ? Map<String, dynamic>.from(res['product'] as Map) : null;
      setState(() {
        if (updated != null && rowIndex >= 0 && rowIndex < _items.length) {
          _items[rowIndex] = updated;
          _baseCtrls[id]?.text = _fmtNum(updated['base_price']);
          _saleCtrls[id]?.text = updated['sale_price'] != null ? _fmtNum(updated['sale_price']) : '';
        }
        _rowState[id] = 'saved';
      });

      _pushUndo('تعديل ${(row['name_ar'] ?? '').toString()}', [
        {
          'product_id': id,
          'name_ar': (row['name_ar'] ?? '').toString(),
          'prev_base_price': prevBase,
          'prev_sale_price': prevSale,
          'prev_is_available': prevAvail,
        },
      ]);

      if (jumpNext) _focusNextRow(rowIndex);

      Future.delayed(const Duration(seconds: 2), () {
        if (!mounted) return;
        if (_rowState[id] == 'saved') {
          setState(() => _rowState[id] = 'idle');
        }
      });
    } catch (e) {
      if (!mounted) return;
      setState(() {
        _rowState[id] = 'error';
        _rowError[id] = e.toString();
      });
    }
  }

  void _focusNextRow(int currentIndex) {
    final nextIdx = currentIndex + 1;
    if (nextIdx >= 0 && nextIdx < _items.length) {
      final nextId = (_items[nextIdx]['id'] ?? '').toString();
      final nextNode = _baseFocus[nextId];
      final nextCtrl = _baseCtrls[nextId];
      if (nextNode != null) {
        FocusScope.of(context).requestFocus(nextNode);
        if (nextCtrl != null) {
          nextCtrl.selection = TextSelection(baseOffset: 0, extentOffset: nextCtrl.text.length);
        }
      }
    } else {
      FocusScope.of(context).unfocus();
    }
  }

  Future<void> _toggleRowAvailability(Map<String, dynamic> row, int rowIndex, bool nextAvail) async {
    final id = (row['id'] ?? '').toString();
    final prevBase = _toDouble(row['base_price']);
    final prevSale = row['sale_price'] == null ? null : _toDouble(row['sale_price']);
    final prevAvail = row['is_available'] == true || row['is_available'] == 1;

    setState(() {
      _items[rowIndex] = {...row, 'is_available': nextAvail};
      _rowState[id] = 'saving';
    });

    try {
      await widget.api.rapidUpdateProductPrice(id, isAvailable: nextAvail);
      if (!mounted) return;
      setState(() => _rowState[id] = 'saved');
      _pushUndo('تغيير توفر ${(row['name_ar'] ?? '').toString()}', [
        {
          'product_id': id,
          'name_ar': (row['name_ar'] ?? '').toString(),
          'prev_base_price': prevBase,
          'prev_sale_price': prevSale,
          'prev_is_available': prevAvail,
        },
      ]);
      Future.delayed(const Duration(seconds: 2), () {
        if (mounted && _rowState[id] == 'saved') {
          setState(() => _rowState[id] = 'idle');
        }
      });
    } catch (e) {
      if (!mounted) return;
      setState(() {
        _items[rowIndex] = {...row, 'is_available': prevAvail};
        _rowState[id] = 'error';
        _rowError[id] = e.toString();
      });
    }
  }

  // ---- Rapid Search / Barcode Mode ----
  void _onRapidQueryChanged(String value) {
    _rapidDebounce?.cancel();
    if (value.trim().isEmpty) {
      setState(() {
        _rapidMatches = [];
        _rapidLoading = false;
      });
      return;
    }
    _rapidDebounce = Timer(const Duration(milliseconds: 220), () {
      _runRapidSearch(value.trim(), autoLockExact: false);
    });
  }

  Future<void> _runRapidSearch(String query, {bool autoLockExact = true}) async {
    if (query.isEmpty) return;
    setState(() => _rapidLoading = true);
    try {
      final res = await widget.api.fetchRapidPricingProducts(
        merchantId: _merchantId,
        q: query,
        page: 1,
        limit: 12,
      );
      final rawItems = res['items'];
      final matches = rawItems is List
          ? rawItems.map((e) => Map<String, dynamic>.from(e as Map)).toList()
          : <Map<String, dynamic>>[];

      if (!mounted) return;
      setState(() {
        _rapidMatches = matches;
        _rapidLoading = false;
      });

      if (autoLockExact && matches.isNotEmpty) {
        final qLower = query.toLowerCase();
        final exact = matches.firstWhere(
          (m) =>
              (m['barcode'] ?? '').toString().toLowerCase() == qLower ||
              (m['product_code'] ?? '').toString().toLowerCase() == qLower ||
              (m['merchant_sku'] ?? '').toString().toLowerCase() == qLower,
          orElse: () => matches.length == 1 ? matches.first : <String, dynamic>{},
        );
        if (exact.isNotEmpty) {
          _selectRapidProduct(exact);
        }
      }
    } catch (e) {
      if (!mounted) return;
      setState(() => _rapidLoading = false);
      showAdminSnack(context, e.toString(), isError: true);
    }
  }

  void _selectRapidProduct(Map<String, dynamic> item) {
    setState(() {
      _rapidSelected = item;
      _rapidBaseCtrl.text = _fmtNum(item['base_price']);
      _rapidSaleCtrl.text = item['sale_price'] != null ? _fmtNum(item['sale_price']) : '';
    });
    Future.delayed(const Duration(milliseconds: 50), () {
      if (!mounted) return;
      FocusScope.of(context).requestFocus(_rapidBaseFocus);
      _rapidBaseCtrl.selection = TextSelection(baseOffset: 0, extentOffset: _rapidBaseCtrl.text.length);
    });
  }

  Future<void> _saveRapidSelected() async {
    final item = _rapidSelected;
    if (item == null || _rapidSaving) return;

    final id = (item['id'] ?? '').toString();
    final parsedBase = double.tryParse(_rapidBaseCtrl.text.trim());
    if (parsedBase == null || parsedBase < 0) {
      showAdminSnack(context, 'يرجى إدخال سعر أساسي صالح', isError: true);
      return;
    }

    final saleText = _rapidSaleCtrl.text.trim();
    double? parsedSale;
    bool clearSale = false;
    if (saleText.isEmpty) {
      clearSale = true;
    } else {
      parsedSale = double.tryParse(saleText);
      if (parsedSale == null || parsedSale < 0 || parsedSale > parsedBase) {
        showAdminSnack(context, 'سعر العرض يجب أن يكون أقل من أو يساوي السعر الأساسي', isError: true);
        return;
      }
    }

    final prevBase = _toDouble(item['base_price']);
    final prevSale = item['sale_price'] == null ? null : _toDouble(item['sale_price']);
    final prevAvail = item['is_available'] == true || item['is_available'] == 1;

    setState(() => _rapidSaving = true);
    try {
      await widget.api.rapidUpdateProductPrice(
        id,
        basePrice: parsedBase,
        salePrice: clearSale ? null : parsedSale,
        clearSalePrice: clearSale,
      );
      if (!mounted) return;
      final histEntry = <String, dynamic>{
        'product_id': id,
        'name_ar': (item['name_ar'] ?? '').toString(),
        'merchant_name': (item['merchant_name'] ?? '').toString(),
        'prev_base_price': prevBase,
        'prev_sale_price': prevSale,
        'prev_is_available': prevAvail,
        'next_base_price': parsedBase,
        'next_sale_price': clearSale ? null : parsedSale,
      };

      _pushUndo('بحث خاطف: ${(item['name_ar'] ?? '').toString()}', [histEntry]);

      setState(() {
        _rapidSaving = false;
        _rapidHistory.insert(0, histEntry);
        if (_rapidHistory.length > 20) _rapidHistory.removeLast();
        _rapidSelected = null;
        _rapidQueryCtrl.clear();
        _rapidBaseCtrl.clear();
        _rapidSaleCtrl.clear();
        _rapidMatches = [];
      });

      showAdminSnack(context, 'تم حفظ السعر فوراً (${formatMoney(parsedBase)})');
      _loadProducts();

      Future.delayed(const Duration(milliseconds: 60), () {
        if (mounted) FocusScope.of(context).requestFocus(_rapidQueryFocus);
      });
    } catch (e) {
      if (!mounted) return;
      setState(() => _rapidSaving = false);
      showAdminSnack(context, e.toString(), isError: true);
    }
  }

  // ---- Bulk Price Adjustment Bottom Sheet ----
  Future<void> _openBulkAdjustSheet() async {
    String mode = 'percent_increase';
    String rounding = '0.5';
    final valueCtrl = TextEditingController(text: '5');
    final reasonCtrl = TextEditingController();
    bool previewing = false;
    bool applying = false;
    Map<String, dynamic>? previewData;

    await showModalBottomSheet<void>(
      context: context,
      isScrollControlled: true,
      backgroundColor: Colors.transparent,
      builder: (ctx) {
        final p = AdminPalette.of(ctx);
        return StatefulBuilder(
          builder: (ctx, setModalState) {
            final needsValue = mode != 'clear_sale';

            Future<void> runPreview() async {
              final val = needsValue ? (double.tryParse(valueCtrl.text.trim()) ?? -1) : 0.0;
              if (needsValue && val <= 0) {
                showAdminSnack(context, 'يرجى إدخال قيمة موجبة صالحة', isError: true);
                return;
              }
              setModalState(() => previewing = true);
              try {
                final res = await widget.api.previewRapidBulkPricing(
                  merchantId: _merchantId,
                  categoryId: _categoryId,
                  q: _searchCtrl.text,
                  filter: _filterKind,
                  mode: mode,
                  value: val,
                  rounding: rounding,
                );
                setModalState(() {
                  previewData = res;
                  previewing = false;
                });
              } catch (e) {
                setModalState(() => previewing = false);
                if (mounted) showAdminSnack(context, e.toString(), isError: true);
              }
            }

            Future<void> runApply() async {
              final val = needsValue ? (double.tryParse(valueCtrl.text.trim()) ?? -1) : 0.0;
              setModalState(() => applying = true);
              try {
                final res = await widget.api.applyRapidBulkPricing(
                  merchantId: _merchantId,
                  categoryId: _categoryId,
                  q: _searchCtrl.text,
                  filter: _filterKind,
                  mode: mode,
                  value: val,
                  rounding: rounding,
                  reason: reasonCtrl.text,
                );
                final updated = (res['updated_count'] as num?)?.toInt() ?? 0;
                final rawUndo = res['undo_items'];
                if (rawUndo is List && rawUndo.isNotEmpty) {
                  _pushUndo(
                    'تعديل جماعي ($updated منتج)',
                    rawUndo.map((e) => Map<String, dynamic>.from(e as Map)).toList(),
                  );
                }
                if (ctx.mounted) Navigator.of(ctx).pop();
                if (mounted) {
                  showAdminSnack(context, 'تم تحديث أسعار $updated منتج دفعة واحدة');
                  await _loadProducts();
                }
              } catch (e) {
                setModalState(() => applying = false);
                if (mounted) showAdminSnack(context, e.toString(), isError: true);
              }
            }

            final sampleList = previewData?['sample'] is List
                ? (previewData!['sample'] as List).map((e) => Map<String, dynamic>.from(e as Map)).toList()
                : <Map<String, dynamic>>[];

            return DraggableScrollableSheet(
              initialChildSize: 0.86,
              minChildSize: 0.55,
              maxChildSize: 0.95,
              expand: false,
              builder: (_, scrollCtrl) => Container(
                decoration: BoxDecoration(
                  color: p.surface,
                  borderRadius: const BorderRadius.vertical(top: Radius.circular(22)),
                  border: Border.all(color: p.border),
                ),
                child: ListView(
                  controller: scrollCtrl,
                  padding: EdgeInsets.fromLTRB(
                    16,
                    12,
                    16,
                    MediaQuery.of(ctx).viewInsets.bottom + 24,
                  ),
                  children: [
                    Center(
                      child: Container(
                        width: 42,
                        height: 4,
                        decoration: BoxDecoration(
                          color: p.muted.withValues(alpha: 0.4),
                          borderRadius: BorderRadius.circular(99),
                        ),
                      ),
                    ),
                    const SizedBox(height: 12),
                    Row(
                      children: [
                        const Icon(Icons.percent_rounded, color: AdminPalette.purpleGlow),
                        const SizedBox(width: 8),
                        Expanded(
                          child: Text(
                            'التعديل الجماعي للأسعار',
                            style: TextStyle(color: p.ink, fontSize: 16, fontWeight: FontWeight.w900),
                          ),
                        ),
                        IconButton(
                          onPressed: () => Navigator.of(ctx).pop(),
                          icon: Icon(Icons.close_rounded, color: p.muted),
                        ),
                      ],
                    ),
                    Text(
                      'ينطبق على الفلاتر الحالية (المتجر / القسم / البحث) مع معاينة الفروقات قبل الاعتماد.',
                      style: TextStyle(color: p.muted, fontSize: 12),
                    ),
                    const SizedBox(height: 12),
                    DropdownButtonFormField<String>(
                      value: mode,
                      dropdownColor: p.surface,
                      style: TextStyle(color: p.ink, fontSize: 13.5, fontWeight: FontWeight.w700),
                      decoration: const InputDecoration(labelText: 'نوع التعديل الجماعي'),
                      items: const [
                        DropdownMenuItem(value: 'percent_increase', child: Text('زيادة بنسبة مئوية (+%)')),
                        DropdownMenuItem(value: 'percent_decrease', child: Text('خصم بنسبة مئوية (-%)')),
                        DropdownMenuItem(value: 'fixed_increase', child: Text('زيادة بمبلغ ثابت (+ ج.م)')),
                        DropdownMenuItem(value: 'fixed_decrease', child: Text('خصم بمبلغ ثابت (- ج.م)')),
                        DropdownMenuItem(value: 'set_sale_percent', child: Text('تفعيل عرض خصم (% على سعر العرض)')),
                        DropdownMenuItem(value: 'clear_sale', child: Text('إلغاء جميع العروض (مسح سعر العرض)')),
                      ],
                      onChanged: (v) {
                        if (v != null) {
                          setModalState(() {
                            mode = v;
                            previewData = null;
                          });
                        }
                      },
                    ),
                    if (needsValue) ...[
                      const SizedBox(height: 10),
                      TextField(
                        controller: valueCtrl,
                        keyboardType: const TextInputType.numberWithOptions(decimal: true),
                        style: TextStyle(color: p.ink, fontWeight: FontWeight.w800),
                        decoration: InputDecoration(
                          labelText: mode.contains('percent') ? 'النسبة المئوية (%)' : 'المبلغ (ج.م)',
                          prefixIcon: Icon(mode.contains('percent') ? Icons.percent_rounded : Icons.attach_money_rounded),
                        ),
                        onChanged: (_) => setModalState(() => previewData = null),
                      ),
                    ],
                    const SizedBox(height: 10),
                    Text('التقريب الذكي للأسعار', style: TextStyle(color: p.muted, fontSize: 12, fontWeight: FontWeight.w700)),
                    const SizedBox(height: 6),
                    Wrap(
                      spacing: 6,
                      children: [
                        for (final opt in const [
                          ['none', 'بدون تقريب'],
                          ['0.5', 'أقرب 0.5 ج.م'],
                          ['1', 'أقرب 1 ج.م'],
                          ['5', 'أقرب 5 ج.م'],
                        ])
                          ChoiceChip(
                            label: Text(opt[1]),
                            selected: rounding == opt[0],
                            selectedColor: AdminPalette.purple,
                            labelStyle: TextStyle(
                              color: rounding == opt[0] ? Colors.white : p.ink,
                              fontWeight: FontWeight.w700,
                              fontSize: 12,
                            ),
                            onSelected: (_) => setModalState(() {
                              rounding = opt[0];
                              previewData = null;
                            }),
                          ),
                      ],
                    ),
                    const SizedBox(height: 10),
                    TextField(
                      controller: reasonCtrl,
                      style: TextStyle(color: p.ink),
                      decoration: const InputDecoration(
                        labelText: 'سبب التعديل (اختياري لسجل التدقيق)',
                        hintText: 'مثال: تحديث قائمة أسعار المورد',
                      ),
                    ),
                    const SizedBox(height: 12),
                    ElevatedButton.icon(
                      onPressed: previewing ? null : runPreview,
                      icon: previewing
                          ? const SizedBox(
                              width: 16,
                              height: 16,
                              child: CircularProgressIndicator(strokeWidth: 2, color: Colors.white),
                            )
                          : const Icon(Icons.visibility_rounded, size: 18),
                      label: Text(previewing ? 'جاري المعاينة...' : 'معاينة الأسعار قبل التطبيق'),
                      style: ElevatedButton.styleFrom(
                        backgroundColor: AdminPalette.blue,
                        foregroundColor: Colors.white,
                        minimumSize: const Size.fromHeight(44),
                      ),
                    ),
                    if (previewData != null) ...[
                      const SizedBox(height: 14),
                      Container(
                        padding: const EdgeInsets.all(12),
                        decoration: BoxDecoration(
                          color: p.surfaceAlt,
                          borderRadius: BorderRadius.circular(14),
                          border: Border.all(color: p.border),
                        ),
                        child: Column(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: [
                            Row(
                              mainAxisAlignment: MainAxisAlignment.spaceBetween,
                              children: [
                                Text(
                                  'سيتم تعديل ${previewData!['changed_count'] ?? 0} من ${previewData!['total_matched'] ?? 0} منتج',
                                  style: TextStyle(color: p.ink, fontWeight: FontWeight.w900, fontSize: 13),
                                ),
                                StatusPill(
                                  text: '${previewData!['avg_diff_pct'] ?? 0}%',
                                  color: AdminPalette.emerald,
                                ),
                              ],
                            ),
                            const SizedBox(height: 10),
                            if (sampleList.isEmpty)
                              Text('لا توجد تغييرات فعلية على المنتجات المطابقة.', style: TextStyle(color: p.muted, fontSize: 12))
                            else
                              ...sampleList.take(15).map((s) => Padding(
                                    padding: const EdgeInsets.only(bottom: 6),
                                    child: Row(
                                      children: [
                                        Expanded(
                                          child: Text(
                                            (s['name_ar'] ?? '').toString(),
                                            maxLines: 1,
                                            overflow: TextOverflow.ellipsis,
                                            style: TextStyle(color: p.ink, fontSize: 12.5, fontWeight: FontWeight.w700),
                                          ),
                                        ),
                                        Text(
                                          '${formatMoney(s['prev_base_price'])} ← ${formatMoney(s['next_base_price'])}',
                                          style: const TextStyle(
                                            color: AdminPalette.emerald,
                                            fontSize: 12,
                                            fontWeight: FontWeight.w800,
                                          ),
                                        ),
                                      ],
                                    ),
                                  )),
                            const SizedBox(height: 12),
                            if (((previewData!['changed_count'] as num?)?.toInt() ?? 0) > 0)
                              ElevatedButton.icon(
                                onPressed: applying ? null : runApply,
                                icon: applying
                                    ? const SizedBox(
                                        width: 16,
                                        height: 16,
                                        child: CircularProgressIndicator(strokeWidth: 2, color: Colors.white),
                                      )
                                    : const Icon(Icons.bolt_rounded, size: 18),
                                label: Text(applying ? 'جاري التطبيق...' : 'اعتماد وتطبيق التعديل الجماعي'),
                                style: ElevatedButton.styleFrom(
                                  backgroundColor: AdminPalette.emerald,
                                  foregroundColor: Colors.white,
                                  minimumSize: const Size.fromHeight(46),
                                ),
                              ),
                          ],
                        ),
                      ),
                    ],
                  ],
                ),
              ),
            );
          },
        );
      },
    );

    valueCtrl.dispose();
    reasonCtrl.dispose();
  }

  // ---- Excel Export & Paste Diff Re-Import Bottom Sheet ----
  Future<void> _openExcelSheet() async {
    final pasteCtrl = TextEditingController();
    bool exporting = false;
    bool previewing = false;
    bool applying = false;
    String? savedPath;
    Map<String, dynamic>? diffPreview;

    await showModalBottomSheet<void>(
      context: context,
      isScrollControlled: true,
      backgroundColor: Colors.transparent,
      builder: (ctx) {
        final p = AdminPalette.of(ctx);
        return StatefulBuilder(
          builder: (ctx, setModalState) {
            Future<void> exportXlsx() async {
              setModalState(() {
                exporting = true;
                savedPath = null;
              });
              try {
                final bytes = await widget.api.downloadRapidPricingExcelBytes(
                  merchantId: _merchantId,
                  categoryId: _categoryId,
                  q: _searchCtrl.text,
                  filter: _filterKind,
                );
                final fileName = ReportFileSaver.buildDatedFileName('otlobha_prices');
                final saved = await ReportFileSaver.saveExcelBytes(
                  bytes: bytes,
                  fileName: fileName,
                );
                setModalState(() {
                  exporting = false;
                  savedPath = saved.displayPath;
                });
                if (mounted) {
                  showAdminSnack(
                    context,
                    saved.savedToPublicDownloads
                        ? 'تم حفظ ملف الأسعار في ${saved.displayPath}'
                        : 'تم تصدير ملف Excel وحفظه على الجهاز',
                  );
                }
              } catch (e) {
                setModalState(() => exporting = false);
                if (mounted) showAdminSnack(context, e.toString(), isError: true);
              }
            }

            Future<void> copyCurrentAsTsv() async {
              final buf = StringBuffer('product_code\tname_ar\tbase_price\tsale_price\n');
              for (final item in _items) {
                final code = (item['product_code'] ?? item['barcode'] ?? item['id'] ?? '').toString();
                final name = (item['name_ar'] ?? '').toString().replaceAll('\t', ' ');
                final base = _fmtNum(item['base_price']);
                final sale = item['sale_price'] != null ? _fmtNum(item['sale_price']) : '';
                buf.writeln('$code\t$name\t$base\t$sale');
              }
              await Clipboard.setData(ClipboardData(text: buf.toString()));
              if (mounted) {
                showAdminSnack(context, 'تم نسخ ${_items.length} منتج كجدول جاهز للصق في Excel');
              }
            }

            Future<void> runExcelDiffPreview() async {
              if (pasteCtrl.text.trim().isEmpty) {
                showAdminSnack(context, 'الصق صفوف الأسعار أولاً', isError: true);
                return;
              }
              setModalState(() => previewing = true);
              try {
                final res = await widget.api.previewRapidExcelPricing(
                  rawText: pasteCtrl.text,
                  merchantId: _merchantId,
                );
                setModalState(() {
                  diffPreview = res;
                  previewing = false;
                });
              } catch (e) {
                setModalState(() => previewing = false);
                if (mounted) showAdminSnack(context, e.toString(), isError: true);
              }
            }

            Future<void> runExcelApply() async {
              final rawChanges = diffPreview?['changes'];
              if (rawChanges is! List || rawChanges.isEmpty) return;
              final changes = rawChanges.map((e) {
                final m = Map<String, dynamic>.from(e as Map);
                return {
                  'product_id': (m['product_id'] ?? '').toString(),
                  'base_price': _toDouble(m['next_base_price']),
                  'sale_price': m['next_sale_price'] == null ? null : _toDouble(m['next_sale_price']),
                  if (m['next_is_available'] != null) 'is_available': m['next_is_available'] == true,
                };
              }).toList();

              setModalState(() => applying = true);
              try {
                final res = await widget.api.applyRapidExcelPricing(
                  changes: changes,
                  reason: 'تحديث سريع عبر استيراد Excel من تطبيق الإدارة',
                );
                final updated = (res['updated_count'] as num?)?.toInt() ?? 0;
                final rawUndo = res['undo_items'];
                if (rawUndo is List && rawUndo.isNotEmpty) {
                  _pushUndo(
                    'استيراد Excel ($updated منتج)',
                    rawUndo.map((e) => Map<String, dynamic>.from(e as Map)).toList(),
                  );
                }
                if (ctx.mounted) Navigator.of(ctx).pop();
                if (mounted) {
                  showAdminSnack(context, 'تم تحديث $updated منتج من استيراد الأسعار بنجاح');
                  await _loadProducts();
                }
              } catch (e) {
                setModalState(() => applying = false);
                if (mounted) showAdminSnack(context, e.toString(), isError: true);
              }
            }

            final changesList = diffPreview?['changes'] is List
                ? (diffPreview!['changes'] as List).map((e) => Map<String, dynamic>.from(e as Map)).toList()
                : <Map<String, dynamic>>[];

            return DraggableScrollableSheet(
              initialChildSize: 0.88,
              minChildSize: 0.55,
              maxChildSize: 0.95,
              expand: false,
              builder: (_, scrollCtrl) => Container(
                decoration: BoxDecoration(
                  color: p.surface,
                  borderRadius: const BorderRadius.vertical(top: Radius.circular(22)),
                  border: Border.all(color: p.border),
                ),
                child: ListView(
                  controller: scrollCtrl,
                  padding: EdgeInsets.fromLTRB(
                    16,
                    12,
                    16,
                    MediaQuery.of(ctx).viewInsets.bottom + 24,
                  ),
                  children: [
                    Center(
                      child: Container(
                        width: 42,
                        height: 4,
                        decoration: BoxDecoration(
                          color: p.muted.withValues(alpha: 0.4),
                          borderRadius: BorderRadius.circular(99),
                        ),
                      ),
                    ),
                    const SizedBox(height: 12),
                    Row(
                      children: [
                        const Icon(Icons.table_view_rounded, color: AdminPalette.emerald),
                        const SizedBox(width: 8),
                        Expanded(
                          child: Text(
                            'تصدير واستيراد الأسعار (Excel)',
                            style: TextStyle(color: p.ink, fontSize: 16, fontWeight: FontWeight.w900),
                          ),
                        ),
                        IconButton(
                          onPressed: () => Navigator.of(ctx).pop(),
                          icon: Icon(Icons.close_rounded, color: p.muted),
                        ),
                      ],
                    ),
                    const SizedBox(height: 8),
                    Row(
                      children: [
                        Expanded(
                          child: ElevatedButton.icon(
                            onPressed: exporting ? null : exportXlsx,
                            icon: exporting
                                ? const SizedBox(
                                    width: 15,
                                    height: 15,
                                    child: CircularProgressIndicator(strokeWidth: 2, color: Colors.white),
                                  )
                                : const Icon(Icons.download_rounded, size: 18),
                            label: Text(exporting ? 'جاري التصدير...' : 'تنزيل Excel (.xlsx)'),
                            style: ElevatedButton.styleFrom(
                              backgroundColor: AdminPalette.emerald,
                              foregroundColor: Colors.white,
                            ),
                          ),
                        ),
                        const SizedBox(width: 8),
                        Expanded(
                          child: OutlinedButton.icon(
                            onPressed: copyCurrentAsTsv,
                            icon: const Icon(Icons.copy_rounded, size: 17),
                            label: const Text('نسخ كجدول'),
                          ),
                        ),
                      ],
                    ),
                    if (savedPath != null) ...[
                      const SizedBox(height: 8),
                      Container(
                        padding: const EdgeInsets.all(10),
                        decoration: BoxDecoration(
                          color: AdminPalette.emerald.withValues(alpha: 0.12),
                          borderRadius: BorderRadius.circular(10),
                          border: Border.all(color: AdminPalette.emerald.withValues(alpha: 0.35)),
                        ),
                        child: Text(
                          'تم حفظ الملف في:\n$savedPath',
                          style: const TextStyle(color: AdminPalette.emerald, fontSize: 11.5, fontWeight: FontWeight.w700),
                        ),
                      ),
                    ],
                    const SizedBox(height: 14),
                    Text(
                      'تحديث سريع باللصق من Excel / Google Sheets',
                      style: TextStyle(color: p.ink, fontSize: 13.5, fontWeight: FontWeight.w800),
                    ),
                    const SizedBox(height: 4),
                    Text(
                      'انسخ الأعمدة من Excel (الكود أو الباركود ثم السعر الأساسي ثم سعر العرض اختيارياً) والصقها هنا:',
                      style: TextStyle(color: p.muted, fontSize: 11.5),
                    ),
                    const SizedBox(height: 8),
                    TextField(
                      controller: pasteCtrl,
                      maxLines: 5,
                      style: TextStyle(color: p.ink, fontSize: 12.5),
                      decoration: const InputDecoration(
                        hintText: 'PRD-1001\t45\t39\nPRD-1002\t120',
                        alignLabelWithHint: true,
                      ),
                    ),
                    const SizedBox(height: 10),
                    ElevatedButton.icon(
                      onPressed: previewing ? null : runExcelDiffPreview,
                      icon: previewing
                          ? const SizedBox(
                              width: 15,
                              height: 15,
                              child: CircularProgressIndicator(strokeWidth: 2, color: Colors.white),
                            )
                          : const Icon(Icons.compare_arrows_rounded, size: 18),
                      label: Text(previewing ? 'جاري الفحص...' : 'فحص ومعاينة الفروقات'),
                      style: ElevatedButton.styleFrom(
                        backgroundColor: AdminPalette.purple,
                        foregroundColor: Colors.white,
                        minimumSize: const Size.fromHeight(44),
                      ),
                    ),
                    if (diffPreview != null) ...[
                      const SizedBox(height: 12),
                      Container(
                        padding: const EdgeInsets.all(12),
                        decoration: BoxDecoration(
                          color: p.surfaceAlt,
                          borderRadius: BorderRadius.circular(14),
                          border: Border.all(color: p.border),
                        ),
                        child: Column(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: [
                            Wrap(
                              spacing: 6,
                              runSpacing: 6,
                              children: [
                                StatusPill(
                                  text: 'تغييرات: ${changesList.length}',
                                  color: AdminPalette.emerald,
                                  solid: true,
                                ),
                                StatusPill(
                                  text: 'دون تغيير: ${diffPreview!['unchanged_count'] ?? 0}',
                                  color: AdminPalette.blue,
                                ),
                                StatusPill(
                                  text: 'غير موجود: ${diffPreview!['not_found_count'] ?? 0}',
                                  color: AdminPalette.orange,
                                ),
                                StatusPill(
                                  text: 'غير صالح: ${diffPreview!['invalid_count'] ?? 0}',
                                  color: AdminPalette.danger,
                                ),
                              ],
                            ),
                            const SizedBox(height: 10),
                            if (changesList.isEmpty)
                              Text('لا توجد فروقات أسعار جديدة للتطبيق.', style: TextStyle(color: p.muted, fontSize: 12))
                            else ...[
                              ...changesList.take(15).map((ch) => Padding(
                                    padding: const EdgeInsets.only(bottom: 6),
                                    child: Row(
                                      children: [
                                        Expanded(
                                          child: Text(
                                            (ch['name_ar'] ?? '').toString(),
                                            maxLines: 1,
                                            overflow: TextOverflow.ellipsis,
                                            style: TextStyle(color: p.ink, fontSize: 12.5, fontWeight: FontWeight.w700),
                                          ),
                                        ),
                                        Text(
                                          '${formatMoney(ch['prev_base_price'])} ← ${formatMoney(ch['next_base_price'])}',
                                          style: const TextStyle(
                                            color: AdminPalette.emerald,
                                            fontSize: 12,
                                            fontWeight: FontWeight.w800,
                                          ),
                                        ),
                                      ],
                                    ),
                                  )),
                              const SizedBox(height: 10),
                              ElevatedButton.icon(
                                onPressed: applying ? null : runExcelApply,
                                icon: applying
                                    ? const SizedBox(
                                        width: 15,
                                        height: 15,
                                        child: CircularProgressIndicator(strokeWidth: 2, color: Colors.white),
                                      )
                                    : const Icon(Icons.check_circle_rounded, size: 18),
                                label: Text(applying ? 'جاري التحديث...' : 'اعتماد وتطبيق ${changesList.length} تغيير'),
                                style: ElevatedButton.styleFrom(
                                  backgroundColor: AdminPalette.emerald,
                                  foregroundColor: Colors.white,
                                  minimumSize: const Size.fromHeight(44),
                                ),
                              ),
                            ],
                          ],
                        ),
                      ),
                    ],
                  ],
                ),
              ),
            );
          },
        );
      },
    );

    pasteCtrl.dispose();
  }

  Widget _buildBody(AdminPalette p) {
    final totalProds = (_summary['total_products'] as num?)?.toInt() ?? _totalCount;
    final onSaleCount = (_summary['on_sale_count'] as num?)?.toInt() ?? 0;
    final zeroCount = (_summary['zero_price_count'] as num?)?.toInt() ?? 0;

    return RefreshIndicator(
      onRefresh: () => _loadProducts(),
      child: ListView(
        padding: const EdgeInsets.fromLTRB(14, 10, 14, 28),
        children: [
          SkylineSectionBanner(
            title: 'مركز التسعير السريع',
            subtitle: '$totalProds منتج • $onSaleCount عليه عرض • $zeroCount بسعر 0',
            icon: Icons.bolt_rounded,
            iconColor: AdminPalette.warning,
          ),
          const SizedBox(height: 10),

          // Quick Action Row: Bulk Adjust + Excel + Undo
          Row(
            children: [
              Expanded(
                child: ElevatedButton.icon(
                  onPressed: _openBulkAdjustSheet,
                  icon: const Icon(Icons.percent_rounded, size: 17),
                  label: const Text('تعديل جماعي', style: TextStyle(fontSize: 12.5, fontWeight: FontWeight.w800)),
                  style: ElevatedButton.styleFrom(
                    backgroundColor: AdminPalette.purple,
                    foregroundColor: Colors.white,
                    padding: const EdgeInsets.symmetric(vertical: 11),
                  ),
                ),
              ),
              const SizedBox(width: 8),
              Expanded(
                child: ElevatedButton.icon(
                  onPressed: _openExcelSheet,
                  icon: const Icon(Icons.table_view_rounded, size: 17),
                  label: const Text('Excel تصدير/استيراد', style: TextStyle(fontSize: 12.5, fontWeight: FontWeight.w800)),
                  style: ElevatedButton.styleFrom(
                    backgroundColor: AdminPalette.emerald,
                    foregroundColor: Colors.white,
                    padding: const EdgeInsets.symmetric(vertical: 11),
                  ),
                ),
              ),
            ],
          ),

          if (_undoStack.isNotEmpty) ...[
            const SizedBox(height: 10),
            Container(
              padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 9),
              decoration: BoxDecoration(
                color: AdminPalette.orange.withValues(alpha: p.isDark ? 0.16 : 0.10),
                borderRadius: BorderRadius.circular(12),
                border: Border.all(color: AdminPalette.orange.withValues(alpha: 0.45)),
              ),
              child: Row(
                children: [
                  const Icon(Icons.history_rounded, color: AdminPalette.orange, size: 18),
                  const SizedBox(width: 8),
                  Expanded(
                    child: Text(
                      'آخر تعديل: ${_undoStack.first.label}',
                      maxLines: 1,
                      overflow: TextOverflow.ellipsis,
                      style: TextStyle(color: p.ink, fontSize: 12, fontWeight: FontWeight.w800),
                    ),
                  ),
                  TextButton.icon(
                    onPressed: _undoBusy ? null : _handleUndoLatest,
                    icon: _undoBusy
                        ? const SizedBox(width: 14, height: 14, child: CircularProgressIndicator(strokeWidth: 2))
                        : const Icon(Icons.undo_rounded, size: 16),
                    label: Text(_undoBusy ? 'جاري التراجع...' : 'تراجع (${_undoStack.length})'),
                    style: TextButton.styleFrom(
                      foregroundColor: AdminPalette.orange,
                      padding: const EdgeInsets.symmetric(horizontal: 8),
                    ),
                  ),
                ],
              ),
            ),
          ],

          const SizedBox(height: 10),
          // Mode Toggle: Inline Grid vs Rapid Search/Barcode
          Row(
            children: [
              Expanded(
                child: ChoiceChip(
                  label: const Center(child: Text('الجدول السريع (Enter)')),
                  selected: _activeTab == 0,
                  selectedColor: AdminPalette.purple,
                  labelStyle: TextStyle(
                    color: _activeTab == 0 ? Colors.white : p.ink,
                    fontWeight: FontWeight.w800,
                    fontSize: 12.5,
                  ),
                  onSelected: (_) => setState(() => _activeTab = 0),
                ),
              ),
              const SizedBox(width: 8),
              Expanded(
                child: ChoiceChip(
                  label: const Center(child: Text('البحث الخاطف / الباركود')),
                  selected: _activeTab == 1,
                  selectedColor: AdminPalette.orange,
                  labelStyle: TextStyle(
                    color: _activeTab == 1 ? Colors.white : p.ink,
                    fontWeight: FontWeight.w800,
                    fontSize: 12.5,
                  ),
                  onSelected: (_) {
                    setState(() => _activeTab = 1);
                    Future.delayed(const Duration(milliseconds: 80), () {
                      if (mounted) FocusScope.of(context).requestFocus(_rapidQueryFocus);
                    });
                  },
                ),
              ),
            ],
          ),

          const SizedBox(height: 10),
          if (_activeTab == 1) _buildRapidSearchMode(p) else _buildInlineGridMode(p),
        ],
      ),
    );
  }

  Widget _buildRapidSearchMode(AdminPalette p) {
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Container(
          padding: const EdgeInsets.all(14),
          decoration: BoxDecoration(
            color: p.surface,
            borderRadius: BorderRadius.circular(16),
            border: Border.all(color: p.border),
          ),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Text(
                'البحث الخاطف بالكود أو الباركود أو الاسم',
                style: TextStyle(color: p.ink, fontSize: 14, fontWeight: FontWeight.w900),
              ),
              const SizedBox(height: 4),
              Text(
                'ابحث عن المنتج واضغط Enter لقفله وتعديل سعره فوراً ثم الانتقال للمنتج التالي تلقائياً.',
                style: TextStyle(color: p.muted, fontSize: 11.5),
              ),
              const SizedBox(height: 10),
              TextField(
                controller: _rapidQueryCtrl,
                focusNode: _rapidQueryFocus,
                textInputAction: TextInputAction.search,
                style: TextStyle(color: p.ink, fontWeight: FontWeight.w700),
                onChanged: _onRapidQueryChanged,
                onSubmitted: (v) => _runRapidSearch(v.trim(), autoLockExact: true),
                decoration: InputDecoration(
                  hintText: 'امسح الباركود أو اكتب الكود أو اسم المنتج...',
                  prefixIcon: const Icon(Icons.qr_code_scanner_rounded),
                  suffixIcon: _rapidLoading
                      ? const Padding(
                          padding: EdgeInsets.all(12),
                          child: SizedBox(width: 16, height: 16, child: CircularProgressIndicator(strokeWidth: 2)),
                        )
                      : IconButton(
                          icon: const Icon(Icons.search_rounded),
                          onPressed: () => _runRapidSearch(_rapidQueryCtrl.text.trim(), autoLockExact: true),
                        ),
                ),
              ),
              if (_rapidSelected != null) ...[
                const SizedBox(height: 14),
                Container(
                  padding: const EdgeInsets.all(12),
                  decoration: BoxDecoration(
                    color: AdminPalette.emerald.withValues(alpha: p.isDark ? 0.14 : 0.08),
                    borderRadius: BorderRadius.circular(14),
                    border: Border.all(color: AdminPalette.emerald.withValues(alpha: 0.45)),
                  ),
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Row(
                        children: [
                          Expanded(
                            child: Column(
                              crossAxisAlignment: CrossAxisAlignment.start,
                              children: [
                                Text(
                                  (_rapidSelected!['name_ar'] ?? '').toString(),
                                  style: TextStyle(color: p.ink, fontSize: 15, fontWeight: FontWeight.w900),
                                ),
                                Text(
                                  '${_rapidSelected!['merchant_name'] ?? ''} • الحالي: ${formatMoney(_rapidSelected!['base_price'])}',
                                  style: TextStyle(color: p.muted, fontSize: 12),
                                ),
                              ],
                            ),
                          ),
                          IconButton(
                            onPressed: () => setState(() => _rapidSelected = null),
                            icon: Icon(Icons.close_rounded, color: p.muted, size: 18),
                          ),
                        ],
                      ),
                      const SizedBox(height: 10),
                      Row(
                        children: [
                          Expanded(
                            child: TextField(
                              controller: _rapidBaseCtrl,
                              focusNode: _rapidBaseFocus,
                              keyboardType: const TextInputType.numberWithOptions(decimal: true),
                              textInputAction: TextInputAction.done,
                              onSubmitted: (_) => _saveRapidSelected(),
                              style: TextStyle(color: p.ink, fontSize: 18, fontWeight: FontWeight.w900),
                              decoration: const InputDecoration(
                                labelText: 'السعر الأساسي الجديد (ج.م)',
                              ),
                            ),
                          ),
                          const SizedBox(width: 8),
                          Expanded(
                            child: TextField(
                              controller: _rapidSaleCtrl,
                              keyboardType: const TextInputType.numberWithOptions(decimal: true),
                              textInputAction: TextInputAction.done,
                              onSubmitted: (_) => _saveRapidSelected(),
                              style: TextStyle(color: p.ink, fontSize: 16, fontWeight: FontWeight.w800),
                              decoration: const InputDecoration(
                                labelText: 'سعر العرض (اختياري)',
                              ),
                            ),
                          ),
                        ],
                      ),
                      const SizedBox(height: 10),
                      ElevatedButton.icon(
                        onPressed: _rapidSaving ? null : _saveRapidSelected,
                        icon: _rapidSaving
                            ? const SizedBox(
                                width: 16,
                                height: 16,
                                child: CircularProgressIndicator(strokeWidth: 2, color: Colors.white),
                              )
                            : const Icon(Icons.check_rounded, size: 18),
                        label: Text(_rapidSaving ? 'جاري الحفظ...' : 'حفظ فوري والانتقال للتالي (Enter)'),
                        style: ElevatedButton.styleFrom(
                          backgroundColor: AdminPalette.emerald,
                          foregroundColor: Colors.white,
                          minimumSize: const Size.fromHeight(44),
                        ),
                      ),
                    ],
                  ),
                ),
              ] else if (_rapidMatches.isNotEmpty) ...[
                const SizedBox(height: 10),
                ..._rapidMatches.map((m) => InkWell(
                      onTap: () => _selectRapidProduct(m),
                      borderRadius: BorderRadius.circular(12),
                      child: Container(
                        margin: const EdgeInsets.only(bottom: 6),
                        padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 10),
                        decoration: BoxDecoration(
                          color: p.surfaceAlt,
                          borderRadius: BorderRadius.circular(12),
                          border: Border.all(color: p.border),
                        ),
                        child: Row(
                          children: [
                            Expanded(
                              child: Column(
                                crossAxisAlignment: CrossAxisAlignment.start,
                                children: [
                                  Text(
                                    (m['name_ar'] ?? '').toString(),
                                    style: TextStyle(color: p.ink, fontSize: 13.5, fontWeight: FontWeight.w800),
                                  ),
                                  Text(
                                    '${m['merchant_name'] ?? ''} • ${m['product_code'] ?? ''}',
                                    style: TextStyle(color: p.muted, fontSize: 11.5),
                                  ),
                                ],
                              ),
                            ),
                            Text(
                              formatMoney(m['base_price']),
                              style: const TextStyle(
                                color: AdminPalette.emerald,
                                fontSize: 13.5,
                                fontWeight: FontWeight.w900,
                              ),
                            ),
                          ],
                        ),
                      ),
                    )),
              ],
            ],
          ),
        ),
        if (_rapidHistory.isNotEmpty) ...[
          const SizedBox(height: 14),
          Text(
            'تعديلات الجلسة (${_rapidHistory.length})',
            style: TextStyle(color: p.ink, fontSize: 13.5, fontWeight: FontWeight.w900),
          ),
          const SizedBox(height: 8),
          ..._rapidHistory.map((h) => Container(
                margin: const EdgeInsets.only(bottom: 6),
                padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 9),
                decoration: BoxDecoration(
                  color: p.surface,
                  borderRadius: BorderRadius.circular(12),
                  border: Border.all(color: p.border),
                ),
                child: Row(
                  children: [
                    Expanded(
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          Text(
                            (h['name_ar'] ?? '').toString(),
                            style: TextStyle(color: p.ink, fontSize: 12.5, fontWeight: FontWeight.w800),
                          ),
                          Text(
                            '${formatMoney(h['prev_base_price'])} ← ${formatMoney(h['next_base_price'])}',
                            style: const TextStyle(
                              color: AdminPalette.emerald,
                              fontSize: 12,
                              fontWeight: FontWeight.w800,
                            ),
                          ),
                        ],
                      ),
                    ),
                    TextButton(
                      onPressed: () async {
                        try {
                          await widget.api.undoRapidPricing([
                            {
                              'product_id': (h['product_id'] ?? '').toString(),
                              'prev_base_price': _toDouble(h['prev_base_price']),
                              'prev_sale_price': h['prev_sale_price'] == null ? null : _toDouble(h['prev_sale_price']),
                              'prev_is_available': h['prev_is_available'] == true,
                            }
                          ]);
                          if (!mounted) return;
                          setState(() => _rapidHistory.remove(h));
                          showAdminSnack(context, 'تم التراجع عن تعديل ${(h['name_ar'] ?? '').toString()}');
                          _loadProducts();
                        } catch (e) {
                          if (mounted) showAdminSnack(context, e.toString(), isError: true);
                        }
                      },
                      child: const Text('تراجع'),
                    ),
                  ],
                ),
              )),
        ],
      ],
    );
  }

  Widget _buildInlineGridMode(AdminPalette p) {
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        // Store selector + search
        if (_merchants.isNotEmpty) ...[
          DropdownButtonFormField<String>(
            value: _merchantId,
            dropdownColor: p.surface,
            style: TextStyle(color: p.ink, fontSize: 13, fontWeight: FontWeight.w700),
            decoration: const InputDecoration(
              labelText: 'تصفية حسب المتجر / الصيدلية',
              prefixIcon: Icon(Icons.store_rounded, size: 19),
              isDense: true,
            ),
            items: [
              const DropdownMenuItem(value: 'all', child: Text('كل المتاجر والصيدليات')),
              ..._merchants.map((m) => DropdownMenuItem(
                    value: (m['id'] ?? '').toString(),
                    child: Text(
                      (m['name_ar'] ?? m['name'] ?? '').toString(),
                      overflow: TextOverflow.ellipsis,
                    ),
                  )),
            ],
            onChanged: (v) {
              if (v == null) return;
              setState(() => _merchantId = v);
              _loadProducts(targetPage: 1);
            },
          ),
          const SizedBox(height: 8),
        ],

        TextField(
          controller: _searchCtrl,
          style: TextStyle(color: p.ink),
          onChanged: (v) {
            _searchDebounce?.cancel();
            _searchDebounce = Timer(const Duration(milliseconds: 300), () {
              _loadProducts(targetPage: 1);
            });
          },
          onSubmitted: (_) => _loadProducts(targetPage: 1),
          decoration: InputDecoration(
            hintText: 'ابحث باسم المنتج أو الكود أو الباركود...',
            prefixIcon: const Icon(Icons.search_rounded),
            suffixIcon: _searchCtrl.text.isNotEmpty
                ? IconButton(
                    icon: const Icon(Icons.clear_rounded, size: 18),
                    onPressed: () {
                      _searchCtrl.clear();
                      _loadProducts(targetPage: 1);
                    },
                  )
                : null,
          ),
        ),
        const SizedBox(height: 8),

        // Quick filter chips
        SizedBox(
          height: 36,
          child: ListView(
            scrollDirection: Axis.horizontal,
            children: [
              for (final chip in const [
                ['all', 'الكل'],
                ['on_sale', 'عليه عرض'],
                ['zero_price', 'سعر 0'],
                ['unavailable', 'غير متاح'],
              ])
                Padding(
                  padding: const EdgeInsets.only(left: 6),
                  child: ChoiceChip(
                    label: Text(chip[1]),
                    selected: _filterKind == chip[0],
                    selectedColor: AdminPalette.purple,
                    labelStyle: TextStyle(
                      color: _filterKind == chip[0] ? Colors.white : p.ink,
                      fontWeight: FontWeight.w700,
                      fontSize: 12,
                    ),
                    onSelected: (_) {
                      setState(() => _filterKind = chip[0]);
                      _loadProducts(targetPage: 1);
                    },
                  ),
                ),
            ],
          ),
        ),

        if (_categories.isNotEmpty) ...[
          const SizedBox(height: 6),
          SizedBox(
            height: 36,
            child: ListView(
              scrollDirection: Axis.horizontal,
              children: [
                Padding(
                  padding: const EdgeInsets.only(left: 6),
                  child: ChoiceChip(
                    label: const Text('كل الأقسام'),
                    selected: _categoryId == 'all',
                    selectedColor: AdminPalette.blue,
                    labelStyle: TextStyle(
                      color: _categoryId == 'all' ? Colors.white : p.ink,
                      fontWeight: FontWeight.w700,
                      fontSize: 11.5,
                    ),
                    onSelected: (_) {
                      setState(() => _categoryId = 'all');
                      _loadProducts(targetPage: 1);
                    },
                  ),
                ),
                ..._categories.take(18).map((c) {
                  final cid = (c['id'] ?? '').toString();
                  final selected = _categoryId == cid;
                  return Padding(
                    padding: const EdgeInsets.only(left: 6),
                    child: ChoiceChip(
                      label: Text((c['name_ar'] ?? '').toString()),
                      selected: selected,
                      selectedColor: AdminPalette.blue,
                      labelStyle: TextStyle(
                        color: selected ? Colors.white : p.ink,
                        fontWeight: FontWeight.w700,
                        fontSize: 11.5,
                      ),
                      onSelected: (_) {
                        setState(() => _categoryId = cid);
                        _loadProducts(targetPage: 1);
                      },
                    ),
                  );
                }),
              ],
            ),
          ),
        ],

        const SizedBox(height: 10),
        if (_loading)
          const Padding(
            padding: EdgeInsets.symmetric(vertical: 36),
            child: Center(child: CircularProgressIndicator()),
          )
        else if (_error != null)
          Center(
            child: Padding(
              padding: const EdgeInsets.all(20),
              child: Column(
                children: [
                  Text(_error!, style: const TextStyle(color: AdminPalette.danger)),
                  const SizedBox(height: 8),
                  OutlinedButton(onPressed: () => _loadProducts(), child: const Text('إعادة المحاولة')),
                ],
              ),
            ),
          )
        else if (_items.isEmpty)
          const AdminEmptyState(
            icon: Icons.inventory_2_outlined,
            title: 'لا توجد منتجات مطابقة',
            subtitle: 'غيّر الفلتر أو ابحث بكلمة أو كود مختلف',
          )
        else ...[
          Padding(
            padding: const EdgeInsets.only(bottom: 6),
            child: Text(
              'عدّل السعر واضغط Enter / Next للحفظ الفوري والانتقال للمنتج التالي تلقائياً',
              style: TextStyle(color: p.muted, fontSize: 11.5, fontWeight: FontWeight.w600),
            ),
          ),
          ...List.generate(_items.length, (idx) {
            final row = _items[idx];
            final id = (row['id'] ?? '').toString();
            final avail = row['is_available'] == true || row['is_available'] == 1;
            final state = _rowState[id] ?? 'idle';
            final errMsg = _rowError[id];

            return Padding(
              padding: const EdgeInsets.only(bottom: 8),
              child: StatusAccentCard(
                accentColor: state == 'error'
                    ? AdminPalette.danger
                    : state == 'saved'
                        ? AdminPalette.emerald
                        : avail
                            ? AdminPalette.purple
                            : p.muted,
                padding: const EdgeInsets.all(11),
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Row(
                      children: [
                        Expanded(
                          child: Column(
                            crossAxisAlignment: CrossAxisAlignment.start,
                            children: [
                              Text(
                                (row['name_ar'] ?? '').toString(),
                                style: TextStyle(color: p.ink, fontSize: 13.5, fontWeight: FontWeight.w900),
                              ),
                              Text(
                                '${row['merchant_name'] ?? 'متجر'} • ${row['category_name'] ?? ''}'
                                '${(row['product_code'] ?? '').toString().isNotEmpty ? ' • ${row['product_code']}' : ''}',
                                maxLines: 1,
                                overflow: TextOverflow.ellipsis,
                                style: TextStyle(color: p.muted, fontSize: 11),
                              ),
                            ],
                          ),
                        ),
                        if (state == 'saving')
                          const SizedBox(width: 18, height: 18, child: CircularProgressIndicator(strokeWidth: 2))
                        else if (state == 'saved')
                          const Icon(Icons.check_circle_rounded, color: AdminPalette.emerald, size: 20)
                        else if (state == 'error')
                          const Icon(Icons.error_rounded, color: AdminPalette.danger, size: 20),
                        Switch(
                          value: avail,
                          activeColor: AdminPalette.emerald,
                          onChanged: (next) => _toggleRowAvailability(row, idx, next),
                        ),
                      ],
                    ),
                    const SizedBox(height: 8),
                    Row(
                      children: [
                        Expanded(
                          child: TextField(
                            controller: _baseCtrls[id],
                            focusNode: _baseFocus[id],
                            keyboardType: const TextInputType.numberWithOptions(decimal: true),
                            textInputAction: TextInputAction.next,
                            onSubmitted: (_) => _saveRowPrice(row, rowIndex: idx, jumpNext: true),
                            style: TextStyle(color: p.ink, fontSize: 14, fontWeight: FontWeight.w900),
                            decoration: const InputDecoration(
                              labelText: 'السعر (ج.م)',
                              isDense: true,
                              contentPadding: EdgeInsets.symmetric(horizontal: 10, vertical: 10),
                            ),
                          ),
                        ),
                        const SizedBox(width: 8),
                        Expanded(
                          child: TextField(
                            controller: _saleCtrls[id],
                            keyboardType: const TextInputType.numberWithOptions(decimal: true),
                            textInputAction: TextInputAction.done,
                            onSubmitted: (_) => _saveRowPrice(row, rowIndex: idx, jumpNext: true),
                            style: TextStyle(color: p.ink, fontSize: 13.5, fontWeight: FontWeight.w800),
                            decoration: const InputDecoration(
                              labelText: 'عرض (اختياري)',
                              isDense: true,
                              contentPadding: EdgeInsets.symmetric(horizontal: 10, vertical: 10),
                            ),
                          ),
                        ),
                        const SizedBox(width: 6),
                        SizedBox(
                          height: 42,
                          width: 42,
                          child: IconButton(
                            onPressed: () => _saveRowPrice(row, rowIndex: idx, jumpNext: false),
                            tooltip: 'حفظ فوري',
                            style: IconButton.styleFrom(
                              backgroundColor: AdminPalette.emerald.withValues(alpha: 0.16),
                              foregroundColor: AdminPalette.emerald,
                              shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(10)),
                            ),
                            icon: const Icon(Icons.check_rounded, size: 20),
                          ),
                        ),
                      ],
                    ),
                    if (errMsg != null && errMsg.isNotEmpty) ...[
                      const SizedBox(height: 4),
                      Text(errMsg, style: const TextStyle(color: AdminPalette.danger, fontSize: 11, fontWeight: FontWeight.w700)),
                    ],
                  ],
                ),
              ),
            );
          }),

          // Pagination controls
          if (_totalPages > 1) ...[
            const SizedBox(height: 8),
            Row(
              mainAxisAlignment: MainAxisAlignment.center,
              children: [
                OutlinedButton(
                  onPressed: _page > 1 ? () => _loadProducts(targetPage: _page - 1) : null,
                  child: const Text('السابق'),
                ),
                Padding(
                  padding: const EdgeInsets.symmetric(horizontal: 14),
                  child: Text(
                    'صفحة $_page من $_totalPages',
                    style: TextStyle(color: p.ink, fontSize: 12.5, fontWeight: FontWeight.w800),
                  ),
                ),
                OutlinedButton(
                  onPressed: _page < _totalPages ? () => _loadProducts(targetPage: _page + 1) : null,
                  child: const Text('التالي'),
                ),
              ],
            ),
          ],
        ],
      ],
    );
  }

  @override
  Widget build(BuildContext context) {
    final p = AdminPalette.of(context);
    final body = _buildBody(p);
    if (!widget.standalone) return body;
    return Scaffold(
      backgroundColor: p.bg,
      appBar: AppBar(
        title: const Text('مركز التسعير السريع'),
      ),
      body: body,
    );
  }
}
