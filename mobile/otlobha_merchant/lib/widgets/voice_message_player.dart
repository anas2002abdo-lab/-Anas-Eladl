import 'dart:async';
import 'dart:convert';

import 'package:audioplayers/audioplayers.dart';
import 'package:flutter/material.dart';

import '../core/api_client.dart';

/// Plays a voice note from a URL or a base64 data URL (problem recordings
/// and chat voice messages).
class VoiceMessagePlayer extends StatefulWidget {
  final String source;
  final String label;
  final Color? foreground;

  const VoiceMessagePlayer({
    super.key,
    required this.source,
    this.label = 'ريكورد صوتي',
    this.foreground,
  });

  @override
  State<VoiceMessagePlayer> createState() => _VoiceMessagePlayerState();
}

class _VoiceMessagePlayerState extends State<VoiceMessagePlayer> {
  final AudioPlayer _player = AudioPlayer();
  bool _playing = false;
  bool _loading = false;
  Duration _position = Duration.zero;
  Duration _duration = Duration.zero;
  StreamSubscription<PlayerState>? _stateSub;
  StreamSubscription<Duration>? _posSub;
  StreamSubscription<Duration>? _durSub;

  @override
  void initState() {
    super.initState();
    _stateSub = _player.onPlayerStateChanged.listen((s) {
      if (!mounted) return;
      setState(() {
        _playing = s == PlayerState.playing;
        if (s == PlayerState.completed) _position = Duration.zero;
      });
    });
    _posSub = _player.onPositionChanged.listen((d) {
      if (mounted) setState(() => _position = d);
    });
    _durSub = _player.onDurationChanged.listen((d) {
      if (mounted) setState(() => _duration = d);
    });
  }

  @override
  void dispose() {
    _stateSub?.cancel();
    _posSub?.cancel();
    _durSub?.cancel();
    _player.dispose();
    super.dispose();
  }

  Future<void> _toggle() async {
    try {
      if (_playing) {
        await _player.pause();
        return;
      }
      if (_position > Duration.zero && _position < _duration) {
        await _player.resume();
        return;
      }
      setState(() => _loading = true);
      final src = widget.source.trim();
      if (src.startsWith('data:')) {
        final comma = src.indexOf(',');
        final bytes = base64Decode(src.substring(comma + 1));
        await _player.play(BytesSource(bytes));
      } else {
        await _player.play(UrlSource(MerchantApiClient.resolveMediaUrl(src)));
      }
    } catch (_) {
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          const SnackBar(content: Text('تعذر تشغيل الريكورد الصوتي')),
        );
      }
    } finally {
      if (mounted) setState(() => _loading = false);
    }
  }

  String _fmt(Duration d) {
    final m = d.inMinutes.toString().padLeft(2, '0');
    final s = (d.inSeconds % 60).toString().padLeft(2, '0');
    return '$m:$s';
  }

  @override
  Widget build(BuildContext context) {
    final fg = widget.foreground ?? const Color(0xFF0F766E);
    final total = _duration.inMilliseconds;
    final progress =
        total > 0 ? (_position.inMilliseconds / total).clamp(0.0, 1.0) : 0.0;
    return Row(
      mainAxisSize: MainAxisSize.min,
      children: [
        IconButton(
          onPressed: _loading ? null : _toggle,
          icon: _loading
              ? SizedBox(
                  width: 20,
                  height: 20,
                  child: CircularProgressIndicator(strokeWidth: 2, color: fg))
              : Icon(
                  _playing
                      ? Icons.pause_circle_filled
                      : Icons.play_circle_filled,
                  color: fg,
                  size: 34),
          padding: EdgeInsets.zero,
          constraints: const BoxConstraints(),
        ),
        const SizedBox(width: 8),
        Expanded(
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            mainAxisSize: MainAxisSize.min,
            children: [
              Text(widget.label,
                  style: TextStyle(
                      fontSize: 12, fontWeight: FontWeight.w800, color: fg)),
              const SizedBox(height: 4),
              LinearProgressIndicator(
                value: progress.toDouble(),
                minHeight: 4,
                borderRadius: BorderRadius.circular(4),
                color: fg,
                backgroundColor: fg.withValues(alpha: 0.18),
              ),
              const SizedBox(height: 2),
              Text(
                _duration > Duration.zero
                    ? '${_fmt(_position)} / ${_fmt(_duration)}'
                    : 'اضغط للتشغيل',
                style: TextStyle(
                    fontSize: 10.5, color: fg.withValues(alpha: 0.75)),
              ),
            ],
          ),
        ),
      ],
    );
  }
}

/// First non-empty voice field among the names the API may use.
String voiceSourceOf(Map<String, dynamic> row) {
  for (final key in const [
    'voice_url',
    'audio_url',
    'problem_voice_url',
    'voice_data_url',
    'audio_data_url',
    'recording_url',
    'attachment_url',
  ]) {
    final v = (row[key] ?? '').toString().trim();
    if (v.isNotEmpty) return v;
  }
  return '';
}
