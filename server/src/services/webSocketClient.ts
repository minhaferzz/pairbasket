/**
 * What the server's WebSocket clients (Home Assistant, the Z-Wave JS server) share: the little
 * they need of a WebSocket, and a limit on connecting out.
 */

/** What a client needs of a WebSocket: Node's built-in one, or a fake in tests. */
export interface WebSocketLike {
  send(data: string): void;
  close(): void;
  addEventListener(type: 'open' | 'error', listener: () => void): void;
  /** `code` is the close code, such as 1013 (try again later), when the far end gave one. */
  addEventListener(type: 'close', listener: (event?: { code?: number }) => void): void;
  addEventListener(type: 'message', listener: (event: { data: unknown }) => void): void;
}
export type WebSocketFactory = (url: string) => WebSocketLike;

/** Node's own WebSocket, as a `WebSocketLike`. */
export const nodeWebSocket: WebSocketFactory = (url) => new WebSocket(url) as unknown as WebSocketLike;

/**
 * Limits connections out to one service: a few at once, and so many a minute. Each takes up to
 * its time limit, and the address can be any the server reaches, so this keeps a connection
 * test from being run in bulk. Each service has its own, so one can't starve another.
 */
export class ConnectionLimiter {
  private active = 0;
  private readonly started: number[] = [];

  constructor(
    private readonly limits: { concurrent: number; perMinute: number } = { concurrent: 2, perMinute: 20 },
    private readonly now: () => number = Date.now
  ) {}

  /** A slot to connect, with the function that gives it back; null when the limit is reached. */
  acquire(): (() => void) | null {
    const now = this.now();
    while (this.started.length && this.started[0]! <= now - 60_000) this.started.shift();
    if (this.active >= this.limits.concurrent || this.started.length >= this.limits.perMinute) return null;
    this.active++;
    this.started.push(now);
    let released = false;
    return () => {
      if (released) return;
      released = true;
      this.active--;
    };
  }
}
