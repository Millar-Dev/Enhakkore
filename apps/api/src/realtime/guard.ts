import type { Socket } from 'socket.io';
import { z } from 'zod';

/**
 * Input safety for socket events.
 *
 * Everything a client sends over a socket is untrusted: it may be missing, an
 * object, an array, a number or a megabyte of text. Every event therefore goes
 * through `onEvent`, which
 *   - spends a token from the connection's rate-limit bucket,
 *   - validates the payload with zod before any handler code runs,
 *   - catches synchronous throws and rejected promises from the handler, so a
 *     bug or a database error can never become an unhandled rejection that
 *     takes the whole process down.
 * Clients get a short error code (by ack, when they passed one), never a stack.
 */

/** Database ids (cuid) and the like: short, URL-safe, nothing else. */
export const idSchema = z.string().min(1).max(64).regex(/^[A-Za-z0-9_-]+$/);

/** Live-scores rooms a client may watch. */
export const sportsRoomSchema = z
  .string()
  .max(160)
  .regex(/^(live:[a-z-]{1,40}|match:[a-z-]{1,40}:\d{1,12}|local:[a-z0-9-]{1,120})$/);

/** Any room name a client asks to stop watching (leaving a room it never joined is harmless). */
export const unwatchSchema = z.string().min(1).max(160);

export type Ack = (response: { ok: boolean; error?: string }) => void;

/** Token bucket: `capacity` events at once, refilled at `perSecond`. */
export class TokenBucket {
  private tokens: number;
  private last = Date.now();
  constructor(
    private readonly capacity: number,
    private readonly perSecond: number,
  ) {
    this.tokens = capacity;
  }

  take(): boolean {
    const now = Date.now();
    this.tokens = Math.min(this.capacity, this.tokens + ((now - this.last) / 1000) * this.perSecond);
    this.last = now;
    if (this.tokens < 1) return false;
    this.tokens -= 1;
    return true;
  }
}

/** Per-connection limits. A normal client sends a handful of joins on connect and a typing signal every few seconds. */
export const EVENT_BURST = 30;
export const EVENT_REFILL_PER_SECOND = 5;
/** A client that keeps flooding after being throttled this many times (within one bucket lifetime) is disconnected. */
export const FLOOD_DISCONNECT_AFTER = 100;

interface Guarded {
  bucket: TokenBucket;
  dropped: number;
}

function guardOf(socket: Socket): Guarded {
  const data = socket.data as { guard?: Guarded };
  if (!data.guard) data.guard = { bucket: new TokenBucket(EVENT_BURST, EVENT_REFILL_PER_SECOND), dropped: 0 };
  return data.guard;
}

export function logRealtimeError(event: string, error: unknown) {
  const message = error instanceof Error ? `${error.name}: ${error.message.split('\n')[0]}` : String(error);
  console.error(`[realtime] handler for "${event}" failed: ${message.slice(0, 500)}`);
}

function reply(ack: Ack | undefined, response: { ok: boolean; error?: string }) {
  if (!ack) return;
  try {
    ack(response);
  } catch (error) {
    logRealtimeError('ack', error);
  }
}

/**
 * Registers a validated, rate-limited, crash-proof handler.
 * The handler gets the parsed payload and the client's ack callback (if any).
 */
export function onEvent<S extends z.ZodTypeAny>(
  socket: Socket,
  event: string,
  schema: S,
  handler: (payload: z.infer<S>, ack: Ack | undefined) => unknown,
) {
  socket.on(event, (...args: unknown[]) => {
    try {
      const last = args[args.length - 1];
      const ack = typeof last === 'function' ? (args.pop() as Ack) : undefined;
      const guard = guardOf(socket);
      if (!guard.bucket.take()) {
        guard.dropped += 1;
        if (guard.dropped >= FLOOD_DISCONNECT_AFTER) {
          console.warn(`[realtime] disconnecting a flooding client (${event})`);
          socket.disconnect(true);
          return;
        }
        reply(ack, { ok: false, error: 'rate_limited' });
        return;
      }
      const parsed = schema.safeParse(args[0]);
      if (!parsed.success) {
        reply(ack, { ok: false, error: 'invalid_payload' });
        return;
      }
      const result = handler(parsed.data, ack);
      if (result && typeof (result as Promise<unknown>).then === 'function') {
        (result as Promise<unknown>).then(undefined, (error: unknown) => {
          logRealtimeError(event, error);
          reply(ack, { ok: false, error: 'server_error' });
        });
      }
    } catch (error) {
      logRealtimeError(event, error);
    }
  });
}
