import type { ClientMessage, ServerMessage } from "./types";

export type ConnectionState = "connecting" | "open" | "reconnecting" | "closed";

export interface RoomSocketHandlers {
  onState: (state: ServerMessage & { type: "state" }) => void;
  onGuessResult: (correct: boolean, text: string) => void;
  onError: (code: string, message: string, line?: number, column?: number) => void;
  onKicked: (reason: string) => void;
  onConnState: (state: ConnectionState) => void;
  /** Terminal close: 4401/4404/4409, or -1 when reconnection attempts are exhausted. */
  onTerminal?: (code: number) => void;
  onOpen?: () => void;
}

const RECONNECT_DELAYS = [500, 1000, 2000, 3000, 4000, 4000]; // ms, max 6 attempts
const MAX_ATTEMPTS = RECONNECT_DELAYS.length;

function wsUrl(code: string, playerId: string, token: string): string {
  const proto = window.location.protocol === "https:" ? "wss:" : "ws:";
  const host = window.location.host;
  const params = new URLSearchParams({ room: code, player: playerId, token });
  return `${proto}//${host}/ws?${params.toString()}`;
}

/**
 * RoomSocket owns the WebSocket lifecycle: connect, dispatch by message type,
 * queue messages while disconnected, and reconnect with exponential backoff.
 */
export class RoomSocket {
  private ws: WebSocket | null = null;
  private queue: ClientMessage[] = [];
  private attempts = 0;
  private manualClose = false;
  private reconnecting = false;
  private reconnectTimer = 0;
  private pingTimer = 0;
  private readonly url: string;
  private readonly handlers: RoomSocketHandlers;

  constructor(
    code: string,
    playerId: string,
    token: string,
    handlers: RoomSocketHandlers,
  ) {
    this.url = wsUrl(code, playerId, token);
    this.handlers = handlers;
  }

  connect(): void {
    this.manualClose = false;
    this.openSocket(false);
  }

  private openSocket(isReconnect: boolean): void {
    this.handlers.onConnState(isReconnect ? "reconnecting" : "connecting");
    let ws: WebSocket;
    try {
      ws = new WebSocket(this.url);
    } catch {
      this.scheduleReconnect();
      return;
    }
    this.ws = ws;

    ws.onopen = () => {
      this.attempts = 0;
      this.reconnecting = false;
      this.handlers.onConnState("open");
      this.handlers.onOpen?.();
      this.flushQueue();
      this.startPing();
    };

    ws.onmessage = (event) => this.handleMessage(event);

    ws.onclose = (event) => {
      this.stopPing();
      this.ws = null;
      if (this.manualClose) {
        this.handlers.onConnState("closed");
        return;
      }
      // Terminal close codes: token invalid / room missing / full.
      if (event.code === 4401 || event.code === 4404 || event.code === 4409) {
        this.manualClose = true;
        this.handlers.onConnState("closed");
        this.handlers.onTerminal?.(event.code);
        return;
      }
      this.scheduleReconnect();
    };

    ws.onerror = () => {
      // onclose will follow and handle reconnect.
    };
  }

  private handleMessage(event: MessageEvent): void {
    let msg: ServerMessage;
    try {
      msg = JSON.parse(event.data as string) as ServerMessage;
    } catch {
      return;
    }
    switch (msg.type) {
      case "state":
        this.handlers.onState(msg);
        break;
      case "guess_result":
        this.handlers.onGuessResult(msg.correct, msg.text);
        break;
      case "kicked":
        this.manualClose = true;
        this.handlers.onKicked(msg.reason);
        break;
      case "error":
        this.handlers.onError(msg.code, msg.message, msg.line, msg.column);
        break;
      case "pong":
        break;
    }
  }

  private scheduleReconnect(): void {
    if (this.manualClose) return;
    if (this.attempts >= MAX_ATTEMPTS) {
      this.handlers.onConnState("closed");
      // -1 signals "reconnection attempts exhausted" to the UI.
      this.handlers.onTerminal?.(-1);
      return;
    }
    const delay = RECONNECT_DELAYS[Math.min(this.attempts, RECONNECT_DELAYS.length - 1)];
    this.attempts += 1;
    this.reconnecting = true;
    this.handlers.onConnState("reconnecting");
    this.reconnectTimer = window.setTimeout(() => this.openSocket(true), delay);
  }

  send(msg: ClientMessage): void {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify(msg));
    } else {
      this.queue.push(msg);
    }
  }

  private flushQueue(): void {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return;
    const pending = this.queue;
    this.queue = [];
    for (const msg of pending) {
      try {
        this.ws.send(JSON.stringify(msg));
      } catch {
        this.queue.push(msg);
      }
    }
  }

  private startPing(): void {
    this.stopPing();
    this.pingTimer = window.setInterval(() => {
      this.send({ type: "ping", t: Date.now() });
    }, 25000);
  }

  private stopPing(): void {
    if (this.pingTimer) {
      window.clearInterval(this.pingTimer);
      this.pingTimer = 0;
    }
  }

  isOpen(): boolean {
    return !!this.ws && this.ws.readyState === WebSocket.OPEN;
  }

  close(): void {
    this.manualClose = true;
    this.stopPing();
    if (this.reconnectTimer) {
      window.clearTimeout(this.reconnectTimer);
      this.reconnectTimer = 0;
    }
    if (this.ws) {
      try {
        this.ws.close();
      } catch {
        /* ignore */
      }
      this.ws = null;
    }
  }

  getReconnecting(): boolean {
    return this.reconnecting;
  }
}
