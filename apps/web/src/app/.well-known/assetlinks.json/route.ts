import { androidAssetLinks } from '@/lib/appAssociation';

export const dynamic = 'force-dynamic';

/** Android App Links. 404 until ANDROID_SHA256_CERT_FINGERPRINTS is set. */
export function GET() {
  const body = androidAssetLinks();
  if (!body) return new Response('Not configured', { status: 404 });
  return Response.json(body, { headers: { 'cache-control': 'public, max-age=3600' } });
}
