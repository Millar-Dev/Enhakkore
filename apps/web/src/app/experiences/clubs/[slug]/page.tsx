import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { PublicShell } from '@/components/layout/PublicShell';
import { CommunityTile, XpEmpty, type CommunityTileData } from '@/components/xp/XpUI';
import { apiGet } from '@/lib/api';

interface Data { club: { slug: string; name: string; logoUrl: string | null; description: string | null; website: string | null; founded: number | null; stadium: string | null; verified: boolean; sport: string | null; country: string | null; leagues: { slug: string; name: string; shortName: string | null }[] }; supporters: CommunityTileData[] }
const load = (slug: string) => apiGet<Data>(`/public/xp/clubs/${slug}`, 60);

export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }): Promise<Metadata> {
  const d = await load((await params).slug);
  return { title: d?.club.name ?? 'Club' };
}

/** A verified club's profile, and its supporter community (kept separate from the club itself). */
export default async function ClubPage({ params }: { params: Promise<{ slug: string }> }) {
  const d = await load((await params).slug);
  if (!d) notFound();
  const c = d.club;
  return (
    <PublicShell footer={false} bottomBar="always">
      <div className="min-h-[70svh] bg-white text-[#222]">
        <div className="mx-auto max-w-3xl px-4 pb-10 pt-4 sm:px-6">
          <nav aria-label="Breadcrumb" className="mb-2 text-sm"><Link href="/experiences/sports/clubs" className="inline-flex min-h-10 items-center font-semibold text-[#717171]">← Teams & Clubs</Link></nav>
          <div className="flex items-center gap-4 rounded-3xl bg-gradient-to-br from-[#0f3d2a] to-[#0b6b3a] p-5 text-white">
            <span className="flex h-20 w-20 shrink-0 items-center justify-center overflow-hidden rounded-2xl bg-white">
              {c.logoUrl ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={c.logoUrl} alt={`${c.name} logo`} className="h-full w-full object-contain" />
              ) : <span aria-hidden className="text-3xl">🛡️</span>}
            </span>
            <div className="min-w-0">
              <h1 className="flex items-center gap-2 text-2xl font-extrabold leading-tight">{c.name}{c.verified && <span aria-label="Verified by Enhakkore" className="inline-flex h-5 w-5 items-center justify-center rounded-full bg-[#2563eb] text-xs">✓</span>}</h1>
              <p className="text-sm text-white/85">{[c.sport, c.country, c.founded ? `Founded ${c.founded}` : null].filter(Boolean).join(' · ')}</p>
              {c.leagues.length > 0 && <p className="mt-1 text-sm font-semibold">{c.leagues.map((l) => l.name).join(' · ')}</p>}
            </div>
          </div>
          {c.description && <p className="mt-5 whitespace-pre-line leading-relaxed text-[#333]">{c.description}</p>}
          <dl className="mt-4 grid gap-2 text-sm">
            {c.stadium && <div><dt className="inline font-semibold">Home ground: </dt><dd className="inline">{c.stadium}</dd></div>}
            {c.website && <div><dt className="inline font-semibold">Official website: </dt><dd className="inline"><a className="text-[#2563eb] underline" href={c.website} target="_blank" rel="noreferrer noopener">{c.website.replace(/^https?:\/\//, '')}</a></dd></div>}
          </dl>
          <section className="mt-8">
            <h2 className="mb-1 text-xl font-extrabold">Supporter community</h2>
            <p className="mb-3 text-sm text-[#717171]">Run by fans on Enhakkore. It is not the club’s official page and does not speak for the club.</p>
            {d.supporters.length ? <ul className="grid gap-3">{d.supporters.map((s) => <li key={s.id}><CommunityTile c={s} /></li>)}</ul> : <XpEmpty title="No supporter community yet" body="Enhakkore opens supporter communities for verified clubs." />}
          </section>
        </div>
      </div>
    </PublicShell>
  );
}
