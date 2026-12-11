import 'dart:io';
import 'dart:typed_data';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:path_provider/path_provider.dart';
import 'package:url_launcher/url_launcher.dart';
import 'admin_theme.dart';
import '../widgets/admin_ui.dart';

class SavedReportResult {
  final bool savedToPublicDownloads;
  final String displayPath;
  final String? contentUri;
  final String? localFilePath;
  final String fileName;

  const SavedReportResult({
    required this.savedToPublicDownloads,
    required this.displayPath,
    required this.fileName,
    this.contentUri,
    this.localFilePath,
  });
}

class ReportFileSaver {
  static const MethodChannel _channel = MethodChannel('com.otlobha/files');
  static const String xlsxMimeType =
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

  static String buildDatedFileName(String prefix) {
    final now = DateTime.now();
    String two(int n) => n.toString().padLeft(2, '0');
    final stamp =
        '${now.year}-${two(now.month)}-${two(now.day)}_${two(now.hour)}-${two(now.minute)}';
    return '${prefix}_$stamp.xlsx';
  }

  static Future<SavedReportResult> saveExcelBytes({
    required Uint8List bytes,
    required String fileName,
  }) async {
    if (bytes.isEmpty) {
      throw Exception('ملف التقرير فارغ ولا يمكن حفظه');
    }

    // 1. Android native public Downloads/Otlobha via MediaStore (API 29+) or public Downloads (API < 29)
    if (Platform.isAndroid) {
      try {
        final raw = await _channel.invokeMethod<dynamic>('saveToDownloads', {
          'fileName': fileName,
          'mimeType': xlsxMimeType,
          'bytes': bytes,
        });
        if (raw is Map && raw['saved'] == true) {
          final uri = (raw['uri'] ?? '').toString().trim();
          final display = (raw['displayPath'] ?? 'التنزيلات / Otlobha / $fileName')
              .toString()
              .trim();
          final resolvedName = (raw['fileName'] ?? fileName).toString().trim();
          return SavedReportResult(
            savedToPublicDownloads: true,
            displayPath: display,
            contentUri: uri.isNotEmpty ? uri : null,
            fileName: resolvedName.isNotEmpty ? resolvedName : fileName,
          );
        }
      } catch (_) {
        // Fallback below if native channel is unavailable
      }
    }

    // 2. Fallback: try external app-specific Downloads folder on Android (visible in Android/data) or app documents on iOS
    Directory? targetDir;
    if (Platform.isAndroid) {
      try {
        final dirs = await getExternalStorageDirectories(type: StorageDirectory.downloads);
        if (dirs != null && dirs.isNotEmpty) {
          targetDir = dirs.first;
        }
      } catch (_) {}
      targetDir ??= await getExternalStorageDirectory();
    }
    targetDir ??= await getApplicationDocumentsDirectory();

    final outFile = File('${targetDir.path}/$fileName');
    await outFile.writeAsBytes(bytes, flush: true);

    return SavedReportResult(
      savedToPublicDownloads: false,
      displayPath: outFile.path,
      localFilePath: outFile.path,
      fileName: fileName,
    );
  }

  static Future<bool> openSavedContentUri(String uri) async {
    if (!Platform.isAndroid || uri.trim().isEmpty) return false;
    try {
      final ok = await _channel.invokeMethod<bool>('openContentUri', {
        'uri': uri,
        'mimeType': xlsxMimeType,
      });
      return ok == true;
    } catch (_) {
      return false;
    }
  }

  static Future<bool> shareSavedContentUri(String uri, {String subject = 'تقرير اطلبها'}) async {
    if (!Platform.isAndroid || uri.trim().isEmpty) return false;
    try {
      final ok = await _channel.invokeMethod<bool>('shareContentUri', {
        'uri': uri,
        'mimeType': xlsxMimeType,
        'subject': subject,
      });
      return ok == true;
    } catch (_) {
      return false;
    }
  }

  static Future<SavedReportResult> saveAndPresentExcel({
    required BuildContext context,
    required Uint8List bytes,
    required String fileName,
    required String reportTitleAr,
    Uri? fallbackBrowserUri,
  }) async {
    final result = await saveExcelBytes(bytes: bytes, fileName: fileName);

    // If native MediaStore save was not available (e.g. iOS or older APK host),
    // immediately trigger system browser download so the OS saves the file into public Downloads.
    if (!result.savedToPublicDownloads && fallbackBrowserUri != null) {
      try {
        await launchUrl(fallbackBrowserUri, mode: LaunchMode.externalApplication);
      } catch (_) {}
    }

    if (!context.mounted) return result;

    final sizeKb = (bytes.length / 1024).toStringAsFixed(1);
    final p = AdminPalette.of(context);

    await showModalBottomSheet<void>(
      context: context,
      backgroundColor: Colors.transparent,
      builder: (ctx) => Directionality(
        textDirection: TextDirection.rtl,
        child: Container(
          decoration: BoxDecoration(
            color: p.surface,
            borderRadius: const BorderRadius.vertical(top: Radius.circular(24)),
          ),
          padding: const EdgeInsets.fromLTRB(20, 14, 20, 24),
          child: SafeArea(
            top: false,
            child: Column(
              mainAxisSize: MainAxisSize.min,
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                Center(
                  child: Container(
                    width: 40,
                    height: 4,
                    decoration: BoxDecoration(
                      color: p.border,
                      borderRadius: BorderRadius.circular(99),
                    ),
                  ),
                ),
                const SizedBox(height: 16),
                Row(
                  children: [
                    Container(
                      width: 44,
                      height: 44,
                      decoration: BoxDecoration(
                        color: AdminPalette.emerald.withOpacity(0.14),
                        borderRadius: BorderRadius.circular(14),
                      ),
                      child: const Icon(
                        Icons.check_circle_rounded,
                        color: AdminPalette.emerald,
                        size: 26,
                      ),
                    ),
                    const SizedBox(width: 12),
                    Expanded(
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          Text(
                            'تم حفظ $reportTitleAr على الهاتف',
                            style: TextStyle(
                              fontSize: 15,
                              fontWeight: FontWeight.w900,
                              color: p.ink,
                            ),
                          ),
                          const SizedBox(height: 2),
                          Text(
                            '${result.fileName} • $sizeKb كيلوبايت',
                            maxLines: 1,
                            overflow: TextOverflow.ellipsis,
                            style: TextStyle(fontSize: 12, color: p.muted),
                          ),
                        ],
                      ),
                    ),
                  ],
                ),
                const SizedBox(height: 12),
                Container(
                  padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 10),
                  decoration: BoxDecoration(
                    color: p.surfaceAlt,
                    borderRadius: BorderRadius.circular(12),
                    border: Border.all(color: p.border),
                  ),
                  child: Row(
                    children: [
                      const Icon(Icons.folder_rounded, size: 18, color: AdminPalette.orange),
                      const SizedBox(width: 8),
                      Expanded(
                        child: Text(
                          result.savedToPublicDownloads
                              ? 'مكان الحفظ: ${result.displayPath}'
                              : 'تم تجهيز التنزيل في مجلد التنزيلات على الهاتف',
                          style: TextStyle(
                            fontSize: 12,
                            fontWeight: FontWeight.w700,
                            color: p.ink,
                          ),
                        ),
                      ),
                    ],
                  ),
                ),
                const SizedBox(height: 16),
                if (result.contentUri != null && result.contentUri!.isNotEmpty) ...[
                  Row(
                    children: [
                      Expanded(
                        child: FilledButton.icon(
                          style: FilledButton.styleFrom(
                            backgroundColor: AdminPalette.emerald,
                            padding: const EdgeInsets.symmetric(vertical: 12),
                          ),
                          onPressed: () async {
                            final opened = await openSavedContentUri(result.contentUri!);
                            if (!opened) {
                              final shared = await shareSavedContentUri(
                                result.contentUri!,
                                subject: reportTitleAr,
                              );
                              if (!shared && ctx.mounted) {
                                showAdminSnack(
                                  ctx,
                                  'الملف محفوظ في مجلد التنزيلات (Downloads/Otlobha) — يمكنك فتحه بتطبيق Excel أو ملفاتي',
                                );
                              }
                            }
                          },
                          icon: const Icon(Icons.open_in_new_rounded, size: 18),
                          label: const Text('فتح الملف'),
                        ),
                      ),
                      const SizedBox(width: 10),
                      Expanded(
                        child: OutlinedButton.icon(
                          style: OutlinedButton.styleFrom(
                            padding: const EdgeInsets.symmetric(vertical: 12),
                          ),
                          onPressed: () async {
                            await shareSavedContentUri(
                              result.contentUri!,
                              subject: reportTitleAr,
                            );
                          },
                          icon: const Icon(Icons.share_rounded, size: 18),
                          label: const Text('مشاركة'),
                        ),
                      ),
                    ],
                  ),
                ],
                if (fallbackBrowserUri != null) ...[
                  const SizedBox(height: 8),
                  TextButton.icon(
                    onPressed: () async {
                      await launchUrl(
                        fallbackBrowserUri,
                        mode: LaunchMode.externalApplication,
                      );
                    },
                    icon: const Icon(Icons.download_for_offline_outlined, size: 18),
                    label: const Text('تنزيل نسخة إضافية عبر المتصفح'),
                  ),
                ],
              ],
            ),
          ),
        ),
      ),
    );

    return result;
  }
}
