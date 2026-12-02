import fs from 'node:fs';
import compression from 'compression';
import cors from 'cors';
import { contentTypeOf } from './services/storage/db';
import { readStored } from './services/storage/local';
import express from 'express';
import helmet from 'helmet';
import rateLimit from 'express-rate-limit';
import morgan from 'morgan';
import { env } from './env';
import { errorHandler, notFoundHandler } from './middleware/error';
import { optionalAuth } from './middleware/auth';
import { apiRouter } from './routes';

const LIVE_PATH = /^\/sports\/(live|match\/|local\/|s\/[a-z-]+\/(live|games)|schedule|fixtures)/;

export function createApp() {
  const app = express();

  // Behind a proxy in production; needed for correct client IPs in rate limiting.
  app.set('trust proxy', 1);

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

  app.use(
    rateLimit({
      windowMs: 60 * 1000,
      limit: 300,
      standardHeaders: true,
      legacyHeaders: false,
      message: { error: { code: 'rate_limited', message: 'Slow down a moment and try again.' } },
      // Public read-only pages are fetched by the website's own servers (a few shared addresses
      // for every visitor), so they are not counted here; sign-in, uploads and writes keep their limits.
      skip: (req) => req.method === 'GET' && req.path.startsWith('/api/public/'),
    }),
  );

  // Resolves the viewer once, for every route. Routes that require a session
  // add requireAuth on top; the rest can simply read req.auth when present.
  app.use(optionalAuth);

  // Files held on local disk while no Cloudinary account is configured. Only
  // the public half is served this way; verification documents live in a
  // separate directory that is never mounted, and are released one request at a
  // time by a route that checks who is asking.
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
      const stored = await readStored(`public/${rel}`);
      if (!stored) return next();
      res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
      res.type(stored.contentType || contentTypeOf(rel.split('.').pop() ?? ''));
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
  app.get('/api/health', (_req, res, next) => {
    res.setHeader('Cache-Control', 'no-store');
    next();
  });

  app.use('/api', apiRouter);

  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
}
