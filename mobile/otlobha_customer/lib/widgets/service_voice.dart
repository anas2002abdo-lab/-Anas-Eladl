import 'dart:async';
import 'dart:convert';
import 'dart:io';

import 'package:audioplayers/audioplayers.dart';
import 'package:flutter/material.dart';
import 'package:path_provider/path_provider.dart';
import 'package:record/record.dart';

/// ألوان منصة «اطلبها» المستخدمة في قسم الخدمات.
const Color kOtlobhaRed = Color(0xFFA92224);
const Color kOtlobhaYellow = Color(0xFFF5A623);

String formatVoiceDuration(Duration d) {
  final m = d.inMinutes.remainder(60).toString().padLeft(2, '0');
  final s = d.inSeconds.remainder(60).toString().padLeft(2, '0');
  return '$m:$s';
}

/// زر/شريط تسجيل صوتي حقيقي: يسجل بالميكروفون ويرجع الريكورد
/// كـ data URL (`data:audio/mp4;base64,...`) عبر [onChanged]،
/// أو null لو العميل مسحه. فيه معاينة تشغيل قبل الإرسال.
class VoiceRecorderBar extends StatefulWidget {
  final void Function(String? voiceDataUrl) onChanged;
  final String idleLabel;
  final Duration maxDuration;

  /// يبدأ التسجيل فور ظهور الشريط (لما العميل يدوس زرار الميكروفون جنب الشرح).
  final bool autoStart;

  const VoiceRecorderBar({
    super.key,
    required this.onChanged,
    this.idleLabel = 'سجّل شرح صوتي',
    this.maxDuration = const Duration(seconds: 120),
    this.autoStart = false,
  });

  @override
  State<VoiceRecorderBar> createState() => _VoiceRecorderBarState();
}

class _VoiceRecorderBarState extends State<VoiceRecorderBar> {
  final AudioRecorder _recorder = AudioRecorder();
  Timer? _timer;
  bool _recording = false;
  bool _busy = false;
  Duration _elapsed = Duration.zero;
  String? _voiceDataUrl;
  Duration _recordedDuration = Duration.zero;

  @override
  void initState() {
    super.initState();
    if (widget.autoStart) {
      WidgetsBinding.instance.addPostFrameCallback((_) => _start());
    }
  }

  @override
  void dispose() {
    _timer?.cancel();
    _recorder.dispose();
    super.dispose();
  }

  Future<void> _start() async {
    if (_busy || _recording) return;
    setState(() => _busy = true);
    try {
      final allowed = await _recorder.hasPermission();
      if (!allowed) {
        if (mounted) {
          ScaffoldMessenger.of(context).showSnackBar(
            const SnackBar(
                content:
                    Text('لازم تسمح باستخدام الميكروفون عشان تسجل شرح صوتي')),
          );
        }
        return;
      }
      final dir = await getTemporaryDirectory();
      final path =
          '${dir.path}/otlobha_voice_${DateTime.now().millisecondsSinceEpoch}.m4a';
      await _recorder.start(
        const RecordConfig(
          encoder: AudioEncoder.aacLc,
          bitRate: 64000,
          sampleRate: 44100,
          numChannels: 1,
        ),
        path: path,
      );
      if (!mounted) return;
      setState(() {
        _recording = true;
        _elapsed = Duration.zero;
        _voiceDataUrl = null;
      });
      widget.onChanged(null);
      _timer?.cancel();
      _timer = Timer.periodic(const Duration(seconds: 1), (_) {
        if (!mounted) return;
        setState(() => _elapsed += const Duration(seconds: 1));
        if (_elapsed >= widget.maxDuration) {
          _stop();
        }
      });
    } catch (_) {
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          const SnackBar(content: Text('تعذر بدء التسجيل، جرّب تاني')),
        );
      }
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<void> _stop() async {
    if (!_recording) return;
    _timer?.cancel();
    setState(() {
      _recording = false;
      _busy = true;
    });
    try {
      final path = await _recorder.stop();
      String? dataUrl;
      if (path != null && path.isNotEmpty) {
        final file = File(path);
        if (await file.exists()) {
          final bytes = await file.readAsBytes();
          if (bytes.isNotEmpty) {
            dataUrl = 'data:audio/mp4;base64,${base64Encode(bytes)}';
          }
          try {
            await file.delete();
          } catch (_) {}
        }
      }
      if (!mounted) return;
      setState(() {
        _voiceDataUrl = dataUrl;
        _recordedDuration = _elapsed;
      });
      widget.onChanged(dataUrl);
      if (dataUrl == null) {
        ScaffoldMessenger.of(context).showSnackBar(
          const SnackBar(content: Text('الريكورد فاضي، سجّل تاني')),
        );
      }
    } catch (_) {
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          const SnackBar(content: Text('تعذر حفظ الريكورد، جرّب تاني')),
        );
      }
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  void _clear() {
    setState(() {
      _voiceDataUrl = null;
      _recordedDuration = Duration.zero;
      _elapsed = Duration.zero;
    });
    widget.onChanged(null);
  }

  @override
  Widget build(BuildContext context) {
    if (_recording) {
      return Container(
        padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 8),
        decoration: BoxDecoration(
          color: const Color(0xFFFEF2F2),
          borderRadius: BorderRadius.circular(14),
          border: Border.all(color: kOtlobhaRed.withValues(alpha: 0.45)),
        ),
        child: Row(
          children: [
            const _RecordingDot(),
            const SizedBox(width: 8),
            Text(
              'جاري التسجيل… ${formatVoiceDuration(_elapsed)}',
              style: const TextStyle(
                  fontWeight: FontWeight.w800, color: kOtlobhaRed),
            ),
            const Spacer(),
            ElevatedButton.icon(
              onPressed: _busy ? null : _stop,
              icon: const Icon(Icons.stop_rounded, size: 18),
              label: const Text('إيقاف'),
              style: ElevatedButton.styleFrom(
                backgroundColor: kOtlobhaRed,
                foregroundColor: Colors.white,
                shape: RoundedRectangleBorder(
                    borderRadius: BorderRadius.circular(12)),
              ),
            ),
          ],
        ),
      );
    }

    if (_voiceDataUrl != null) {
      return Container(
        padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 6),
        decoration: BoxDecoration(
          color: const Color(0xFFFFFBEB),
          borderRadius: BorderRadius.circular(14),
          border: Border.all(color: kOtlobhaYellow.withValues(alpha: 0.7)),
        ),
        child: Row(
          children: [
            Expanded(
              child: VoicePlaybackButton(
                source: _voiceDataUrl!,
                label:
                    'شرحك الصوتي (${formatVoiceDuration(_recordedDuration)})',
              ),
            ),
            IconButton(
              tooltip: 'تسجيل من جديد',
              onPressed: _busy ? null : _start,
              icon: const Icon(Icons.mic_rounded, color: kOtlobhaRed),
            ),
            IconButton(
              tooltip: 'مسح الريكورد',
              onPressed: _busy ? null : _clear,
              icon: Icon(Icons.delete_outline_rounded,
                  color: Colors.grey.shade700),
            ),
          ],
        ),
      );
    }

    return OutlinedButton.icon(
      onPressed: _busy ? null : _start,
      icon: _busy
          ? const SizedBox(
              width: 18,
              height: 18,
              child:
                  CircularProgressIndicator(strokeWidth: 2, color: kOtlobhaRed),
            )
          : const Icon(Icons.mic_rounded, color: kOtlobhaRed),
      label: Text(
        widget.idleLabel,
        style: const TextStyle(fontWeight: FontWeight.w800, color: kOtlobhaRed),
      ),
      style: OutlinedButton.styleFrom(
        side: const BorderSide(color: kOtlobhaRed),
        padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 12),
        shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(14)),
      ),
    );
  }
}

class _RecordingDot extends StatefulWidget {
  const _RecordingDot();

  @override
  State<_RecordingDot> createState() => _RecordingDotState();
}

class _RecordingDotState extends State<_RecordingDot>
    with SingleTickerProviderStateMixin {
  late final AnimationController _ctrl = AnimationController(
    vsync: this,
    duration: const Duration(milliseconds: 650),
  )..repeat(reverse: true);

  @override
  void dispose() {
    _ctrl.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    return FadeTransition(
      opacity: Tween<double>(begin: 0.25, end: 1).animate(_ctrl),
      child: Container(
        width: 12,
        height: 12,
        decoration:
            const BoxDecoration(color: kOtlobhaRed, shape: BoxShape.circle),
      ),
    );
  }
}

/// زرار تشغيل ريكورد: يقبل رابط http أو data URL، مع شريط تقدم ووقت.
class VoicePlaybackButton extends StatefulWidget {
  final String source;
  final String label;
  final Color color;

  const VoicePlaybackButton({
    super.key,
    required this.source,
    this.label = 'رسالة صوتية',
    this.color = kOtlobhaRed,
  });

  @override
  State<VoicePlaybackButton> createState() => _VoicePlaybackButtonState();
}

class _VoicePlaybackButtonState extends State<VoicePlaybackButton> {
  final AudioPlayer _player = AudioPlayer();
  final List<StreamSubscription<dynamic>> _subs = [];
  bool _playing = false;
  bool _loading = false;
  Duration _position = Duration.zero;
  Duration _duration = Duration.zero;

  @override
  void initState() {
    super.initState();
    _subs.add(_player.onPlayerStateChanged.listen((state) {
      if (!mounted) return;
      setState(() {
        _playing = state == PlayerState.playing;
        if (state == PlayerState.playing || state == PlayerState.paused) {
          _loading = false;
        }
      });
    }));
    _subs.add(_player.onPositionChanged.listen((pos) {
      if (mounted) setState(() => _position = pos);
    }));
    _subs.add(_player.onDurationChanged.listen((dur) {
      if (mounted) setState(() => _duration = dur);
    }));
    _subs.add(_player.onPlayerComplete.listen((_) {
      if (!mounted) return;
      setState(() {
        _playing = false;
        _position = Duration.zero;
      });
    }));
  }

  @override
  void dispose() {
    for (final sub in _subs) {
      sub.cancel();
    }
    _player.dispose();
    super.dispose();
  }

  Source _resolveSource() {
    final s = widget.source.trim();
    if (s.startsWith('data:')) {
      final comma = s.indexOf(',');
      if (comma >= 0) {
        return BytesSource(base64Decode(s.substring(comma + 1)));
      }
    }
    return UrlSource(s);
  }

  Future<void> _toggle() async {
    try {
      if (_playing) {
        await _player.pause();
        return;
      }
      setState(() => _loading = true);
      if (_position > Duration.zero &&
          (_duration == Duration.zero || _position < _duration)) {
        await _player.resume();
      } else {
        await _player.play(_resolveSource());
      }
    } catch (_) {
      if (!mounted) return;
      setState(() => _loading = false);
      ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(content: Text('تعذر تشغيل الريكورد')),
      );
    }
  }

  @override
  Widget build(BuildContext context) {
    final total = _duration.inMilliseconds;
    final progress =
        total > 0 ? (_position.inMilliseconds / total).clamp(0.0, 1.0) : 0.0;
    return Row(
      mainAxisSize: MainAxisSize.min,
      children: [
        IconButton(
          onPressed: _toggle,
          icon: _loading
              ? SizedBox(
                  width: 22,
                  height: 22,
                  child: CircularProgressIndicator(
                      strokeWidth: 2, color: widget.color),
                )
              : Icon(
                  _playing
                      ? Icons.pause_circle_filled_rounded
                      : Icons.play_circle_fill_rounded,
                  color: widget.color,
                  size: 34,
                ),
        ),
        Flexible(
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            mainAxisSize: MainAxisSize.min,
            children: [
              Text(
                widget.label,
                maxLines: 1,
                overflow: TextOverflow.ellipsis,
                style:
                    const TextStyle(fontSize: 12, fontWeight: FontWeight.w700),
              ),
              const SizedBox(height: 3),
              ClipRRect(
                borderRadius: BorderRadius.circular(4),
                child: LinearProgressIndicator(
                  value: progress,
                  minHeight: 4,
                  backgroundColor: Colors.grey.shade300,
                  valueColor: AlwaysStoppedAnimation<Color>(widget.color),
                ),
              ),
              const SizedBox(height: 2),
              Text(
                '${formatVoiceDuration(_position)} / ${formatVoiceDuration(_duration)}',
                style: TextStyle(fontSize: 10, color: Colors.grey.shade600),
              ),
            ],
          ),
        ),
      ],
    );
  }
}
