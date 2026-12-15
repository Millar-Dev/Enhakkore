import path from 'node:path';
import dotenv from 'dotenv';

dotenv.config({ path: path.resolve(__dirname, '../.env') });

function required(name: string, fallback?: string): string {
  const value = process.env[name] ?? fallback;
  if (value === undefined) {
    throw new Error(`Missing required environment variable: ${name}`);
  }
  return value;
}

/**
 * NODE_ENV, trimmed and lower-cased, so ` Production `, `PRODUCTION` and
 * `production` all mean production — the same reading as the payment policy
 * (services/payments/policy.ts). Otherwise a padded or capitalised value would
 * refuse simulated payments but still relax rate limits and allow demo logins.
 * A set value is written back in its normal form so libraries that read
 * process.env.NODE_ENV themselves (Express) agree. An unset NODE_ENV is left
 * unset (the payment policy treats unset as "not development") and means
 * development here.
 */
const rawNodeEnv = process.env.NODE_ENV?.trim().toLowerCase();
if (rawNodeEnv) process.env.NODE_ENV = rawNodeEnv;
const nodeEnv = rawNodeEnv || 'development';
const isProduction = nodeEnv === 'production';

// A weak signing key is tolerable while developing locally but must never ship.
const jwtSecret = required('JWT_SECRET', isProduction ? undefined : 'dev-only-change-me');
if (isProduction && jwtSecret === 'dev-only-change-me') {
  throw new Error('JWT_SECRET is still the development placeholder. Set a real secret.');
}

/** Enhakkore's own web addresses are always allowed, besides whatever CORS_ORIGIN lists. */
const OWN_ORIGINS = ['https://theenhakkore.com', 'https://www.theenhakkore.com', 'https://enhakkore-one.vercel.app'];
const corsOrigins = [
  ...new Set(
    (process.env.CORS_ORIGIN ?? 'http://localhost:3000')
      .split(',')
      .map((origin) => origin.trim().replace(/\/+$/, ''))
      .filter(Boolean)
      .concat(isProduction ? OWN_ORIGINS : []),
  ),
];

const resendApiKey = process.env.RESEND_API_KEY?.trim() || null;

/**
 * Cloudinary credentials. Accepts either the single CLOUDINARY_URL that the
 * dashboard hands out (cloudinary://key:secret@cloud-name) or the three
 * variables separately, because hosting panels differ in what they accept.
 */
function cloudinaryConfig() {
  const single = process.env.CLOUDINARY_URL?.trim();
  if (single) {
    const match = single.match(/^cloudinary:\/\/([^:]+):([^@]+)@(.+)$/);
    if (!match) {
      throw new Error('CLOUDINARY_URL must look like cloudinary://<api_key>:<api_secret>@<cloud_name>');
    }
    return { apiKey: match[1]!, apiSecret: match[2]!, cloudName: match[3]!.replace(/\/.*$/, '') };
  }
  const cloudName = process.env.CLOUDINARY_CLOUD_NAME?.trim();
  const apiKey = process.env.CLOUDINARY_API_KEY?.trim();
  const apiSecret = process.env.CLOUDINARY_API_SECRET?.trim();
  if (cloudName && apiKey && apiSecret) return { cloudName, apiKey, apiSecret };
  return null;
}

const cloudinary = cloudinaryConfig();

/**
 * Local previews only: lets Explore and the Experiences showcase include the
 * demonstration rows (each marked isDemo) so a screenshot fixture is not empty.
 * On only when PREVIEW_INCLUDE_DEMOS is exactly '1', the app is not in
 * production, and the database is a local SQLite file — never on a server.
 */
export function previewDemosAllowed(o: { flag?: string; isProduction: boolean; databaseUrl: string }): boolean {
  return o.flag === '1' && !o.isProduction && /^file:/i.test(o.databaseUrl.trim());
}
const databaseUrl = required('DATABASE_URL', 'file:./dev.db');

export const env = {
  nodeEnv,
  isProduction,
  port: Number(process.env.PORT ?? 4000),
  databaseUrl,
  previewIncludeDemos: previewDemosAllowed({ flag: process.env.PREVIEW_INCLUDE_DEMOS?.trim(), isProduction, databaseUrl }),
  jwtSecret,
  jwtExpiresIn: process.env.JWT_EXPIRES_IN ?? '7d',
  corsOrigins,
  seedDemoData: (process.env.SEED_DEMO_DATA ?? 'true') !== 'false',
  paymentProvider: process.env.PAYMENT_PROVIDER ?? 'mock',

  /**
   * The website's public address, used to build links inside emails. Defaults
   * to the first CORS origin — which is already the website — so a deployment
   * works without setting it separately.
   */
  appUrl: (process.env.APP_URL ?? corsOrigins[0] ?? 'http://localhost:3000').replace(/\/+$/, ''),

  /**
   * This API's own public address. Only the local file adapter needs it, to
   * build links to files it is serving itself. Render supplies RENDER_EXTERNAL_URL.
   */
  apiUrl: (process.env.API_PUBLIC_URL ?? process.env.RENDER_EXTERNAL_URL ?? `http://localhost:${process.env.PORT ?? 4000}`).replace(
    /\/+$/,
    '',
  ),

  email: {
    /** `resend` once an API key is present; otherwise the log-only adapter. */
    provider: resendApiKey ? ('resend' as const) : ('console' as const),
    resendApiKey,
    /**
     * Until a domain is verified in Resend, only its shared test sender works,
     * and it delivers solely to the Resend account owner's own inbox.
     */
    from: process.env.EMAIL_FROM?.trim() || 'Enhakkore <onboarding@resend.dev>',
  },

  storage: {
    /** `cloudinary` once credentials are present; otherwise files stay on disk. */
    provider: cloudinary ? ('cloudinary' as const) : ('local' as const),
    cloudinary,
    /**
     * Where the local adapter keeps files. Fine for development; on hosting the
     * disk is wiped on every deploy, which is why production needs Cloudinary.
     */
    localDir: path.resolve(__dirname, '../uploads'),
  },
};

if (env.isProduction && env.storage.provider === 'local') {
  console.warn(
    '[storage] No Cloudinary credentials set. Uploads are kept in the database (sized WebP) and served by the API; connect Cloudinary for a CDN.',
  );
}

if (env.previewIncludeDemos) {
  console.warn('[preview] PREVIEW_INCLUDE_DEMOS=1: Explore and the Experiences showcase include demo rows (local SQLite preview only).');
}
