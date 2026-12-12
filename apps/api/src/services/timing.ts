import type { NextFunction, Request, Response } from 'express';
import { prisma } from '../lib/prisma';

/**
 * Production timing, so slow screens can be measured instead of guessed.
 * Logs only the method, the address without its query string, the status and
 * the time taken: never bodies, tokens or who asked.
 */
export const SLOW_REQUEST_MS = 700;

export function slowRequestLog(thresholdMs = SLOW_REQUEST_MS) {
  return (req: Request, res: Response, next: NextFunction) => {
    const started = process.hrtime.bigint();
    res.on('finish', () => {
      const ms = Number(process.hrtime.bigint() - started) / 1e6;
      if (ms < thresholdMs) return;
      const path = req.originalUrl.split('?')[0];
      console.log(`[timing] slow ${req.method} ${path} ${res.statusCode} ${Math.round(ms)}ms`);
    });
    next();
  };
}

/** Three tiny queries in a row: how long one trip to the database takes. */
export async function databaseRoundTrip(): Promise<{ min: number; max: number } | null> {
  try {
    const times: number[] = [];
    for (let i = 0; i < 3; i++) {
      const started = process.hrtime.bigint();
      await prisma.$queryRawUnsafe('SELECT 1');
      times.push(Number(process.hrtime.bigint() - started) / 1e6);
    }
    return { min: Math.round(Math.min(...times)), max: Math.round(Math.max(...times)) };
  } catch {
    return null;
  }
}

export async function logDatabaseRoundTrip() {
  const trip = await databaseRoundTrip();
  console.log(trip ? `[timing] database round trip ${trip.min}ms (slowest of 3: ${trip.max}ms)` : '[timing] database round trip failed');
}
