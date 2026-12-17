import fs from 'node:fs';
import compression from 'compression';
import cors from 'cors';
import { contentTypeOf } from './services/storage/db';
import { readStored } from './services/storage/local';
import { slowRequestLog } from './services/timing';
import { fileCache, limitTo, resizeTo, sizedWidth, type CachedFile } from './services/storage/sized';
import express from 'express';
import helmet from 'helmet';
import morgan from 'morgan';
import { env } from './env';
import { errorHandler, notFoundHandler } from './middleware/error';
import { optionalAuth } from './middleware/auth';
import { addressBackstop, perMemberLimiter } from './middleware/rateLimits';
import { clientIpMiddleware } from './lib/clientIp';
import { apiRouter } from './routes';
import { activityMiddleware } from './services/quietScheduler';

const LIVE_PATH = /^\/sports\/(live|match\/|local\/|s\/[a-z-]+\/(live|games)|schedule|fixtures)/;

export function createApp() {
  const app = express();

  // Behind proxies in production. `trust proxy` covers protocol/host; the visitor's
  // address (req.ip, used by sign-in records, sessions, audit and rate limits) is
  // worked out from the whole proxy chain by clientIpMiddleware (lib/clientIp.ts).
  app.set('trust proxy', 1);
  app.use(clientIpMiddleware);

  // Any request except a health check counts as someone using Enhakkore (wakes background jobs; see quietScheduler).
  app.use(activityMiddleware);
  app.use(helmet({ crossOriginResourcePolicy: { policy: 'cross-origin' } }));
  app.use(
    cors({
      origin: env.corsOrigins,
      credentials: true,
    }),
  );
  // Gzip responses: listing pages send large JSON, and most visitors are on mobile data.
  app.use(compression({ threshold: 1024 }));
  app.use(express.json({ limit: '1mb' }));
  app.use(express.urlencoded({ extended: true }));

  // Request logs help while developing and would drown the test output.
  if (!env.isProduction && env.nodeEnv !== 'test') {
    app.use(morgan('dev'));
  }
  // In production, only slow requests are logged (address and time, nothing personal).
  if (env.isProduction) app.use(slowRequestLog());

  // Rate limits (A6): a generous per-address backstop before any token is
  // checked, then each signed-in member's own budget once we know who it is.
  app.use(addressBackstop());

  app.use(optionalAuth);
  app.use(perMemberLimiter());

  // Files held on local disk while no Cloudinary account is configured. Only
  // the public half is served this way; verification documents live in a
  // separate directory that is never mounted, and are released one request at a
  // time by a route that checks who is asking.
  // Smaller copies for cards and lists (`?w=640`), served before the full-size files.
  app.get('/uploads/*', async (req, res, next) => {
    try {
      const rel = decodeURIComponent(req.path.replace(/^\/uploads\//, ''));
      const width = sizedWidth(req.query.w, rel);
      if (!width) return next();
      const key = `${rel}@${width}`;
      let file = fileCache.get(key);
      if (!file) {
        const original = await readOriginal(rel);
        if (!original) return next();
        const small = await resizeTo(original.bytes, width);
        if (!small) {
          // Busy resizing others: send the full photo now, but let the phone or
          // browser keep it only briefly, so it asks for the small copy again.
          res.setHeader('Cache-Control', 'public, max-age=60');
          res.type(original.contentType);
          return res.send(original.bytes);
        }
        file = small;
        fileCache.set(key, file);
      }
      res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
      res.type(file.contentType);
      res.send(file.bytes);
    } catch (error) {
      next(error);
    }
  });
  if (env.storage.provider === 'local') {
    const publicDir = `${env.storage.localDir}/public`;
    fs.mkdirSync(publicDir, { recursive: true });
    app.use('/uploads', express.static(publicDir, { maxAge: '1y', index: false, dotfiles: 'deny' }));
  }
  // Files kept in the database (uploads after a redeploy, downloaded club logos).
  // After a redeploy the disk is empty: serve the database copy instead.
  app.get('/uploads/*', async (req, res, next) => {
    try {
      const rel = decodeURIComponent(req.path.replace(/^\/uploads\//, ''));
      const stored = await readOriginal(rel);
      if (!stored) return next();
      res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
      res.type(stored.contentType);
      res.send(stored.bytes);
    } catch (error) {
      next(error);
    }
  });

  // Public, signed-out reads can be reused by the browser for a short while.
  // Anything personal (a signed-in request) is never cached.
  app.use('/api/public', (req, res, next) => {
    // Live scores must never be served stale: the browser re-checks every time (ETag keeps it cheap).
    if (req.method === 'GET' && LIVE_PATH.test(req.path)) res.setHeader('Cache-Control', 'no-cache');
    else if (req.method === 'GET' && !req.headers.authorization) res.setHeader('Cache-Control', 'public, max-age=30, stale-while-revalidate=300');
    else res.setHeader('Cache-Control', 'private, no-store');
    next();
  });
  app.get(['/api/health', '/api/health/db'], (_req, res, next) => {
    res.setHeader('Cache-Control', 'no-store');
    next();
  });

  app.use('/api', apiRouter);

  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
}

/**
 * A public upload's full-size bytes: from memory when recently served, else
 * from disk or the database copy (kept in memory for the next request).
 */
async function readOriginal(rel: string): Promise<CachedFile | null> {
  const cached = fileCache.get(rel);
  if (cached) return cached;
  // The same file asked for twice at once is read once.
  const pending = reading.get(rel);
  if (pending) return pending;
  const read = (async () => {
    const stored = await photoReads(() => readStored(`public/${rel}`));
    if (!stored) return null;
    const file = { bytes: stored.bytes, contentType: stored.contentType || contentTypeOf(rel.split('.').pop() ?? '') };
    fileCache.set(rel, file);
    return file;
  })().finally(() => reading.delete(rel));
  reading.set(rel, read);
  return read;
}

const reading = new Map<string, Promise<CachedFile | null>>();

/**
 * Photo reads from the database, at most two at a time. A page full of club
 * logos straight after a restart would otherwise take every database
 * connection and make ordinary requests wait behind it.
 */
const photoReads = limitTo(2);
