import 'dart:async';
import 'dart:math';

/// Single-flight WebSocket reconnect helper with Exponential Backoff + Jitter.
/// Prevents reconnect storms and duplicate concurrent reconnect timers.
class WsBackoffController {
  WsBackoffController({
    this.baseDelay = const Duration(seconds: 1),
    this.maxDelay = const Duration(seconds: 30),
    this.jitterRatio = 0.25,
  });

  final Duration baseDelay;
  final Duration maxDelay;
  final double jitterRatio;

  final Random _rng = Random();
  Timer? _timer;
  int _attempt = 0;
  bool _disposed = false;
  bool _inFlight = false;

  bool get isDisposed => _disposed;
  bool get isConnecting => _inFlight;
  int get attempt => _attempt;

  /// Marks the start of a connection attempt. Returns false if a connect is
  /// already in flight or the controller is disposed.
  bool beginConnect() {
    if (_disposed || _inFlight) return false;
    _timer?.cancel();
    _timer = null;
    _inFlight = true;
    return true;
  }

  /// Marks that the socket connected cleanly; resets backoff counter.
  void onConnected() {
    _inFlight = false;
    _attempt = 0;
    _timer?.cancel();
    _timer = null;
  }

  /// Computes next backoff delay with bounded +/- jitter.
  Duration nextDelay() {
    final safeAttempt = _attempt.clamp(0, 10);
    final expMs = min(
      maxDelay.inMilliseconds,
      baseDelay.inMilliseconds * (1 << safeAttempt),
    );
    final clampedRatio = jitterRatio.clamp(0.0, 0.5);
    final jitterSpan = expMs * clampedRatio;
    final randomized = expMs + ((_rng.nextDouble() * 2.0) - 1.0) * jitterSpan;
    final bounded = randomized.round().clamp(
          baseDelay.inMilliseconds,
          maxDelay.inMilliseconds,
        );
    return Duration(milliseconds: bounded);
  }

  /// Schedules a single-flight reconnect after Exponential Backoff + Jitter.
  void scheduleReconnect(void Function() onReconnect) {
    _inFlight = false;
    if (_disposed) return;
    if (_timer != null && _timer!.isActive) return;
    final delay = nextDelay();
    _attempt = min(_attempt + 1, 10);
    _timer = Timer(delay, () {
      _timer = null;
      if (_disposed) return;
      onReconnect();
    });
  }

  void cancelPending() {
    _inFlight = false;
    _timer?.cancel();
    _timer = null;
  }

  void dispose() {
    _disposed = true;
    cancelPending();
  }
}
