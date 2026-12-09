import { appleAssociation } from '@/lib/appAssociation';

export const dynamic = 'force-dynamic';

/** iOS universal links. 404 until APPLE_TEAM_ID is set. */
export function GET() {
  const body = appleAssociation();
  if (!body) return new Response('Not configured', { status: 404 });
  return Response.json(body, { headers: { 'cache-control': 'public, max-age=3600' } });
}
