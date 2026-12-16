import type { Metadata } from 'next';
import Link from 'next/link';
import { IMPACT_CATEGORY_LABELS, type ImpactCategory } from '@enhakkore/shared';
import { PublicShell } from '@/components/layout/PublicShell';
import type { Project } from '@/components/public/impact';
import { WscLogo } from '@/components/site/BrandLogo';
import { SocialIcon } from '@/components/site/SocialIcon';
import { Badge } from '@/components/ds/Badge';
import { buttonClass } from '@/components/ds/Button';
import { EmptyState } from '@/components/ds/Feedback';
import { DsIcon } from '@/components/ds/icons';
import { SmartImage } from '@/components/ds/SmartImage';
import { PAGE, WHATSAPP_BUTTON } from '@/components/travel/style';
import { VolunteerSheet } from '@/components/travel/VolunteerSheet';
import { apiGet } from '@/lib/api';
import { getSite, waHref } from '@/lib/site';

export const metadata: Metadata = { title: 'Impact', description: 'Enhakkore Impact — community projects and outreach, including WSC — We Save Children.' };
export const revalidate = 60;

const categoryLabel = (project: Project) => IMPACT_CATEGORY_LABELS[project.category as ImpactCategory] ?? 'Community';

/** A project in a grid: its own photograph, where, and what it was. */
function ProjectTile({ project }: { project: Project }) {
  return (
    <Link href={`/impact/${project.slug}`} className="group block rounded-ds-md focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-ds-focus">
      <div className="relative aspect-[4/3] overflow-hidden rounded-ds-md bg-ds-surface-sunken">
        <SmartImage src={project.heroImage} alt="" category="impact" sizes="(max-width: 640px) 90vw, (max-width: 1024px) 45vw, 400px" className="transition-transform duration-[var(--ds-dur-slow)] ease-ds-standard group-hover:scale-[1.03]" />
        <span className="absolute left-2.5 top-2.5"><Badge tone="overlay">{project.status === 'COMPLETED' ? 'Completed' : categoryLabel(project)}</Badge></span>
      </div>
      <p className="mt-3 truncate text-[0.6875rem] font-bold uppercase tracking-[0.12em] text-ds-coral-ink">{project.location}</p>
      <h3 className="mt-0.5 text-[1.0625rem] font-semibold leading-snug text-ds-ink">{project.title}</h3>
      <p className="mt-1 line-clamp-2 text-[0.875rem] leading-relaxed text-ds-ink-muted">{project.summary}</p>
    </Link>
  );
}

export default async function ImpactPage() {
  const [{ settings }, projects] = await Promise.all([getSite(), apiGet<Project[]>('/public/impact', 60)]);
  const list = projects ?? [];
  const active = list.filter((project) => project.status !== 'COMPLETED');
  const completed = list.filter((project) => project.status === 'COMPLETED');
  const featured = completed[0] ?? list[0];
  const otherCompleted = completed.filter((project) => project !== featured);
  const stories = (featured?.gallery ?? []).slice(0, 8);
  const general = waHref(settings, 'general');

  return (
    <PublicShell>
      <div className="min-h-[70svh] bg-ds-surface text-ds-ink">
      {/* Hero: a real outreach photograph, WSC, and two clear actions. */}
      <section className="relative isolate overflow-hidden bg-ds-ground text-white">
        <SmartImage src={featured?.heroImage ?? '/impact/mkuranga/cover.webp'} alt="" category="impact" priority sizes="100vw" className="object-[center_35%]" />
        <span aria-hidden className="absolute inset-0 bg-gradient-to-t from-black/90 via-black/55 to-black/15 md:bg-gradient-to-r md:from-black/85 md:via-black/45 md:to-transparent" />
        <div className={`${PAGE} relative flex min-h-[min(31rem,74svh)] flex-col justify-end py-7 md:min-h-[32rem] md:justify-center md:py-16`}>
          <div className="flex items-center gap-3">
            <span className="rounded-ds-md bg-ds-surface-raised p-1.5 shadow-ds-2"><WscLogo src="/brand/refined/wsc-logo.png" height={40} /></span>
            <p className="text-[0.8125rem] font-semibold leading-snug text-white/90">WSC · We Save Children<br /><span className="font-normal text-white/75">an Enhakkore Impact initiative</span></p>
          </div>
          <h1 className="mt-5 max-w-xl font-display text-[2rem] leading-[1.06] text-balance md:text-[3rem]">Supporting children and communities to create brighter futures.</h1>
          <p className="mt-3 max-w-md text-[0.9375rem] text-white/80">Recorded as it happened — real photographs, no invented figures.</p>
          <div className="mt-6 flex flex-wrap gap-2.5">
            <Link href="/donate" className="inline-flex h-12 items-center justify-center gap-2 rounded-full bg-[#f26b50] px-6 text-[0.9375rem] font-semibold text-ds-on-accent hover:bg-[#f4826b]">Donate <DsIcon.arrowRight size={18} /></Link>
            <Link href="#volunteer" className="inline-flex h-12 items-center justify-center rounded-full border border-white/50 px-6 text-[0.9375rem] font-semibold text-white hover:bg-white/10">Get involved</Link>
          </div>
        </div>
      </section>

      {/* Ways in. */}
      <nav aria-label="Impact" className="border-b border-ds-line bg-ds-surface">
        <ul className={`${PAGE} no-scrollbar flex gap-2 overflow-x-auto py-3`}>
          {[
            { href: '#projects', label: 'Our projects', icon: <DsIcon.impact size={16} /> },
            { href: '#volunteer', label: 'Volunteer', icon: <DsIcon.people size={16} /> },
            { href: '/donate', label: 'Donate', icon: <DsIcon.arrowRight size={16} /> },
            { href: '#wsc', label: 'About WSC', icon: <DsIcon.chevronRight size={16} /> },
          ].map((item) => (
            <li key={item.label}>
              <Link href={item.href} className="inline-flex h-10 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full border border-ds-line bg-ds-surface-raised px-4 text-[0.8125rem] font-semibold text-ds-ink hover:border-ds-line-strong">
                <span className="text-ds-coral-ink" aria-hidden>{item.icon}</span>{item.label}
              </Link>
            </li>
          ))}
        </ul>
      </nav>

      <div className={`${PAGE} py-8 md:py-12`}>
        {/* Completed work first. */}
        <section id="projects" aria-labelledby="projects-h" className="scroll-mt-24">
          <p className="text-[0.6875rem] font-bold uppercase tracking-[0.14em] text-ds-coral-ink">Completed</p>
          <h2 id="projects-h" className="mt-1 font-display text-[1.75rem] leading-tight text-ds-ink md:text-[2.125rem]">What we have done</h2>
          {featured && featured.status === 'COMPLETED' ? (
            <Link href={`/impact/${featured.slug}`} className="group mt-5 grid overflow-hidden rounded-ds-lg bg-ds-surface-raised shadow-ds-2 focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-ds-focus md:grid-cols-[1.35fr_1fr]">
              <div className="relative aspect-[4/3] overflow-hidden bg-ds-surface-sunken md:aspect-auto md:min-h-[22rem]">
                <SmartImage src={featured.heroImage} alt="" category="impact" sizes="(max-width: 768px) 100vw, 60vw" className="transition-transform duration-[var(--ds-dur-slow)] ease-ds-standard group-hover:scale-[1.02]" />
              </div>
              <div className="flex flex-col justify-center p-5 md:p-8">
                <div className="flex flex-wrap gap-1.5">
                  <Badge tone="success">Completed</Badge>
                  {featured.partnerName && <Badge tone="coral">{featured.partnerName}</Badge>}
                </div>
                <h3 className="mt-3 font-display text-[1.625rem] leading-tight text-ds-ink md:text-[2rem]">{featured.title}</h3>
                <p className="mt-1 inline-flex items-center gap-1 text-[0.8125rem] text-ds-ink-muted"><DsIcon.location size={15} />{featured.location}</p>
                <p className="mt-3 text-[0.9375rem] leading-relaxed text-ds-ink-muted">{featured.summary}</p>
                <span className="mt-5 inline-flex items-center gap-1.5 text-[0.875rem] font-semibold text-ds-primary-strong">Read the story and see the photographs <DsIcon.arrowRight size={16} /></span>
              </div>
            </Link>
          ) : completed.length === 0 ? (
            <EmptyState className="mt-5 rounded-ds-lg bg-ds-surface-raised shadow-ds-1" icon={<DsIcon.impact size={22} />} title="Projects will appear here" body="Completed outreach is recorded here with its photographs once it has happened." />
          ) : null}
          {otherCompleted.length > 0 && (
            <ul className="mt-8 grid gap-x-5 gap-y-8 sm:grid-cols-2 lg:grid-cols-3">
              {otherCompleted.map((project) => <li key={project.slug}><ProjectTile project={project} /></li>)}
            </ul>
          )}
        </section>

        {/* Real photographs from the featured project. */}
        {featured && stories.length > 0 && (
          <section aria-labelledby="field-h" className="mt-12">
            <div className="flex items-end justify-between gap-3">
              <div>
                <h2 id="field-h" className="text-[1.1875rem] font-bold text-ds-ink">In pictures</h2>
                <p className="mt-0.5 text-[0.8125rem] text-ds-ink-muted">{featured.title} · published with consent, no child is named.</p>
              </div>
              <Link href={`/impact/${featured.slug}#photos`} aria-label={`View all photographs: ${featured.title}`} className="-mr-2 inline-flex min-h-11 shrink-0 items-center gap-0.5 rounded-full px-2 text-[0.8125rem] font-semibold text-ds-primary-strong hover:bg-ds-primary-soft">
                View all <DsIcon.chevronRight size={16} strokeWidth={2.2} />
              </Link>
            </div>
            <ul className="no-scrollbar -mx-[var(--ds-gutter)] mt-4 flex snap-x snap-mandatory gap-2.5 overflow-x-auto px-[var(--ds-gutter)] pb-1">
              {stories.map((src, index) => (
                <li key={src} className="relative aspect-[3/4] w-[46%] shrink-0 snap-start overflow-hidden rounded-ds-md bg-ds-surface-sunken sm:w-[30%] lg:w-[18%]">
                  <SmartImage src={src} alt={`${featured.title} — photograph ${index + 1}`} category="impact" sizes="(max-width: 640px) 46vw, (max-width: 1024px) 30vw, 240px" />
                </li>
              ))}
            </ul>
          </section>
        )}

        {active.length > 0 && (
          <section aria-labelledby="now-h" className="mt-12">
            <p className="text-[0.6875rem] font-bold uppercase tracking-[0.14em] text-ds-coral-ink">Now</p>
            <h2 id="now-h" className="mt-1 font-display text-[1.75rem] leading-tight text-ds-ink">Current projects</h2>
            <ul className="mt-5 grid gap-x-5 gap-y-8 sm:grid-cols-2 lg:grid-cols-3">
              {active.map((project) => <li key={project.slug}><ProjectTile project={project} /></li>)}
            </ul>
          </section>
        )}

        {/* WSC — We Save Children: an initiative within Enhakkore Impact. */}
        <section id="wsc" aria-labelledby="wsc-h" className="mt-12 grid scroll-mt-24 gap-6 rounded-ds-lg bg-ds-coral-soft p-6 md:mt-16 md:grid-cols-[auto_1fr] md:items-center md:gap-10 md:p-10">
          <span className="w-fit rounded-ds-md bg-ds-surface-raised p-3 shadow-ds-1"><WscLogo src={settings.brand.wscLogoUrl} height={80} /></span>
          <div>
            <p className="text-[0.6875rem] font-bold uppercase tracking-[0.14em] text-ds-coral-ink">Part of Enhakkore Impact</p>
            <h2 id="wsc-h" className="mt-1 font-display text-[1.75rem] leading-tight text-ds-ink">We Save Children (WSC)</h2>
            <p className="mt-3 max-w-2xl text-[0.9375rem] leading-relaxed text-ds-ink">{settings.impact.wscIntro}</p>
            <a href="https://www.instagram.com/_wsc2022" target="_blank" rel="noreferrer noopener" className="mt-4 inline-flex min-h-10 items-center gap-2 text-[0.875rem] font-semibold text-ds-coral-ink hover:underline">
              <SocialIcon platform="instagram" size={16} /> WSC on Instagram (@_wsc2022)
            </a>
          </div>
        </section>

        {/* Ways to help. */}
        <section aria-labelledby="help-h" className="mt-12 md:mt-16">
          <h2 id="help-h" className="font-display text-[1.75rem] leading-tight text-ds-ink">Ways to help</h2>
          <ul className="mt-5 grid gap-4 md:grid-cols-3">
            {[
              { title: 'Donate', body: 'Give to a project, or to our outreach in general. Donations are recorded separately from travel income.', action: <Link href="/donate" className={buttonClass({ variant: 'secondary' })}>Donate</Link>, tone: 'bg-ds-coral-soft text-ds-coral-ink', icon: <DsIcon.impact size={20} /> },
              { title: 'Volunteer', body: 'Join an outreach day, help prepare, or bring a skill. Message us and we will tell you what is coming up.', action: <a href={general} target="_blank" rel="noreferrer noopener" className={buttonClass({ variant: 'secondary' })}>Message us</a>, tone: 'bg-ds-sky-soft text-ds-sky-ink', icon: <DsIcon.people size={20} /> },
              { title: 'Partner', body: 'Businesses and organisations can support specific projects. Talk to us about what would help most.', action: <a href={general} target="_blank" rel="noreferrer noopener" className={buttonClass({ variant: 'secondary' })}>Talk to us</a>, tone: 'bg-ds-lavender-soft text-ds-lavender-ink', icon: <DsIcon.chats size={20} /> },
            ].map((item) => (
              <li key={item.title} className="flex flex-col rounded-ds-lg bg-ds-surface-raised p-5 shadow-ds-1 md:p-6">
                <span className={`inline-flex h-10 w-10 items-center justify-center rounded-full ${item.tone}`} aria-hidden>{item.icon}</span>
                <p className="mt-3 text-[1.0625rem] font-bold text-ds-ink">{item.title}</p>
                <p className="mt-1.5 flex-1 text-[0.875rem] leading-relaxed text-ds-ink-muted">{item.body}</p>
                <div className="mt-4">{item.action}</div>
              </li>
            ))}
          </ul>
          <p className="mt-6 text-center text-[0.8125rem] text-ds-ink-muted">Not every Enhakkore trip supports a charity project. Where one does, its page says so.</p>
        </section>

        <section id="volunteer" aria-labelledby="vol-h" className="mt-12 scroll-mt-24 overflow-hidden rounded-ds-lg bg-ds-ground text-white md:mt-16">
          <div className="grid md:grid-cols-[1fr_1.1fr]">
            {stories[1] || featured ? (
              <div className="relative min-h-[12rem]">
                <SmartImage src={stories[1] ?? featured?.heroImage} alt="" category="impact" sizes="(max-width: 768px) 100vw, 45vw" />
              </div>
            ) : null}
            <div className="p-6 md:p-10">
              <p className="text-[0.6875rem] font-bold uppercase tracking-[0.14em] text-[#f4d35e]">Get involved</p>
              <h2 id="vol-h" className="mt-1 font-display text-[1.75rem] leading-tight">Volunteer with us</h2>
              <p className="mt-2 text-[0.9375rem] leading-relaxed text-white/80">Tell us what you would like to help with — teaching, first aid, photography, preparing an outreach day — and when you are free.</p>
              <div className="mt-6 flex flex-wrap gap-2.5">
                <VolunteerSheet whatsappHref={general} variant="secondary" />
                <a href={general} target="_blank" rel="noreferrer noopener" className={buttonClass({ size: 'lg', className: WHATSAPP_BUTTON })}><SocialIcon platform="whatsapp" size={18} /> WhatsApp</a>
              </div>
            </div>
          </div>
        </section>
      </div>
      </div>
    </PublicShell>
  );
}
