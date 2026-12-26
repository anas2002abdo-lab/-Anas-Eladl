import 'dart:convert';
import 'package:flutter/material.dart';
import 'package:image_picker/image_picker.dart';
import '../core/api_client.dart';
import '../core/safe_camera_picker.dart';
import '../widgets/cached_catalog_image.dart';

/// Authorized Customer-App Admin Sheet (strictly shown only when api.canAdminEditProducts == true,
/// i.e. anas2002abdo@gmail.com) to manage Platform Main Categories, their images, order, visibility,
/// and linking to stores / store internal categories.
class AdminMainCategoriesSheet extends StatefulWidget {
  final OtlobhaCustomerApi api;

  const AdminMainCategoriesSheet({
    super.key,
    required this.api,
  });

  static Future<bool> show(BuildContext context, OtlobhaCustomerApi api) async {
    if (!api.canAdminEditProducts) return false;
    final changed = await showModalBottomSheet<bool>(
      context: context,
      isScrollControlled: true,
      backgroundColor: Colors.transparent,
      builder: (_) => AdminMainCategoriesSheet(api: api),
    );
    return changed == true;
  }

  @override
  State<AdminMainCategoriesSheet> createState() => _AdminMainCategoriesSheetState();
}

class _AdminMainCategoriesSheetState extends State<AdminMainCategoriesSheet> {
  static const List<Map<String, String>> _iconOptions = [
    {'key': 'offers', 'label': 'عروض'},
    {'key': 'shopping_basket', 'label': 'سوبر ماركت'},
    {'key': 'meat', 'label': 'لحوم'},
    {'key': 'produce', 'label': 'خضار وفاكهة'},
    {'key': 'fish', 'label': 'أسماك'},
    {'key': 'detergents', 'label': 'منظفات'},
    {'key': 'electronics', 'label': 'إلكترونيات'},
    {'key': 'perfumes', 'label': 'عطور'},
    {'key': 'restaurants', 'label': 'مطاعم'},
    {'key': 'home', 'label': 'أدوات منزلية'},
    {'key': 'clothing', 'label': 'ملابس'},
    {'key': 'general', 'label': 'عام'},
  ];

  static const List<String> _accentPresets = [
    '#A92224',
    '#DC2626',
    '#15803D',
    '#0369A1',
    '#0284C7',
    '#1D4ED8',
    '#7E22CE',
    '#EA580C',
    '#B45309',
    '#BE185D',
    '#334155',
  ];

  int _tabIndex = 0; // 0 = Main Categories & Images, 1 = Links
  bool _loading = true;
  bool _saving = false;
  bool _didChange = false;
  String? _error;

  List<Map<String, dynamic>> _mainCategories = [];
  List<Map<String, dynamic>> _merchants = [];

  // Category Editor state
  bool _editorOpen = false;
  String? _editingId;
  final _nameArCtrl = TextEditingController();
  final _nameEnCtrl = TextEditingController();
  final _descArCtrl = TextEditingController();
  final _imageUrlCtrl = TextEditingController();
  String _iconKey = 'general';
  String _accentColor = '#A92224';
  bool _isActive = true;

  // Links state
  String _selectedMainCatId = '';
  bool _loadingLinks = false;
  List<Map<String, dynamic>> _merchantLinks = [];
  List<Map<String, dynamic>> _internalLinks = [];

  final _merchantSearchCtrl = TextEditingController();
  final _internalCatSearchCtrl = TextEditingController();
  String _pickedMerchantId = '';
  bool _includeAllCategories = true;
  bool _includeDescendants = true;
  bool _loadingMerchantCats = false;
  List<Map<String, dynamic>> _merchantInternalCats = [];
  final Set<String> _selectedInternalCatIds = {};

  @override
  void initState() {
    super.initState();
    _loadAll();
  }

  @override
  void dispose() {
    _nameArCtrl.dispose();
    _nameEnCtrl.dispose();
    _descArCtrl.dispose();
    _imageUrlCtrl.dispose();
    _merchantSearchCtrl.dispose();
    _internalCatSearchCtrl.dispose();
    super.dispose();
  }

  Future<void> _loadAll() async {
    setState(() {
      _loading = true;
      _error = null;
    });
    try {
      final res = await widget.api.adminGetMainCategories();
      if (!mounted) return;
      final cats = ((res['main_categories'] as List?) ?? [])
          .whereType<Map>()
          .map((e) => Map<String, dynamic>.from(e))
          .toList();
      final mers = ((res['merchants'] as List?) ?? [])
          .whereType<Map>()
          .map((e) => Map<String, dynamic>.from(e))
          .toList();

      String nextSelected = _selectedMainCatId;
      if (nextSelected.isEmpty || !cats.any((c) => (c['id'] ?? '').toString() == nextSelected)) {
        final firstNonGen = cats.cast<Map<String, dynamic>?>().firstWhere(
              (c) => c != null && c['is_general'] != true && c['is_general'] != 1,
              orElse: () => cats.isNotEmpty ? cats.first : null,
            );
        nextSelected = firstNonGen != null ? (firstNonGen['id'] ?? '').toString() : '';
      }

      setState(() {
        _mainCategories = cats;
        _merchants = mers;
        _selectedMainCatId = nextSelected;
        _loading = false;
      });

      if (_tabIndex == 1 && nextSelected.isNotEmpty) {
        await _loadLinks(nextSelected);
      }
    } catch (e) {
      if (!mounted) return;
      setState(() {
        _loading = false;
        _error = e.toString().replaceFirst('Exception: ', '');
      });
    }
  }

  Future<void> _loadLinks(String mainCatId) async {
    if (mainCatId.isEmpty) return;
    setState(() {
      _loadingLinks = true;
      _error = null;
    });
    try {
      final res = await widget.api.adminGetMainCategoryLinks(mainCatId);
      if (!mounted) return;
      setState(() {
        _merchantLinks = ((res['merchant_links'] as List?) ?? [])
            .whereType<Map>()
            .map((e) => Map<String, dynamic>.from(e))
            .toList();
        _internalLinks = ((res['internal_links'] as List?) ?? [])
            .whereType<Map>()
            .map((e) => Map<String, dynamic>.from(e))
            .toList();
        _loadingLinks = false;
      });
    } catch (e) {
      if (!mounted) return;
      setState(() {
        _loadingLinks = false;
        _error = e.toString().replaceFirst('Exception: ', '');
      });
    }
  }

  Future<void> _loadMerchantInternalCats(String merchantId) async {
    if (merchantId.isEmpty) {
      setState(() {
        _merchantInternalCats = [];
        _selectedInternalCatIds.clear();
      });
      return;
    }
    setState(() {
      _loadingMerchantCats = true;
      _error = null;
    });
    try {
      final res = await widget.api.adminGetMerchantInternalCategories(
        merchantId,
        mainCategoryId: _selectedMainCatId,
      );
      if (!mounted) return;
      final cats = ((res['categories'] as List?) ?? [])
          .whereType<Map>()
          .map((e) => Map<String, dynamic>.from(e))
          .toList();
      final preLinked = cats
          .where((c) => c['is_linked_to_main'] == true)
          .map((c) => (c['id'] ?? '').toString())
          .where((id) => id.isNotEmpty)
          .toSet();
      final existingLink = res['existing_link'] is Map
          ? Map<String, dynamic>.from(res['existing_link'] as Map)
          : null;

      setState(() {
        _merchantInternalCats = cats;
        _selectedInternalCatIds
          ..clear()
          ..addAll(preLinked);
        if (existingLink != null) {
          _includeAllCategories = existingLink['include_all_categories'] == true;
        } else {
          _includeAllCategories = preLinked.isEmpty;
        }
        _loadingMerchantCats = false;
      });
    } catch (e) {
      if (!mounted) return;
      setState(() {
        _loadingMerchantCats = false;
        _error = e.toString().replaceFirst('Exception: ', '');
      });
    }
  }

  Future<String?> _pickCompressedImageDataUrl() async {
    try {
      final picker = ImagePicker();
      final picked = await SafeCameraPicker.pickImage(
        source: ImageSource.gallery,
        maxWidth: 900,
        maxHeight: 900,
        imageQuality: 80,
      );
      if (picked == null) return null;
      final bytes = picked.bytes;
      final encoded = base64Encode(bytes);
      final lower = picked.filePath.toLowerCase();
      final mime = lower.endsWith('.png')
          ? 'image/png'
          : lower.endsWith('.webp')
              ? 'image/webp'
              : 'image/jpeg';
      return 'data:$mime;base64,$encoded';
    } catch (_) {
      if (mounted) {
        setState(() => _error = 'تعذر اختيار الصورة من المعرض');
      }
      return null;
    }
  }

  void _openCreateEditor() {
    setState(() {
      _editorOpen = true;
      _editingId = null;
      _nameArCtrl.clear();
      _nameEnCtrl.clear();
      _descArCtrl.clear();
      _imageUrlCtrl.clear();
      _iconKey = 'general';
      _accentColor = '#A92224';
      _isActive = true;
      _error = null;
    });
  }

  void _openEditEditor(Map<String, dynamic> mc) {
    setState(() {
      _editorOpen = true;
      _editingId = (mc['id'] ?? '').toString();
      _nameArCtrl.text = (mc['name_ar'] ?? '').toString();
      _nameEnCtrl.text = (mc['name_en'] ?? '').toString();
      _descArCtrl.text = (mc['description_ar'] ?? '').toString();
      _imageUrlCtrl.text = (mc['image_url'] ?? '').toString();
      final ik = (mc['icon_key'] ?? 'general').toString();
      _iconKey = _iconOptions.any((o) => o['key'] == ik) ? ik : 'general';
      final ac = (mc['accent_color'] ?? '#A92224').toString();
      _accentColor = ac.isNotEmpty ? ac : '#A92224';
      _isActive = mc['is_active'] == true || mc['is_active'] == 1;
      _error = null;
    });
  }

  Future<void> _saveCategory() async {
    final nameAr = _nameArCtrl.text.trim();
    if (nameAr.isEmpty) {
      setState(() => _error = 'اسم القسم الرئيسي بالعربية مطلوب');
      return;
    }
    setState(() {
      _saving = true;
      _error = null;
    });
    try {
      final payload = <String, dynamic>{
        'name_ar': nameAr,
        'name_en': _nameEnCtrl.text.trim(),
        'description_ar': _descArCtrl.text.trim(),
        'image_url': _imageUrlCtrl.text.trim(),
        'icon_key': _iconKey,
        'accent_color': _accentColor,
        'is_active': _isActive,
      };
      if (_editingId == null) {
        await widget.api.adminCreateMainCategory(payload);
        _showToast('تم إنشاء القسم الرئيسي بنجاح');
      } else {
        await widget.api.adminUpdateMainCategory(_editingId!, payload);
        _showToast('تم حفظ تعديلات القسم الرئيسي');
      }
      _didChange = true;
      if (!mounted) return;
      setState(() {
        _editorOpen = false;
        _editingId = null;
        _saving = false;
      });
      await _loadAll();
    } catch (e) {
      if (!mounted) return;
      setState(() {
        _saving = false;
        _error = e.toString().replaceFirst('Exception: ', '');
      });
    }
  }

  Future<void> _quickPickImageForCategory(Map<String, dynamic> mc) async {
    final id = (mc['id'] ?? '').toString();
    if (id.isEmpty) return;
    final dataUrl = await _pickCompressedImageDataUrl();
    if (dataUrl == null || !mounted) return;
    setState(() {
      _saving = true;
      _error = null;
    });
    try {
      await widget.api.adminUpdateMainCategory(id, {'image_url': dataUrl});
      _didChange = true;
      _showToast('تم تحديث صورة قسم «${mc['name_ar']}»');
      await _loadAll();
    } catch (e) {
      if (mounted) {
        setState(() => _error = e.toString().replaceFirst('Exception: ', ''));
      }
    } finally {
      if (mounted) setState(() => _saving = false);
    }
  }

  Future<void> _toggleActive(Map<String, dynamic> mc) async {
    final id = (mc['id'] ?? '').toString();
    final cur = mc['is_active'] == true || mc['is_active'] == 1;
    setState(() {
      _saving = true;
      _error = null;
    });
    try {
      await widget.api.adminUpdateMainCategory(id, {'is_active': !cur});
      _didChange = true;
      _showToast(cur ? 'تم إخفاء القسم' : 'تم إظهار القسم');
      await _loadAll();
    } catch (e) {
      if (mounted) setState(() => _error = e.toString().replaceFirst('Exception: ', ''));
    } finally {
      if (mounted) setState(() => _saving = false);
    }
  }

  Future<void> _moveCategory(int idx, int dir) async {
    final target = idx + dir;
    if (target < 0 || target >= _mainCategories.length) return;
    final next = List<Map<String, dynamic>>.from(_mainCategories);
    final moved = next.removeAt(idx);
    next.insert(target, moved);
    setState(() {
      _mainCategories = next;
      _saving = true;
      _error = null;
    });
    try {
      final ids = next.map((m) => (m['id'] ?? '').toString()).where((s) => s.isNotEmpty).toList();
      await widget.api.adminReorderMainCategories(ids);
      _didChange = true;
      _showToast('تم تحديث ترتيب الأقسام');
    } catch (e) {
      if (mounted) setState(() => _error = e.toString().replaceFirst('Exception: ', ''));
      await _loadAll();
    } finally {
      if (mounted) setState(() => _saving = false);
    }
  }

  Future<void> _deleteCategory(Map<String, dynamic> mc) async {
    final isGeneral = mc['is_general'] == true || mc['is_general'] == 1;
    if (isGeneral) return;
    final id = (mc['id'] ?? '').toString();
    setState(() {
      _saving = true;
      _error = null;
    });
    try {
      await widget.api.adminDeleteMainCategory(id);
      _didChange = true;
      _showToast('تم حذف القسم الرئيسي');
      await _loadAll();
    } catch (e) {
      if (mounted) setState(() => _error = e.toString().replaceFirst('Exception: ', ''));
    } finally {
      if (mounted) setState(() => _saving = false);
    }
  }

  Future<void> _saveMerchantLink() async {
    if (_selectedMainCatId.isEmpty) {
      setState(() => _error = 'يرجى اختيار قسم رئيسي أولاً');
      return;
    }
    if (_pickedMerchantId.isEmpty) {
      setState(() => _error = 'يرجى اختيار متجر');
      return;
    }
    if (!_includeAllCategories && _selectedInternalCatIds.isEmpty) {
      setState(() => _error = 'يرجى تحديد قسم داخلي واحد على الأقل من المتجر');
      return;
    }
    setState(() {
      _saving = true;
      _error = null;
    });
    try {
      await widget.api.adminLinkMerchantToMainCategory(_selectedMainCatId, {
        'merchant_id': _pickedMerchantId,
        'include_all_categories': _includeAllCategories,
        if (!_includeAllCategories) 'internal_category_ids': _selectedInternalCatIds.toList(),
        'include_descendants': _includeDescendants,
      });
      _didChange = true;
      _showToast('تم حفظ الربط بنجاح');
      await _loadLinks(_selectedMainCatId);
      await _loadAll();
    } catch (e) {
      if (mounted) setState(() => _error = e.toString().replaceFirst('Exception: ', ''));
    } finally {
      if (mounted) setState(() => _saving = false);
    }
  }

  Future<void> _unlinkMerchant(String merchantId) async {
    if (_selectedMainCatId.isEmpty) return;
    setState(() {
      _saving = true;
      _error = null;
    });
    try {
      await widget.api.adminUnlinkMerchantFromMainCategory(_selectedMainCatId, merchantId);
      _didChange = true;
      _showToast('تم فصل المتجر عن القسم الرئيسي');
      await _loadLinks(_selectedMainCatId);
      await _loadAll();
    } catch (e) {
      if (mounted) setState(() => _error = e.toString().replaceFirst('Exception: ', ''));
    } finally {
      if (mounted) setState(() => _saving = false);
    }
  }

  Future<void> _unlinkInternalCat(String linkId) async {
    if (_selectedMainCatId.isEmpty) return;
    setState(() {
      _saving = true;
      _error = null;
    });
    try {
      await widget.api.adminUnlinkInternalCategoryFromMainCategory(_selectedMainCatId, linkId);
      _didChange = true;
      _showToast('تم حذف ربط القسم الداخلي');
      await _loadLinks(_selectedMainCatId);
      if (_pickedMerchantId.isNotEmpty) {
        await _loadMerchantInternalCats(_pickedMerchantId);
      }
      await _loadAll();
    } catch (e) {
      if (mounted) setState(() => _error = e.toString().replaceFirst('Exception: ', ''));
    } finally {
      if (mounted) setState(() => _saving = false);
    }
  }

  void _showToast(String msg) {
    if (!mounted) return;
    ScaffoldMessenger.of(context).showSnackBar(
      SnackBar(duration: const Duration(milliseconds: 1600), content: Text(msg)),
    );
  }

  Color _parseColor(String? hex) {
    final clean = (hex ?? '').trim().replaceFirst('#', '');
    if (clean.length == 6) {
      final v = int.tryParse('FF$clean', radix: 16);
      if (v != null) return Color(v);
    }
    return const Color(0xFFA92224);
  }

  Widget _buildImagePreview(String rawUrl, {Color fallbackColor = const Color(0xFFA92224)}) {
    final trimmed = rawUrl.trim();
    if (trimmed.isEmpty) {
      return Icon(Icons.add_photo_alternate_outlined, color: fallbackColor, size: 22);
    }
    if (trimmed.startsWith('data:image/')) {
      final idx = trimmed.indexOf(',');
      if (idx > 0) {
        try {
          return Image.memory(
            base64Decode(trimmed.substring(idx + 1)),
            fit: BoxFit.cover,
            errorBuilder: (_, __, ___) =>
                Icon(Icons.broken_image_outlined, color: fallbackColor, size: 22),
          );
        } catch (_) {
          return Icon(Icons.broken_image_outlined, color: fallbackColor, size: 22);
        }
      }
    }
    final resolved = OtlobhaCustomerApi.resolveMediaUrl(trimmed);
    return CachedCatalogImage(
      resolved,
      mediaWidth: 216,
      fit: BoxFit.cover,
      errorBuilder: (_, __, ___) =>
          Icon(Icons.broken_image_outlined, color: fallbackColor, size: 22),
    );
  }

  @override
  Widget build(BuildContext context) {
    final bottomInset = MediaQuery.of(context).viewInsets.bottom;
    final topPad = MediaQuery.of(context).padding.top;

    return Directionality(
      textDirection: TextDirection.rtl,
      child: PopScope(
        canPop: false,
        onPopInvokedWithResult: (didPop, _) {
          if (!didPop) Navigator.of(context).pop(_didChange);
        },
        child: Container(
          height: MediaQuery.of(context).size.height - topPad - 24,
          padding: EdgeInsets.only(bottom: bottomInset),
          decoration: const BoxDecoration(
            color: Colors.white,
            borderRadius: BorderRadius.vertical(top: Radius.circular(28)),
          ),
          child: Column(
            children: [
              // Header
              Container(
                padding: const EdgeInsets.fromLTRB(16, 14, 16, 14),
                decoration: const BoxDecoration(
                  color: Color(0xFFA92224),
                  borderRadius: BorderRadius.vertical(top: Radius.circular(28)),
                ),
                child: Row(
                  children: [
                    Container(
                      width: 36,
                      height: 36,
                      decoration: BoxDecoration(
                        color: Colors.white.withOpacity(0.18),
                        borderRadius: BorderRadius.circular(11),
                      ),
                      child: const Icon(Icons.dashboard_customize_rounded, color: Colors.white, size: 19),
                    ),
                    const SizedBox(width: 10),
                    const Expanded(
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          Text(
                            'إدارة الأقسام الرئيسية والربط',
                            style: TextStyle(color: Colors.white, fontSize: 14, fontWeight: FontWeight.w900),
                          ),
                          Text(
                            'صلاحية الإدارة داخل تطبيق العميل',
                            style: TextStyle(color: Color(0xFFFECACA), fontSize: 11, fontWeight: FontWeight.w600),
                          ),
                        ],
                      ),
                    ),
                    IconButton(
                      onPressed: _saving ? null : () => Navigator.of(context).pop(_didChange),
                      icon: const Icon(Icons.close_rounded, color: Colors.white),
                    ),
                  ],
                ),
              ),

              // Tabs
              Container(
                padding: const EdgeInsets.fromLTRB(14, 10, 14, 10),
                color: const Color(0xFFF8FAFC),
                child: Row(
                  children: [
                    Expanded(
                      child: _tabBtn(
                        active: _tabIndex == 0,
                        icon: Icons.grid_view_rounded,
                        label: 'الأقسام والصور (${_mainCategories.length})',
                        onTap: () => setState(() => _tabIndex = 0),
                      ),
                    ),
                    const SizedBox(width: 8),
                    Expanded(
                      child: _tabBtn(
                        active: _tabIndex == 1,
                        icon: Icons.link_rounded,
                        label: 'ربط المتاجر والأقسام',
                        onTap: () {
                          setState(() => _tabIndex = 1);
                          if (_selectedMainCatId.isNotEmpty) _loadLinks(_selectedMainCatId);
                        },
                      ),
                    ),
                  ],
                ),
              ),

              if (_error != null)
                Padding(
                  padding: const EdgeInsets.fromLTRB(14, 8, 14, 0),
                  child: Container(
                    width: double.infinity,
                    padding: const EdgeInsets.all(10),
                    decoration: BoxDecoration(
                      color: const Color(0xFFFEF2F2),
                      borderRadius: BorderRadius.circular(12),
                      border: Border.all(color: const Color(0xFFFECACA)),
                    ),
                    child: Text(
                      _error!,
                      style: const TextStyle(color: Color(0xFFB91C1C), fontSize: 12, fontWeight: FontWeight.w700),
                    ),
                  ),
                ),

              Expanded(
                child: _loading && _mainCategories.isEmpty
                    ? const Center(child: CircularProgressIndicator(color: Color(0xFFA92224)))
                    : _tabIndex == 0
                        ? _buildCategoriesTab()
                        : _buildLinksTab(),
              ),
            ],
          ),
        ),
      ),
    );
  }

  Widget _tabBtn({
    required bool active,
    required IconData icon,
    required String label,
    required VoidCallback onTap,
  }) {
    return InkWell(
      onTap: onTap,
      borderRadius: BorderRadius.circular(12),
      child: Container(
        height: 40,
        decoration: BoxDecoration(
          color: active ? const Color(0xFFA92224) : Colors.white,
          borderRadius: BorderRadius.circular(12),
          border: Border.all(
            color: active ? const Color(0xFFA92224) : const Color(0xFFE2E8F0),
          ),
        ),
        child: Row(
          mainAxisAlignment: MainAxisAlignment.center,
          children: [
            Icon(icon, size: 15, color: active ? Colors.white : const Color(0xFF334155)),
            const SizedBox(width: 5),
            Flexible(
              child: Text(
                label,
                maxLines: 1,
                overflow: TextOverflow.ellipsis,
                style: TextStyle(
                  fontSize: 11.5,
                  fontWeight: FontWeight.w900,
                  color: active ? Colors.white : const Color(0xFF334155),
                ),
              ),
            ),
          ],
        ),
      ),
    );
  }

  Widget _buildCategoriesTab() {
    return ListView(
      padding: const EdgeInsets.fromLTRB(14, 12, 14, 24),
      children: [
        if (_editorOpen)
          _buildCategoryEditorCard()
        else
          OutlinedButton.icon(
            onPressed: _saving ? null : _openCreateEditor,
            style: OutlinedButton.styleFrom(
              foregroundColor: const Color(0xFFA92224),
              side: const BorderSide(color: Color(0xFFA92224)),
              padding: const EdgeInsets.symmetric(vertical: 12),
              shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(14)),
            ),
            icon: const Icon(Icons.add_rounded, size: 18),
            label: const Text('إضافة قسم رئيسي جديد', style: TextStyle(fontWeight: FontWeight.w900)),
          ),
        const SizedBox(height: 12),
        for (int i = 0; i < _mainCategories.length; i++) _buildCategoryTile(_mainCategories[i], i),
      ],
    );
  }

  Widget _buildCategoryEditorCard() {
    return Container(
      padding: const EdgeInsets.all(12),
      decoration: BoxDecoration(
        color: const Color(0xFFFEF2F2).withOpacity(0.55),
        borderRadius: BorderRadius.circular(16),
        border: Border.all(color: const Color(0xFFFECACA)),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Row(
            children: [
              Expanded(
                child: Text(
                  _editingId == null ? 'إضافة قسم رئيسي جديد' : 'تعديل القسم الرئيسي وصورته',
                  style: const TextStyle(fontSize: 13, fontWeight: FontWeight.w900, color: Color(0xFF0F172A)),
                ),
              ),
              TextButton(
                onPressed: _saving ? null : () => setState(() => _editorOpen = false),
                child: const Text('إلغاء'),
              ),
            ],
          ),
          const SizedBox(height: 8),
          Container(
            padding: const EdgeInsets.all(8),
            decoration: BoxDecoration(
              color: Colors.white,
              borderRadius: BorderRadius.circular(12),
              border: Border.all(color: const Color(0xFFE2E8F0)),
            ),
            child: Row(
              children: [
                Container(
                  width: 54,
                  height: 54,
                  decoration: BoxDecoration(
                    color: _parseColor(_accentColor).withOpacity(0.1),
                    borderRadius: BorderRadius.circular(12),
                    border: Border.all(color: const Color(0xFFE2E8F0)),
                  ),
                  clipBehavior: Clip.antiAlias,
                  child: _buildImagePreview(_imageUrlCtrl.text, fallbackColor: _parseColor(_accentColor)),
                ),
                const SizedBox(width: 8),
                Expanded(
                  child: TextField(
                    controller: _imageUrlCtrl,
                    textDirection: TextDirection.ltr,
                    onChanged: (_) => setState(() {}),
                    decoration: const InputDecoration(
                      labelText: 'رابط الصورة',
                      isDense: true,
                      border: OutlineInputBorder(),
                    ),
                    style: const TextStyle(fontSize: 11.5),
                  ),
                ),
                const SizedBox(width: 6),
                ElevatedButton.icon(
                  onPressed: _saving
                      ? null
                      : () async {
                          final url = await _pickCompressedImageDataUrl();
                          if (url != null && mounted) {
                            setState(() => _imageUrlCtrl.text = url);
                          }
                        },
                  style: ElevatedButton.styleFrom(
                    backgroundColor: const Color(0xFF0F172A),
                    foregroundColor: Colors.white,
                    padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 10),
                    shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(10)),
                  ),
                  icon: const Icon(Icons.photo_library_outlined, size: 15),
                  label: const Text('صورة', style: TextStyle(fontSize: 11, fontWeight: FontWeight.w800)),
                ),
              ],
            ),
          ),
          const SizedBox(height: 10),
          TextField(
            controller: _nameArCtrl,
            decoration: const InputDecoration(
              labelText: 'الاسم بالعربية *',
              filled: true,
              fillColor: Colors.white,
              border: OutlineInputBorder(),
              isDense: true,
            ),
          ),
          const SizedBox(height: 8),
          Row(
            children: [
              Expanded(
                child: TextField(
                  controller: _nameEnCtrl,
                  textDirection: TextDirection.ltr,
                  decoration: const InputDecoration(
                    labelText: 'الاسم بالإنجليزية',
                    filled: true,
                    fillColor: Colors.white,
                    border: OutlineInputBorder(),
                    isDense: true,
                  ),
                ),
              ),
              const SizedBox(width: 8),
              Expanded(
                child: DropdownButtonFormField<String>(
                  value: _iconKey,
                  isExpanded: true,
                  decoration: const InputDecoration(
                    labelText: 'الأيقونة',
                    filled: true,
                    fillColor: Colors.white,
                    border: OutlineInputBorder(),
                    isDense: true,
                  ),
                  items: _iconOptions
                      .map((o) => DropdownMenuItem<String>(value: o['key'], child: Text(o['label']!)))
                      .toList(),
                  onChanged: (v) {
                    if (v != null) setState(() => _iconKey = v);
                  },
                ),
              ),
            ],
          ),
          const SizedBox(height: 8),
          TextField(
            controller: _descArCtrl,
            decoration: const InputDecoration(
              labelText: 'وصف مختصر (اختياري)',
              filled: true,
              fillColor: Colors.white,
              border: OutlineInputBorder(),
              isDense: true,
            ),
          ),
          const SizedBox(height: 8),
          Wrap(
            spacing: 7,
            runSpacing: 7,
            children: _accentPresets.map((hex) {
              final selected = _accentColor.toUpperCase() == hex.toUpperCase();
              return GestureDetector(
                onTap: () => setState(() => _accentColor = hex),
                child: Container(
                  width: 26,
                  height: 26,
                  decoration: BoxDecoration(
                    color: _parseColor(hex),
                    shape: BoxShape.circle,
                    border: Border.all(
                      color: selected ? const Color(0xFF0F172A) : Colors.white,
                      width: selected ? 2.5 : 1.5,
                    ),
                  ),
                ),
              );
            }).toList(),
          ),
          const SizedBox(height: 8),
          Row(
            children: [
              Expanded(
                child: CheckboxListTile(
                  contentPadding: EdgeInsets.zero,
                  dense: true,
                  activeColor: const Color(0xFFA92224),
                  title: const Text('ظاهر للعملاء', style: TextStyle(fontSize: 12, fontWeight: FontWeight.w800)),
                  value: _isActive,
                  onChanged: (v) => setState(() => _isActive = v ?? true),
                ),
              ),
              ElevatedButton.icon(
                onPressed: _saving ? null : _saveCategory,
                style: ElevatedButton.styleFrom(
                  backgroundColor: const Color(0xFFA92224),
                  foregroundColor: Colors.white,
                  shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(12)),
                ),
                icon: _saving
                    ? const SizedBox(
                        width: 14,
                        height: 14,
                        child: CircularProgressIndicator(strokeWidth: 2, color: Colors.white),
                      )
                    : const Icon(Icons.save_rounded, size: 16),
                label: Text(
                  _editingId == null ? 'إنشاء' : 'حفظ',
                  style: const TextStyle(fontWeight: FontWeight.w900),
                ),
              ),
            ],
          ),
        ],
      ),
    );
  }

  Widget _buildCategoryTile(Map<String, dynamic> mc, int idx) {
    final nameAr = (mc['name_ar'] ?? '').toString();
    final isActive = mc['is_active'] == true || mc['is_active'] == 1;
    final isGeneral = mc['is_general'] == true || mc['is_general'] == 1;
    final merchantsCount = (mc['merchants_count'] as num?)?.toInt() ?? 0;
    final productsCount = (mc['products_count'] as num?)?.toInt() ?? 0;
    final accent = _parseColor(mc['accent_color']?.toString());
    final imgUrl = (mc['image_url'] ?? '').toString();

    return Container(
      margin: const EdgeInsets.only(bottom: 10),
      padding: const EdgeInsets.all(10),
      decoration: BoxDecoration(
        color: isActive ? Colors.white : const Color(0xFFF8FAFC),
        borderRadius: BorderRadius.circular(16),
        border: Border.all(color: const Color(0xFFE2E8F0)),
      ),
      child: Row(
        children: [
          InkWell(
            onTap: _saving ? null : () => _quickPickImageForCategory(mc),
            borderRadius: BorderRadius.circular(12),
            child: Container(
              width: 54,
              height: 54,
              decoration: BoxDecoration(
                color: accent.withOpacity(0.12),
                borderRadius: BorderRadius.circular(12),
                border: Border.all(color: const Color(0xFFE2E8F0)),
              ),
              clipBehavior: Clip.antiAlias,
              child: _buildImagePreview(imgUrl, fallbackColor: accent),
            ),
          ),
          const SizedBox(width: 10),
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Row(
                  children: [
                    Flexible(
                      child: Text(
                        nameAr,
                        maxLines: 1,
                        overflow: TextOverflow.ellipsis,
                        style: const TextStyle(
                          fontSize: 13,
                          fontWeight: FontWeight.w900,
                          color: Color(0xFF0F172A),
                        ),
                      ),
                    ),
                    if (!isActive) ...[
                      const SizedBox(width: 6),
                      Container(
                        padding: const EdgeInsets.symmetric(horizontal: 6, vertical: 2),
                        decoration: BoxDecoration(
                          color: const Color(0xFFFEF3C7),
                          borderRadius: BorderRadius.circular(6),
                        ),
                        child: const Text(
                          'مخفي',
                          style: TextStyle(fontSize: 9.5, fontWeight: FontWeight.w800, color: Color(0xFF92400E)),
                        ),
                      ),
                    ],
                  ],
                ),
                const SizedBox(height: 2),
                Text(
                  '$merchantsCount متجر · $productsCount منتج',
                  style: const TextStyle(fontSize: 11, fontWeight: FontWeight.w600, color: Color(0xFF64748B)),
                ),
                const SizedBox(height: 6),
                Wrap(
                  spacing: 6,
                  runSpacing: 4,
                  children: [
                    _miniAction(
                      icon: Icons.edit_rounded,
                      label: 'تعديل / صورة',
                      onTap: () => _openEditEditor(mc),
                    ),
                    if (!isGeneral)
                      _miniAction(
                        icon: Icons.link_rounded,
                        label: 'ربط',
                        color: const Color(0xFFA92224),
                        bg: const Color(0xFFFEF2F2),
                        onTap: () {
                          final id = (mc['id'] ?? '').toString();
                          setState(() {
                            _selectedMainCatId = id;
                            _tabIndex = 1;
                          });
                          _loadLinks(id);
                        },
                      ),
                    _miniAction(
                      icon: isActive ? Icons.visibility_off_outlined : Icons.visibility_outlined,
                      label: isActive ? 'إخفاء' : 'إظهار',
                      onTap: _saving ? null : () => _toggleActive(mc),
                    ),
                    if (!isGeneral)
                      _miniAction(
                        icon: Icons.delete_outline_rounded,
                        label: 'حذف',
                        color: const Color(0xFFB91C1C),
                        bg: const Color(0xFFFEF2F2),
                        onTap: _saving ? null : () => _deleteCategory(mc),
                      ),
                  ],
                ),
              ],
            ),
          ),
          Column(
            children: [
              IconButton(
                visualDensity: VisualDensity.compact,
                onPressed: _saving || idx == 0 ? null : () => _moveCategory(idx, -1),
                icon: const Icon(Icons.keyboard_arrow_up_rounded, size: 20),
              ),
              IconButton(
                visualDensity: VisualDensity.compact,
                onPressed: _saving || idx == _mainCategories.length - 1 ? null : () => _moveCategory(idx, 1),
                icon: const Icon(Icons.keyboard_arrow_down_rounded, size: 20),
              ),
            ],
          ),
        ],
      ),
    );
  }

  Widget _miniAction({
    required IconData icon,
    required String label,
    VoidCallback? onTap,
    Color color = const Color(0xFF334155),
    Color bg = const Color(0xFFF1F5F9),
  }) {
    return InkWell(
      onTap: onTap,
      borderRadius: BorderRadius.circular(8),
      child: Container(
        padding: const EdgeInsets.symmetric(horizontal: 7, vertical: 4),
        decoration: BoxDecoration(color: bg, borderRadius: BorderRadius.circular(8)),
        child: Row(
          mainAxisSize: MainAxisSize.min,
          children: [
            Icon(icon, size: 12, color: color),
            const SizedBox(width: 3),
            Text(label, style: TextStyle(fontSize: 10.5, fontWeight: FontWeight.w800, color: color)),
          ],
        ),
      ),
    );
  }

  Widget _buildLinksTab() {
    final linkableCats = _mainCategories
        .where((c) => c['is_general'] != true && c['is_general'] != 1)
        .toList();
    final merchantQuery = _merchantSearchCtrl.text.trim().toLowerCase();
    final filteredMerchants = merchantQuery.isEmpty
        ? _merchants
        : _merchants
            .where((m) => (m['business_name_ar'] ?? '').toString().toLowerCase().contains(merchantQuery))
            .toList();
    final catQuery = _internalCatSearchCtrl.text.trim().toLowerCase();
    final filteredInternalCats = catQuery.isEmpty
        ? _merchantInternalCats
        : _merchantInternalCats
            .where((c) =>
                (c['name_ar'] ?? '').toString().toLowerCase().contains(catQuery) ||
                (c['full_path_ar'] ?? '').toString().toLowerCase().contains(catQuery))
            .toList();

    return ListView(
      padding: const EdgeInsets.fromLTRB(14, 12, 14, 24),
      children: [
        const Text(
          'اختر القسم الرئيسي:',
          style: TextStyle(fontSize: 12, fontWeight: FontWeight.w900, color: Color(0xFF0F172A)),
        ),
        const SizedBox(height: 8),
        SizedBox(
          height: 38,
          child: ListView.separated(
            scrollDirection: Axis.horizontal,
            itemCount: linkableCats.length,
            separatorBuilder: (_, __) => const SizedBox(width: 6),
            itemBuilder: (_, idx) {
              final mc = linkableCats[idx];
              final id = (mc['id'] ?? '').toString();
              final active = id == _selectedMainCatId;
              return ChoiceChip(
                selected: active,
                selectedColor: const Color(0xFFA92224),
                backgroundColor: Colors.white,
                label: Text(
                  '${mc['name_ar']} (${mc['merchants_count'] ?? 0})',
                  style: TextStyle(
                    fontSize: 11.5,
                    fontWeight: FontWeight.w800,
                    color: active ? Colors.white : const Color(0xFF334155),
                  ),
                ),
                onSelected: (_) {
                  setState(() {
                    _selectedMainCatId = id;
                    _pickedMerchantId = '';
                    _merchantInternalCats = [];
                    _selectedInternalCatIds.clear();
                  });
                  _loadLinks(id);
                },
              );
            },
          ),
        ),
        const SizedBox(height: 14),

        // Add / Update Link Card
        Container(
          padding: const EdgeInsets.all(12),
          decoration: BoxDecoration(
            color: const Color(0xFFF8FAFC),
            borderRadius: BorderRadius.circular(16),
            border: Border.all(color: const Color(0xFFE2E8F0)),
          ),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              const Text(
                'ربط متجر أو أقسام داخلية',
                style: TextStyle(fontSize: 12.5, fontWeight: FontWeight.w900, color: Color(0xFF0F172A)),
              ),
              const SizedBox(height: 8),
              TextField(
                controller: _merchantSearchCtrl,
                onChanged: (_) => setState(() {}),
                decoration: const InputDecoration(
                  hintText: 'ابحث عن متجر...',
                  prefixIcon: Icon(Icons.search_rounded, size: 18),
                  filled: true,
                  fillColor: Colors.white,
                  border: OutlineInputBorder(),
                  isDense: true,
                ),
              ),
              const SizedBox(height: 8),
              DropdownButtonFormField<String>(
                value: filteredMerchants.any((m) => (m['id'] ?? '').toString() == _pickedMerchantId)
                    ? _pickedMerchantId
                    : null,
                isExpanded: true,
                hint: const Text('اختر المتجر', style: TextStyle(fontSize: 12)),
                decoration: const InputDecoration(
                  filled: true,
                  fillColor: Colors.white,
                  border: OutlineInputBorder(),
                  isDense: true,
                ),
                items: filteredMerchants
                    .map(
                      (m) => DropdownMenuItem<String>(
                        value: (m['id'] ?? '').toString(),
                        child: Text(
                          (m['business_name_ar'] ?? '').toString(),
                          overflow: TextOverflow.ellipsis,
                          style: const TextStyle(fontSize: 12.5, fontWeight: FontWeight.w700),
                        ),
                      ),
                    )
                    .toList(),
                onChanged: (v) {
                  if (v == null) return;
                  setState(() => _pickedMerchantId = v);
                  _loadMerchantInternalCats(v);
                },
              ),
              if (_pickedMerchantId.isNotEmpty) ...[
                const SizedBox(height: 10),
                Row(
                  children: [
                    Expanded(
                      child: ChoiceChip(
                        selected: _includeAllCategories,
                        selectedColor: const Color(0xFFA92224),
                        backgroundColor: Colors.white,
                        label: Text(
                          'المتجر بالكامل',
                          style: TextStyle(
                            fontSize: 11.5,
                            fontWeight: FontWeight.w800,
                            color: _includeAllCategories ? Colors.white : const Color(0xFF334155),
                          ),
                        ),
                        onSelected: (_) => setState(() => _includeAllCategories = true),
                      ),
                    ),
                    const SizedBox(width: 8),
                    Expanded(
                      child: ChoiceChip(
                        selected: !_includeAllCategories,
                        selectedColor: const Color(0xFFA92224),
                        backgroundColor: Colors.white,
                        label: Text(
                          'أقسام داخلية محددة',
                          style: TextStyle(
                            fontSize: 11.5,
                            fontWeight: FontWeight.w800,
                            color: !_includeAllCategories ? Colors.white : const Color(0xFF334155),
                          ),
                        ),
                        onSelected: (_) => setState(() => _includeAllCategories = false),
                      ),
                    ),
                  ],
                ),
                if (!_includeAllCategories) ...[
                  const SizedBox(height: 8),
                  Container(
                    padding: const EdgeInsets.all(10),
                    decoration: BoxDecoration(
                      color: Colors.white,
                      borderRadius: BorderRadius.circular(12),
                      border: Border.all(color: const Color(0xFFE2E8F0)),
                    ),
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.stretch,
                      children: [
                        Row(
                          children: [
                            Expanded(
                              child: Text(
                                'الأقسام الداخلية (${_selectedInternalCatIds.length} محدد)',
                                style: const TextStyle(fontSize: 11.5, fontWeight: FontWeight.w900),
                              ),
                            ),
                            Row(
                              mainAxisSize: MainAxisSize.min,
                              children: [
                                Checkbox(
                                  value: _includeDescendants,
                                  activeColor: const Color(0xFFA92224),
                                  materialTapTargetSize: MaterialTapTargetSize.shrinkWrap,
                                  onChanged: (v) => setState(() => _includeDescendants = v ?? true),
                                ),
                                const Text('شامل الفرعية', style: TextStyle(fontSize: 11, fontWeight: FontWeight.w700)),
                              ],
                            ),
                          ],
                        ),
                        TextField(
                          controller: _internalCatSearchCtrl,
                          onChanged: (_) => setState(() {}),
                          decoration: const InputDecoration(
                            hintText: 'ابحث في أقسام المتجر...',
                            isDense: true,
                            border: OutlineInputBorder(),
                          ),
                          style: const TextStyle(fontSize: 11.5),
                        ),
                        const SizedBox(height: 6),
                        if (_loadingMerchantCats)
                          const Padding(
                            padding: EdgeInsets.symmetric(vertical: 16),
                            child: Center(child: CircularProgressIndicator(strokeWidth: 2, color: Color(0xFFA92224))),
                          )
                        else if (filteredInternalCats.isEmpty)
                          const Padding(
                            padding: EdgeInsets.symmetric(vertical: 10),
                            child: Text(
                              'لا توجد أقسام داخلية لهذا المتجر',
                              textAlign: TextAlign.center,
                              style: TextStyle(fontSize: 11.5, color: Color(0xFF64748B)),
                            ),
                          )
                        else
                          ConstrainedBox(
                            constraints: const BoxConstraints(maxHeight: 200),
                            child: ListView.builder(
                              shrinkWrap: true,
                              itemCount: filteredInternalCats.length,
                              itemBuilder: (_, i) {
                                final cat = filteredInternalCats[i];
                                final cid = (cat['id'] ?? '').toString();
                                final checked = _selectedInternalCatIds.contains(cid);
                                final lvl = ((cat['level'] as num?)?.toInt() ?? 0).clamp(0, 4);
                                return CheckboxListTile(
                                  dense: true,
                                  contentPadding: EdgeInsets.only(right: lvl * 12.0),
                                  activeColor: const Color(0xFFA92224),
                                  value: checked,
                                  title: Text(
                                    (cat['name_ar'] ?? '').toString(),
                                    style: const TextStyle(fontSize: 12, fontWeight: FontWeight.w700),
                                  ),
                                  subtitle: Text(
                                    '${cat['products_count'] ?? 0} منتج',
                                    style: const TextStyle(fontSize: 10.5, color: Color(0xFF64748B)),
                                  ),
                                  onChanged: (v) {
                                    setState(() {
                                      if (v == true) {
                                        _selectedInternalCatIds.add(cid);
                                      } else {
                                        _selectedInternalCatIds.remove(cid);
                                      }
                                    });
                                  },
                                );
                              },
                            ),
                          ),
                      ],
                    ),
                  ),
                ],
                const SizedBox(height: 10),
                ElevatedButton.icon(
                  onPressed: _saving ? null : _saveMerchantLink,
                  style: ElevatedButton.styleFrom(
                    backgroundColor: const Color(0xFFA92224),
                    foregroundColor: Colors.white,
                    padding: const EdgeInsets.symmetric(vertical: 11),
                    shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(12)),
                  ),
                  icon: _saving
                      ? const SizedBox(
                          width: 15,
                          height: 15,
                          child: CircularProgressIndicator(strokeWidth: 2, color: Colors.white),
                        )
                      : const Icon(Icons.save_rounded, size: 17),
                  label: const Text('حفظ الربط بالقسم الرئيسي', style: TextStyle(fontWeight: FontWeight.w900)),
                ),
              ],
            ],
          ),
        ),

        const SizedBox(height: 14),
        const Text(
          'الروابط الحالية:',
          style: TextStyle(fontSize: 12.5, fontWeight: FontWeight.w900, color: Color(0xFF0F172A)),
        ),
        const SizedBox(height: 8),

        if (_loadingLinks)
          const Padding(
            padding: EdgeInsets.symmetric(vertical: 20),
            child: Center(child: CircularProgressIndicator(color: Color(0xFFA92224))),
          )
        else if (_merchantLinks.isEmpty && _internalLinks.isEmpty)
          Container(
            padding: const EdgeInsets.all(18),
            decoration: BoxDecoration(
              color: Colors.white,
              borderRadius: BorderRadius.circular(14),
              border: Border.all(color: const Color(0xFFE2E8F0)),
            ),
            child: const Text(
              'لا توجد متاجر أو أقسام مربوطة بهذا القسم الرئيسي بعد',
              textAlign: TextAlign.center,
              style: TextStyle(fontSize: 12, fontWeight: FontWeight.w700, color: Color(0xFF64748B)),
            ),
          )
        else ...[
          for (final ml in _merchantLinks)
            Container(
              margin: const EdgeInsets.only(bottom: 8),
              padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 9),
              decoration: BoxDecoration(
                color: Colors.white,
                borderRadius: BorderRadius.circular(12),
                border: Border.all(color: const Color(0xFFE2E8F0)),
              ),
              child: Row(
                children: [
                  const Icon(Icons.storefront_rounded, size: 18, color: Color(0xFFA92224)),
                  const SizedBox(width: 8),
                  Expanded(
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Text(
                          (ml['merchant_name'] ?? '').toString(),
                          style: const TextStyle(fontSize: 12.5, fontWeight: FontWeight.w900),
                        ),
                        Text(
                          ml['include_all_categories'] == true
                              ? 'مربوط بالكامل'
                              : 'مربوط بأقسام داخلية محددة',
                          style: const TextStyle(fontSize: 10.5, color: Color(0xFF64748B)),
                        ),
                      ],
                    ),
                  ),
                  TextButton(
                    onPressed: _saving
                        ? null
                        : () {
                            final mid = (ml['merchant_id'] ?? '').toString();
                            setState(() => _pickedMerchantId = mid);
                            _loadMerchantInternalCats(mid);
                          },
                    child: const Text('تعديل', style: TextStyle(fontSize: 11.5)),
                  ),
                  IconButton(
                    onPressed: _saving ? null : () => _unlinkMerchant((ml['merchant_id'] ?? '').toString()),
                    icon: const Icon(Icons.link_off_rounded, color: Color(0xFFB91C1C), size: 18),
                  ),
                ],
              ),
            ),
          for (final il in _internalLinks)
            Container(
              margin: const EdgeInsets.only(bottom: 8),
              padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 9),
              decoration: BoxDecoration(
                color: Colors.white,
                borderRadius: BorderRadius.circular(12),
                border: Border.all(color: const Color(0xFFE2E8F0)),
              ),
              child: Row(
                children: [
                  const Icon(Icons.account_tree_outlined, size: 17, color: Color(0xFF475569)),
                  const SizedBox(width: 8),
                  Expanded(
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Text(
                          (il['category_name_ar'] ?? '').toString(),
                          style: const TextStyle(fontSize: 12, fontWeight: FontWeight.w800),
                        ),
                        Text(
                          '${il['merchant_name'] ?? ''}${il['include_descendants'] == true ? ' · شامل الفرعية' : ''}',
                          style: const TextStyle(fontSize: 10.5, color: Color(0xFF64748B)),
                        ),
                      ],
                    ),
                  ),
                  IconButton(
                    onPressed: _saving ? null : () => _unlinkInternalCat((il['id'] ?? '').toString()),
                    icon: const Icon(Icons.delete_outline_rounded, color: Color(0xFFB91C1C), size: 18),
                  ),
                ],
              ),
            ),
        ],
      ],
    );
  }
}
