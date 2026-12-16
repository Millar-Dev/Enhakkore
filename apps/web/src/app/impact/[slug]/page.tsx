import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { formatMoney, progressPercent } from '@enhakkore/shared';
import { PublicShell } from '@/components/layout/PublicShell';
import { VideoBlock } from '@/components/public/Cards';
import type { Project } from '@/components/public/impact';
import { WscLogo } from '@/components/site/BrandLogo';
import { Badge } from '@/components/ds/Badge';
import { buttonClass } from '@/components/ds/Button';
import { DsIcon } from '@/components/ds/icons';
import { SmartImage } from '@/components/ds/SmartImage';
import { DetailSection, FactList, Paragraphs, PhotoGallery } from '@/components/travel/Detail';
import { PAGE } from '@/components/travel/style';
import { apiGet } from '@/lib/api';
import { getSite } from '@/lib/site';

export const revalidate = 60;
const load = (slug: string) => apiGet<Project>(`/public/impact/${slug}`, 60);

export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }): Promise<Metadata> {
  const project = await load((await params).slug);
  return project ? { title: project.title, description: project.summary } : { title: 'Impact' };
}

const DONATE = 'inline-flex h-12 items-center justify-center gap-2 rounded-full bg-[#f26b50] px-6 text-[0.9375rem] font-semibold text-ds-on-accent hover:bg-[#f4826b] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ds-focus';

export default async function ProjectPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const [project, { settings }] = await Promise.all([load(slug), getSite()]);
  if (!project) notFound();
  const withWsc = /wsc|we save children/i.test(project.partnerName ?? '');
  const updates = project.updates ?? [];
  return (
    <PublicShell>
      <div className="min-h-[70svh] bg-ds-surface text-ds-ink">
      <section className="relative isolate">
        <div className="relative h-[52svh] min-h-[20rem] overflow-hidden bg-ds-ground md:h-[64vh] md:max-h-[40rem]">
          <SmartImage src={project.heroImage} alt={project.title} category="impact" priority sizes="100vw" />
          <span aria-hidden className="absolute inset-0 bg-gradient-to-t from-black/85 via-black/30 to-black/20" />
          <div className={`${PAGE} absolute inset-x-0 top-0 pt-3`}>
            <Link href="/impact" aria-label="Back to Impact" className="inline-flex h-11 w-11 items-center justify-center rounded-full bg-black/45 text-white backdrop-blur-md hover:bg-black/60 focus-visible:outline-2 focus-visible:outline-white">
              <DsIcon.back size={22} />
            </Link>
          </div>
          <div className={`${PAGE} absolute inset-x-0 bottom-0 pb-7 text-white md:pb-10`}>
            <div className="flex flex-wrap gap-1.5">
              <Badge tone="overlay">{project.status === 'COMPLETED' ? 'Completed project' : 'Impact project'}</Badge>
              {project.partnerName && <Badge tone="overlay">{project.partnerName}</Badge>}
            </div>
            <h1 className="mt-3 max-w-3xl font-display text-[2.125rem] leading-[1.04] text-balance md:text-[3.25rem]">{project.title}</h1>
            <p className="mt-2 inline-flex items-center gap-1.5 text-[0.9375rem] text-white/85"><DsIcon.location size={17} />{project.location}</p>
          </div>
        </div>
      </section>

      <div className={`${PAGE} py-8 md:py-12`}>
        <div className="grid gap-10 lg:grid-cols-[minmax(0,1fr)_21rem] lg:gap-14">
          <div className="min-w-0 space-y-12">
            <section className="space-y-6">
              <p className="font-display text-[1.375rem] leading-snug text-ds-ink md:text-[1.625rem]">{project.summary}</p>
              <div className="flex flex-wrap gap-2.5 lg:hidden">
                <Link href={`/donate?project=${project.slug}`} className={DONATE}>Donate <DsIcon.arrowRight size={18} /></Link>
                <Link href="/impact#volunteer" className={buttonClass({ variant: 'secondary', size: 'lg' })}>Volunteer</Link>
              </div>
              <Paragraphs text={project.description} className="text-ds-ink-muted" />
              <FactList items={[
                { label: 'For', value: project.beneficiaryGroup, icon: <DsIcon.people size={18} /> },
                { label: 'Where', value: project.location, icon: <DsIcon.location size={18} /> },
                { label: 'Planned reach', value: project.beneficiaries ? `${project.beneficiaries} people (stated plan)` : null, icon: <DsIcon.people size={18} /> },
                { label: 'Completed', value: project.completedAt ? new Date(project.completedAt).toLocaleDateString('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' }) : null, icon: <DsIcon.calendar size={18} /> },
              ]} />
            </section>

            {project.videoUrl && <VideoBlock url={project.videoUrl} />}

            {project.gallery.length > 0 && (
              <DetailSection id="photos" eyebrow="Photographs" title="In pictures">
                <PhotoGallery images={project.gallery.map((src) => ({ src, alt: project.title }))} category="impact" />
                <p className="mt-3 text-[0.75rem] text-ds-ink-muted">Photographs are published with consent. No child is named.</p>
              </DetailSection>
            )}

            {updates.length > 0 && (
              <DetailSection eyebrow="Since then" title="Updates">
                <ol className="relative space-y-6 border-l border-ds-line pl-5">
                  {updates.map((update) => (
                    <li key={update.id} className="relative">
                      <span aria-hidden className="absolute -left-[1.6rem] top-1 h-3 w-3 rounded-full border-2 border-ds-surface bg-ds-coral" />
                      <p className="text-[0.75rem] font-semibold text-ds-ink-muted">{new Date(update.publishedAt).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' })}</p>
                      <h3 className="mt-0.5 text-[1.0625rem] font-bold text-ds-ink">{update.title}</h3>
                      <Paragraphs text={update.body} className="mt-2 text-[0.9375rem] text-ds-ink-muted" />
                    </li>
                  ))}
                </ol>
              </DetailSection>
            )}
          </div>

          <aside className="space-y-4 lg:sticky lg:top-24 lg:self-start">
            {/* Funding appears only when the project publishes it (verified donations only). */}
            {project.funding && (
              <div className="rounded-ds-lg bg-ds-surface-raised p-5 shadow-ds-1">
                <p className="text-[0.8125rem] text-ds-ink-muted">Verified donations</p>
                <p className="text-[1.875rem] font-bold leading-tight text-ds-ink">{formatMoney({ amount: project.funding.raised, currency: project.funding.currency })}</p>
                {project.funding.goal ? (
                  <>
                    <div className="mt-3 h-2 overflow-hidden rounded-full bg-ds-surface-sunken"><div className="h-full rounded-full bg-ds-success" style={{ width: `${progressPercent(project.funding.raised, project.funding.goal)}%` }} /></div>
                    <p className="mt-2 text-[0.875rem] text-ds-ink-muted">of {formatMoney({ amount: project.funding.goal, currency: project.funding.currency })} goal</p>
                  </>
                ) : null}
                <p className="mt-2 text-[0.75rem] text-ds-ink-muted">Only donations checked by the team are counted.</p>
              </div>
            )}
            {project.partnerName && (
              <div className="rounded-ds-lg bg-ds-surface-raised p-5 shadow-ds-1">
                {withWsc && <span className="inline-block rounded-ds-sm bg-ds-surface-raised p-1.5"><WscLogo src={settings.brand.wscLogoUrl} height={48} /></span>}
                <p className="mt-3 text-[0.9375rem] font-bold text-ds-ink">With {project.partnerName}</p>
                {project.partnerNote && <p className="mt-1 text-[0.875rem] leading-relaxed text-ds-ink-muted">{project.partnerNote}</p>}
              </div>
            )}
            <div className="hidden rounded-ds-lg bg-ds-coral-soft p-5 lg:block">
              <p className="text-[1rem] font-bold text-ds-ink">Support work like this</p>
              <p className="mt-1 text-[0.8125rem] leading-relaxed text-ds-ink-muted">The team checks each donation before it is counted anywhere.</p>
              <Link href={`/donate?project=${project.slug}`} className={`${DONATE} mt-4 w-full`}>Donate</Link>
              <Link href="/impact#volunteer" className="mt-2 inline-flex min-h-11 w-full items-center justify-center text-[0.875rem] font-semibold text-ds-coral-ink hover:underline">Or volunteer with us</Link>
            </div>
          </aside>
        </div>
      </div>
      </div>
    </PublicShell>
  );
}
