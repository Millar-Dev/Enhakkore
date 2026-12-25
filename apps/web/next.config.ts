import path from 'node:path';
import type { NextConfig } from 'next';

/**
 * The API address, from either variable name.
 *
 * `NEXT_PUBLIC_API_URL` is the Next.js convention, but Vercel refuses a
 * `NEXT_PUBLIC_` variable created with the Secret type. `API_URL` works with
 * either type. Whichever is set gets compiled into the build — the address is
 * public anyway, since every browser has to call it.
 *
 * API_URL wins when both exist. It is the name the deploy guide tells people to
 * set, so a stale NEXT_PUBLIC_API_URL left over from an earlier attempt must not
 * silently override it — which is exactly what happened on the first deploy.
 */
const apiUrl = process.env.API_URL || process.env.NEXT_PUBLIC_API_URL;

const nextConfig: NextConfig = {
  reactStrictMode: true,
  ...(apiUrl ? { env: { NEXT_PUBLIC_API_URL: apiUrl } } : {}),
  // Pin the trace root to this repo — otherwise Next walks up D:\ and picks up
  // an unrelated lockfile as the workspace root.
  outputFileTracingRoot: path.join(__dirname, '../..'),
  // The shared domain package is TypeScript source in the workspace.
  transpilePackages: ['@enhakkore/shared'],
  images: {
    remotePatterns: [
      // Demonstration photography. Replace with your own before launch — see
      // apps/api/prisma/images.ts.
      { protocol: 'https', hostname: 'images.unsplash.com' },
      // Photos uploaded by operators and travellers.
      { protocol: 'https', hostname: 'res.cloudinary.com' },
      // The same uploads while developing, when they are served by the API
      // itself because no image service is configured.
      { protocol: 'http', hostname: 'localhost', port: '4000' },
      { protocol: 'http', hostname: '127.0.0.1', port: '4000' },
    ],
    formats: ['image/avif', 'image/webp'],
  },
  eslint: {
    ignoreDuringBuilds: true,
  },
  // Media files are named by content (a new video gets a new filename), so the
  // browser can keep them for a year: returning visitors never re-download the
  // hero video.
  // Enhakkore's own trips moved from hand-built pages to the database-driven
  // /travel pages, so old links (shared on WhatsApp and Instagram) still work.
  async redirects() {
    return [
      // Bare domain → www, done by the site rather than by a Vercel domain redirect, so the
      // redirect carries the same security headers (HSTS with includeSubDomains) as every page.
      // /.well-known/ is answered on the bare domain itself: Android and iOS fetch the app-link
      // files from each host the app lists and do not follow redirects.
      { source: '/:path((?!\\.well-known/).*)', has: [{ type: 'host', value: 'theenhakkore.com' }], destination: 'https://www.theenhakkore.com/:path', permanent: true },
      { source: '/packages/:slug', destination: '/travel/:slug', permanent: true },
      // Common guesses for the sign-up and sign-in pages.
      // Stories are listed on the Community page; there is no /stories index.
      { source: '/stories', destination: '/community#stories', permanent: false },
      { source: '/signup', destination: '/join', permanent: true },
      { source: '/register', destination: '/join', permanent: true },
      { source: '/login', destination: '/signin', permanent: true },
      { source: '/impact/dashboard', destination: '/impact', permanent: true },
      // Discover became Explore in the rebuild.
      { source: '/discover', destination: '/', permanent: false },
      { source: '/discover/:slug', destination: '/experiences/places/:slug', permanent: false },
      // R40: the app opens on Explore (activities, communities, events); places moved to Experiences.
      { source: '/explore', has: [{ type: 'query', key: 'section' }], destination: '/experiences', permanent: false },
      { source: '/explore', has: [{ type: 'query', key: 'category' }], destination: '/experiences', permanent: false },
      { source: '/explore', destination: '/', permanent: false },
      { source: '/explore/:slug', destination: '/experiences/places/:slug', permanent: false },
      { source: '/home', destination: '/', permanent: false },
      { source: '/experiences/discover', destination: '/', permanent: false },
      { source: '/experiences/sports', destination: '/?tab=activities&cat=sports', permanent: false },
      { source: '/experiences/sports/activities', destination: '/?tab=activities&cat=sports', permanent: false },
      { source: '/experiences/sports/communities', destination: '/?tab=communities&cat=sports', permanent: false },
      { source: '/experiences/entertainment', destination: '/?tab=communities&cat=entertainment', permanent: false },
      { source: '/experiences/arts', destination: '/?tab=communities&cat=arts', permanent: false },
      { source: '/experiences/learning', destination: '/?tab=activities&cat=learning', permanent: false },
      { source: '/experiences/events', destination: '/?tab=events', permanent: false },
      { source: '/experiences/nightlife', destination: '/?tab=activities&cat=nightlife', permanent: false },
      { source: '/experiences/communities', destination: '/?tab=communities', permanent: false },
      { source: '/connect', destination: '/?tab=communities', permanent: false },
      { source: '/connect/members/:id', destination: '/members/:id', permanent: true },
      { source: '/connect/requests', destination: '/?tab=communities', permanent: false },
      // The third-party operator marketplace is a later phase. Its old
      // addresses lead to the launch equivalents.
      { source: '/trips', destination: '/travel', permanent: false },
      { source: '/trips/:slug', destination: '/travel', permanent: false },
      { source: '/book/:id', destination: '/travel', permanent: false },
      { source: '/safari', destination: '/travel', permanent: false },
      { source: '/how-it-works', destination: '/travel', permanent: false },
      { source: '/trust', destination: '/legal/safety', permanent: false },
      { source: '/operators', destination: '/contact', permanent: false },
      { source: '/operators/:slug', destination: '/contact', permanent: false },
      { source: '/organizer', destination: '/account', permanent: false },
      { source: '/organizer/:path*', destination: '/account', permanent: false },
      { source: '/account/bookings/:ref', destination: '/account/applications/:ref', permanent: false },
    ];
  },
  async headers() {
    // Baseline security headers for every response. These are the
    // non-breaking ones — they do not restrict what the page may load, only
    // how browsers frame, sniff and refer to it. A Content-Security-Policy is
    // deliberately NOT set here: this app loads MapLibre, a Google Maps embed
    // iframe and Tailwind inline styles, so a policy has to be authored and
    // tested against those before it can be enforced (start in report-only).
    const securityHeaders = [
      // Force HTTPS for two years, subdomains included. No `preload` for now: the domain is not
      // meant to be on browser preload lists yet (leaving them is slow).
      { key: 'Strict-Transport-Security', value: 'max-age=63072000; includeSubDomains' },
      // Never let the browser second-guess a declared content type.
      { key: 'X-Content-Type-Options', value: 'nosniff' },
      // This site is never meant to be framed by another origin.
      { key: 'X-Frame-Options', value: 'SAMEORIGIN' },
      { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
      // Turn off device APIs the web client does not use (the native app uses them, not the site).
      { key: 'Permissions-Policy', value: 'camera=(self), microphone=(self), payment=(), usb=(), magnetometer=(), gyroscope=()' },
      // Modern equivalent of X-Frame-Options; blocks framing by any other origin.
      { key: 'Content-Security-Policy', value: "frame-ancestors 'self'" },
    ];
    return [
      {
        source: '/:path*',
        headers: securityHeaders,
      },
      {
        source: '/media/:path*',
        headers: [{ key: 'Cache-Control', value: 'public, max-age=31536000, immutable' }],
      },
      {
        // Self-hosted fonts. File names carry the font version, so they never change in place.
        source: '/fonts/:path*',
        headers: [{ key: 'Cache-Control', value: 'public, max-age=31536000, immutable' }],
      },
    ];
  },
};

export default nextConfig;
