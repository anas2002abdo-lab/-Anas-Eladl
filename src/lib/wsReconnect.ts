export interface WsBackoffConfig {
  baseDelayMs?: number;
  maxDelayMs?: number;
  jitterRatio?: number;
}

/**
 * Computes Exponential Backoff with bounded +/- jitter to prevent
 * thundering-herd reconnect storms after brief server restarts.
 */
export function computeWsBackoffDelayMs(attempt: number, cfg: WsBackoffConfig = {}): number {
  const base = Math.max(250, cfg.baseDelayMs ?? 1000);
  const max = Math.max(base, cfg.maxDelayMs ?? 30_000);
  const jitterRatio = Math.min(0.5, Math.max(0, cfg.jitterRatio ?? 0.25));
  const safeAttempt = Math.max(0, Math.min(10, Math.floor(attempt)));
  const expDelay = Math.min(max, base * Math.pow(2, safeAttempt));
  const jitterSpan = expDelay * jitterRatio;
  const randomized = expDelay + (Math.random() * 2 - 1) * jitterSpan;
  return Math.max(base, Math.min(max, Math.round(randomized)));
}

export interface ManagedWebSocketOptions {
  buildUrl: () => string;
  getProtocols?: () => string[] | undefined;
  onOpen?: () => void;
  onMessage: (evt: MessageEvent) => void;
  onClose?: () => void;
  shouldReconnect?: () => boolean;
  backoff?: WsBackoffConfig;
}

export interface ManagedWebSocketController {
  connect: () => void;
  dispose: () => void;
  isOpen: () => boolean;
}

/**
 * Single-flight WebSocket manager with Exponential Backoff + Jitter.
 * Guarantees at most one active socket or pending reconnect timer at any time.
 */
export function createManagedWebSocket(opts: ManagedWebSocketOptions): ManagedWebSocketController {
  let disposed = false;
  let ws: WebSocket | null = null;
  let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  let connecting = false;
  let attempt = 0;

  const clearTimer = () => {
    if (reconnectTimer !== null) {
      clearTimeout(reconnectTimer);
      reconnectTimer = null;
    }
  };

  const scheduleReconnect = () => {
    if (disposed) return;
    if (opts.shouldReconnect && !opts.shouldReconnect()) return;
    if (reconnectTimer !== null) return; // Single-flight timer guard
    const delayMs = computeWsBackoffDelayMs(attempt, opts.backoff);
    attempt = Math.min(attempt + 1, 10);
    reconnectTimer = setTimeout(() => {
      reconnectTimer = null;
      connect();
    }, delayMs);
  };

  const connect = () => {
    if (disposed || connecting) return;
    if (opts.shouldReconnect && !opts.shouldReconnect()) return;
    if (ws && (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING)) {
      return;
    }

    clearTimer();
    connecting = true;

    try {
      const url = opts.buildUrl();
      const protocols = opts.getProtocols?.();
      const socket = new WebSocket(url, protocols);
      ws = socket;

      socket.onopen = () => {
        connecting = false;
        if (disposed || ws !== socket) {
          socket.close();
          return;
        }
        attempt = 0; // Reset backoff after successful handshake
        opts.onOpen?.();
      };

      socket.onmessage = (evt) => {
        if (disposed || ws !== socket) return;
        opts.onMessage(evt);
      };

      socket.onerror = () => {
        if (ws !== socket) return;
        connecting = false;
      };

      socket.onclose = () => {
        if (ws === socket) {
          ws = null;
        }
        connecting = false;
        opts.onClose?.();
        scheduleReconnect();
      };
    } catch {
      connecting = false;
      scheduleReconnect();
    }
  };

  const dispose = () => {
    disposed = true;
    connecting = false;
    clearTimer();
    const current = ws;
    ws = null;
    if (current && (current.readyState === WebSocket.OPEN || current.readyState === WebSocket.CONNECTING)) {
      try {
        current.close();
      } catch {
        // ignore close error
      }
    }
  };

  const isOpen = () => Boolean(ws && ws.readyState === WebSocket.OPEN);

  return { connect, dispose, isOpen };
}
