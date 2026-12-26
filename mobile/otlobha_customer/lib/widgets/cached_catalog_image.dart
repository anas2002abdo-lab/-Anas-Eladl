import 'dart:async';
import 'dart:convert';
import 'dart:io';

import 'package:flutter/material.dart';
import 'package:http/http.dart' as http;
import 'package:path_provider/path_provider.dart';

/// Persistent on-device cache for PUBLIC catalog images only (banners,
/// categories, merchant logos, product/market/recipe photos).
///
/// Never use this for private images (chat, payment proof/QR, documents,
/// user uploads): those must stay uncached via Image.network.
///
/// The cache key is the full image URL, so a changed image (new URL) is a
/// new cache entry and a stale photo can never be served in its place.
/// Total size is capped and the oldest files are evicted automatically.
class CatalogImageCache {
  CatalogImageCache._();

  static const int maxBytes = 50 * 1024 * 1024; // ~50MB
  static final Map<String, Future<File?>> _inFlight = {};
  static Directory? _dir;
  static bool _evicting = false;

  /// Stable file name for a URL (two independent FNV-1a passes + length).
  static String cacheFileName(String url) {
    int fnv(String input, int seed) {
      var hash = seed;
      for (final byte in utf8.encode(input)) {
        hash ^= byte;
        hash = (hash * 0x100000001b3) & 0xFFFFFFFFFFFFFFFF;
      }
      return hash;
    }

    final a = fnv(url, 0xcbf29ce484222325).toRadixString(16).padLeft(16, '0');
    final b = fnv(url.split('').reversed.join(), 0x84222325cbf29ce4)
        .toRadixString(16)
        .padLeft(16, '0');
    return '$a$b-${url.length}.img';
  }

  /// Ask our own merchant-media endpoint for a sized WebP variant instead
  /// of the original file. External URLs are returned untouched.
  static String sizedMediaUrl(String url, int? width) {
    final raw = url.trim();
    if (width == null || !raw.contains('/api/public/merchant-media/')) {
      return raw;
    }
    final uri = Uri.tryParse(raw);
    if (uri == null) return raw;
    return uri
        .replace(queryParameters: {...uri.queryParameters, 'w': '$width'})
        .toString();
  }

  static Future<Directory> _cacheDir() async {
    if (_dir != null) return _dir!;
    final base = await getApplicationSupportDirectory();
    final dir = Directory('${base.path}/catalog_image_cache');
    if (!await dir.exists()) await dir.create(recursive: true);
    _dir = dir;
    return dir;
  }

  static Future<File?> fileFor(String url) {
    final existing = _inFlight[url];
    if (existing != null) return existing;
    final future = _load(url);
    _inFlight[url] = future;
    future.whenComplete(() => _inFlight.remove(url));
    return future;
  }

  static Future<File?> _load(String url) async {
    try {
      final dir = await _cacheDir();
      final file = File('${dir.path}/${cacheFileName(url)}');
      if (await file.exists() && await file.length() > 0) {
        // Touch for LRU eviction; failure to touch is harmless.
        unawaited(file.setLastModified(DateTime.now()).catchError((_) => file));
        return file;
      }
      final res = await http
          .get(Uri.parse(url))
          .timeout(const Duration(seconds: 20));
      if (res.statusCode != 200 || res.bodyBytes.isEmpty) return null;
      final contentType = res.headers['content-type'] ?? '';
      if (contentType.isNotEmpty && !contentType.startsWith('image/')) {
        return null;
      }
      final tmp = File('${file.path}.tmp');
      await tmp.writeAsBytes(res.bodyBytes, flush: true);
      await tmp.rename(file.path);
      unawaited(_evictIfNeeded(dir));
      return file;
    } catch (_) {
      return null;
    }
  }

  static Future<void> _evictIfNeeded(Directory dir) async {
    if (_evicting) return;
    _evicting = true;
    try {
      final entries = <({File file, int size, DateTime modified})>[];
      var total = 0;
      await for (final entity in dir.list()) {
        if (entity is! File) continue;
        final stat = await entity.stat();
        entries.add((file: entity, size: stat.size, modified: stat.modified));
        total += stat.size;
      }
      if (total <= maxBytes) return;
      entries.sort((a, b) => a.modified.compareTo(b.modified));
      for (final entry in entries) {
        if (total <= maxBytes) break;
        try {
          await entry.file.delete();
          total -= entry.size;
        } catch (_) {}
      }
    } catch (_) {
    } finally {
      _evicting = false;
    }
  }
}

/// Drop-in replacement for Image.network for public catalog images, with
/// the same fit/size/error behaviour plus the persistent cache above.
class CachedCatalogImage extends StatefulWidget {
  final String url;
  final BoxFit? fit;
  final double? width;
  final double? height;
  final int? cacheWidth;
  final int? cacheHeight;
  final AlignmentGeometry alignment;
  final bool gaplessPlayback;

  /// When set, merchant-media URLs are requested at this width.
  final int? mediaWidth;
  final ImageErrorWidgetBuilder? errorBuilder;

  const CachedCatalogImage(
    this.url, {
    super.key,
    this.fit,
    this.width,
    this.height,
    this.cacheWidth,
    this.cacheHeight,
    this.alignment = Alignment.center,
    this.gaplessPlayback = false,
    this.mediaWidth,
    this.errorBuilder,
  });

  @override
  State<CachedCatalogImage> createState() => _CachedCatalogImageState();
}

class _CachedCatalogImageState extends State<CachedCatalogImage> {
  File? _file;
  bool _failed = false;
  String _resolvedUrl = '';

  @override
  void initState() {
    super.initState();
    _load();
  }

  @override
  void didUpdateWidget(CachedCatalogImage oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (oldWidget.url != widget.url || oldWidget.mediaWidth != widget.mediaWidth) {
      if (!widget.gaplessPlayback) {
        _file = null;
        _failed = false;
      }
      _load();
    }
  }

  Future<void> _load() async {
    final resolved = CatalogImageCache.sizedMediaUrl(
      widget.url,
      widget.mediaWidth ?? widget.cacheWidth,
    );
    _resolvedUrl = resolved;
    if (resolved.isEmpty ||
        !(resolved.startsWith('http://') || resolved.startsWith('https://'))) {
      if (mounted) setState(() => _failed = true);
      return;
    }
    final file = await CatalogImageCache.fileFor(resolved);
    if (!mounted || _resolvedUrl != resolved) return;
    setState(() {
      _file = file;
      _failed = file == null;
    });
  }

  @override
  Widget build(BuildContext context) {
    if (_failed) {
      return widget.errorBuilder?.call(
            context,
            Exception('catalog image failed to load'),
            null,
          ) ??
          const SizedBox.shrink();
    }
    final file = _file;
    if (file == null) {
      // Same empty placeholder Image.network shows while loading.
      return SizedBox(width: widget.width, height: widget.height);
    }
    return Image.file(
      file,
      fit: widget.fit,
      width: widget.width,
      height: widget.height,
      cacheWidth: widget.cacheWidth,
      cacheHeight: widget.cacheHeight,
      alignment: widget.alignment,
      gaplessPlayback: widget.gaplessPlayback,
      errorBuilder: (context, error, stackTrace) {
        // A corrupt cached file must not stay broken forever: drop it so
        // the next visit downloads a fresh copy.
        unawaited(file.delete().catchError((_) => file));
        return widget.errorBuilder?.call(context, error, stackTrace) ??
            const SizedBox.shrink();
      },
    );
  }
}
