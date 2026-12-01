import type { Metadata } from 'next';
import Link from 'next/link';
import { PublicShell } from '@/components/layout/PublicShell';
import { PRIMARY, XpEmpty, XpIntro, XpSearch } from '@/components/xp/XpUI';
import { apiGet } from '@/lib/api';
import { pick } from '@/lib/public';

export const metadata: Metadata = { title: 'Teams & Clubs', description: 'Verified sporting clubs and their supporter communities.' };
export const revalidate = 60;
const qs = (o: Record<string, string | undefined>) => new URLSearchParams(Object.entries(o).filter(([, v]) => !!v) as [string, string][]).toString();

interface Club { slug: string; name: string; logoUrl: string | null; country: string | null; leagues: { slug: string; name: string; shortName: string | null }[]; supporterCommunities: number; href: string }
interface League { slug: string; name: string; shortName: string | null; level: string; country: string | null; clubs: number }

/** Recognised, verified sporting organisations only. Members cannot create club listings. */
export default async function Page({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const params = pick(await searchParams, ['q', 'country', 'league']);
  const [clubs, leagues] = await Promise.all([
    apiGet<{ items: Club[] }>(`/public/xp/clubs?${qs(params)}`, 60),
    apiGet<{ items: League[] }>('/public/xp/leagues', 300),
  ]);
  const list = clubs?.items ?? [];
  const all = leagues?.items ?? [];
  return (
    <PublicShell footer={false} bottomBar="always">
      <div className="min-h-[70svh] bg-white text-[#222]">
        <div className="mx-auto max-w-6xl px-4 pb-10 pt-4 sm:px-6">
          <nav aria-label="Breadcrumb" className="mb-2 text-sm"><Link href="/experiences/sports" className="inline-flex min-h-10 items-center font-semibold text-[#717171]">← Sports & Fitness</Link></nav>
          <XpIntro section="SPORTS" kicker="Sports & Fitness" title="Teams & Clubs" blurb="Recognised clubs, verified by Enhakkore, and the supporter communities around them.">
            <XpSearch action="/experiences/sports/clubs" placeholder="Search clubs…" q={params.q} country={params.country} hidden={{ league: params.league }}
              filters={<label className="grid gap-1 text-sm font-semibold">League or competition<select name="league" defaultValue={params.league ?? ''} className="h-11 rounded-xl border border-[#ddd] px-3"><option value="">All leagues</option>{all.map((l) => <option key={l.slug} value={l.slug}>{l.shortName ? `${l.shortName} — ${l.name}` : l.name}</option>)}</select></label>} />
          </XpIntro>
          <nav aria-label="Leagues" className="no-scrollbar -mx-4 mt-5 flex gap-2 overflow-x-auto px-4 py-1">
            <Link href={`/experiences/sports/clubs?${qs({ country: params.country })}`} aria-current={!params.league ? 'page' : undefined} className={`inline-flex min-h-10 shrink-0 items-center rounded-full border px-4 text-sm font-semibold ${!params.league ? 'border-[#222] bg-[#222] text-white' : 'border-[#ddd]'}`}>All</Link>
            {all.map((l) => (
              <Link key={l.slug} href={`/experiences/sports/clubs?${qs({ league: l.slug, country: params.country })}`} aria-current={params.league === l.slug ? 'page' : undefined} className={`inline-flex min-h-10 shrink-0 items-center whitespace-nowrap rounded-full border px-4 text-sm font-semibold ${params.league === l.slug ? 'border-[#222] bg-[#222] text-white' : 'border-[#ddd]'}`}>{l.shortName ?? l.name}</Link>
            ))}
          </nav>
          <section className="mt-6">
            {list.length ? (
              <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                {list.map((c) => (
                  <li key={c.slug}>
                    <Link href={c.href} className="flex items-center gap-3 rounded-2xl bg-white p-3 shadow-[0_6px_20px_-14px_rgba(0,0,0,0.4)] ring-1 ring-black/5">
                      <span className="flex h-14 w-14 shrink-0 items-center justify-center overflow-hidden rounded-xl bg-[#f2f2f2]">
                        {c.logoUrl ? (
                          // eslint-disable-next-line @next/next/no-img-element
                          <img src={c.logoUrl} alt="" className="h-full w-full object-contain" />
                        ) : <span aria-hidden className="text-2xl">🛡️</span>}
                      </span>
                      <span className="min-w-0">
                        <span className="flex items-center gap-1 font-bold"><span className="truncate">{c.name}</span><span aria-label="Verified" className="inline-flex h-4 w-4 items-center justify-center rounded-full bg-[#2563eb] text-[0.6rem] text-white">✓</span></span>
                        <span className="block truncate text-sm text-[#717171]">{[c.country, c.leagues.map((l) => l.shortName ?? l.name).join(', ')].filter(Boolean).join(' · ')}</span>
                        {c.supporterCommunities > 0 && <span className="block text-xs font-semibold text-[#484848]">👥 Supporter community</span>}
                      </span>
                    </Link>
                  </li>
                ))}
              </ul>
            ) : (
              <XpEmpty title="No verified clubs listed here yet" body="Enhakkore adds clubs only after verifying them. Fans can still meet in the sports communities.">
                <Link href="/experiences/sports/communities" className={PRIMARY}>Browse Sports Communities</Link>
              </XpEmpty>
            )}
          </section>
        </div>
      </div>
    </PublicShell>
  );
}
