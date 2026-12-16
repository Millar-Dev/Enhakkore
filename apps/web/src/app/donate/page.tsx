import type { Metadata } from 'next';
import Link from 'next/link';
import { PublicShell } from '@/components/layout/PublicShell';
import { CopyButton } from '@/components/public/Actions';
import type { Project } from '@/components/public/impact';
import { WscLogo } from '@/components/site/BrandLogo';
import { SocialIcon } from '@/components/site/SocialIcon';
import { buttonClass } from '@/components/ds/Button';
import { DsIcon } from '@/components/ds/icons';
import { SmartImage } from '@/components/ds/SmartImage';
import { PAGE, WHATSAPP_BUTTON } from '@/components/travel/style';
import { apiGet } from '@/lib/api';
import { getSite, waHref, waNumbers } from '@/lib/site';

export const metadata: Metadata = { title: 'Donate', description: 'Support Enhakkore Impact and its WSC — We Save Children initiative.' };
export const revalidate = 60;

function Step({ n, title, children }: { n: number; title: string; children: React.ReactNode }) {
  return (
    <section aria-labelledby={`step-${n}`} className="rounded-ds-lg bg-ds-surface-raised p-5 shadow-ds-1 md:p-7">
      <h2 id={`step-${n}`} className="flex items-center gap-3 text-[1.0625rem] font-bold text-ds-ink">
        <span aria-hidden className="inline-flex h-8 w-8 items-center justify-center rounded-full bg-ds-coral text-[0.8125rem] font-bold text-ds-on-accent">{n}</span>
        <span><span className="sr-only">Step {n}: </span>{title}</span>
      </h2>
      <div className="mt-5">{children}</div>
    </section>
  );
}

/**
 * Donations by bank transfer. The account details are exactly those supplied
 * (and editable in Payment settings); nothing about the bank is added, and the
 * page never claims a transfer has been received — the team verifies each one.
 */
export default async function DonatePage({ searchParams }: { searchParams: Promise<{ project?: string }> }) {
  const { project: projectSlug } = await searchParams;
  const [{ settings, paymentMethods }, projects] = await Promise.all([getSite(), apiGet<Project[]>('/public/impact', 60)]);
  const accounts = paymentMethods.filter((method) => method.scopes.includes('DONATIONS'));
  const project = projects?.find((item) => item.slug === projectSlug);
  const numbers = waNumbers(settings);

  return (
    <PublicShell>
      <div className="min-h-[70svh] bg-ds-surface text-ds-ink">
      <header className="border-b border-ds-line bg-ds-surface">
        <div className={`${PAGE} grid gap-5 py-6 md:grid-cols-[1fr_auto] md:items-center md:py-10`}>
          <div className="min-w-0">
            <Link href="/impact" className="inline-flex min-h-10 items-center gap-1 text-[0.8125rem] font-semibold text-ds-ink-muted hover:text-ds-ink"><DsIcon.back size={16} /> Impact</Link>
            <p className="mt-1 text-[0.6875rem] font-bold uppercase tracking-[0.14em] text-ds-coral-ink">Enhakkore Impact · WSC</p>
            <h1 className="mt-1 font-display text-[2rem] leading-[1.08] text-ds-ink md:text-[2.75rem]">Give to community outreach</h1>
            <p className="mt-3 max-w-2xl text-[0.9375rem] leading-relaxed text-ds-ink-muted md:text-[1rem]">{settings.impact.donationIntro}</p>
          </div>
          <span className="w-fit rounded-ds-md bg-ds-surface-raised p-2.5 shadow-ds-1"><WscLogo src={settings.brand.wscLogoUrl} height={64} /></span>
        </div>
        {project && (
          <div className={`${PAGE} pb-5`}>
            <Link href={`/impact/${project.slug}`} className="flex max-w-md items-center gap-3 rounded-ds-lg bg-ds-surface-raised p-2.5 pr-4 shadow-ds-1 hover:shadow-ds-2">
              <span className="relative h-14 w-14 shrink-0 overflow-hidden rounded-ds-md bg-ds-surface-sunken"><SmartImage src={project.heroImage} alt="" category="impact" sizes="56px" /></span>
              <span className="min-w-0"><span className="block text-[0.75rem] text-ds-ink-muted">Giving to</span><span className="block truncate text-[0.9375rem] font-semibold text-ds-ink">{project.title}</span></span>
            </Link>
          </div>
        )}
      </header>

      <div className={`${PAGE} grid gap-6 py-8 md:py-12 lg:grid-cols-[minmax(0,1.25fr)_minmax(0,1fr)] lg:gap-10`}>
        <div className="min-w-0 space-y-5">
          <Step n={1} title="Transfer">
            {accounts.length === 0 ? (
              <p className="rounded-ds-md bg-ds-surface-sunken p-4 text-[0.9375rem] leading-relaxed text-ds-ink-muted">Donation details are being updated. Please message us on WhatsApp and we will share them.</p>
            ) : (
              <div className="space-y-6">
                {accounts.map((account) => (
                  <div key={account.id}>
                    <p className="text-[1.125rem] font-bold text-ds-ink">{account.name}</p>
                    <dl className="mt-3 grid gap-3 sm:grid-cols-2">
                      {account.accountName && (
                        <div className="rounded-ds-md bg-ds-surface-sunken p-4">
                          <dt className="text-[0.6875rem] font-bold uppercase tracking-[0.12em] text-ds-ink-muted">Account name</dt>
                          <dd className="mt-1 text-[1.125rem] font-bold text-ds-ink [overflow-wrap:anywhere]">{account.accountName}</dd>
                        </div>
                      )}
                      {account.accountNumber && (
                        <div className="rounded-ds-md bg-ds-surface-sunken p-4">
                          <dt className="text-[0.6875rem] font-bold uppercase tracking-[0.12em] text-ds-ink-muted">Account number</dt>
                          <dd className="mt-1 flex flex-wrap items-center justify-between gap-3 font-mono text-[1.125rem] font-bold text-ds-ink">
                            <span className="[overflow-wrap:anywhere]">{account.accountNumber}</span>
                            <CopyButton value={account.accountNumber} label="Copy number" />
                          </dd>
                        </div>
                      )}
                      {account.provider && <div className="text-[0.875rem] text-ds-ink-muted">Bank / provider: <span className="font-semibold text-ds-ink">{account.provider}</span></div>}
                      {account.extraDetails && <div className="whitespace-pre-line text-[0.875rem] text-ds-ink-muted sm:col-span-2">{account.extraDetails}</div>}
                    </dl>
                    {account.instructions && <p className="mt-3 text-[0.9375rem] leading-relaxed text-ds-ink-muted">{account.instructions}</p>}
                    {account.referenceFormat && <p className="mt-2 text-[0.875rem] text-ds-ink-muted">Reference to use: <span className="font-semibold text-ds-ink">{account.referenceFormat}</span></p>}
                  </div>
                ))}
              </div>
            )}
            <p className="mt-5 text-[0.8125rem] text-ds-ink-muted">Use a transfer method your bank supports. This site does not take card payments and cannot see your transfer.</p>
          </Step>

          <Step n={2} title="Confirm">
            <p className="text-[0.9375rem] leading-relaxed text-ds-ink-muted">
              Send your payment confirmation (a screenshot or the transfer reference) to Enhakkore on WhatsApp. The team checks it against the account and records your donation. Until then it is not counted anywhere.
            </p>
            <div className="mt-5 flex flex-col gap-2.5 sm:flex-row sm:flex-wrap">
              {numbers.map((number, index) => (
                <a key={number.digits} href={waHref(settings, 'donation', null, index)} target="_blank" rel="noreferrer noopener" className={index === 0 ? buttonClass({ size: 'lg', className: WHATSAPP_BUTTON }) : buttonClass({ variant: 'secondary', size: 'lg' })}>
                  <SocialIcon platform="whatsapp" size={18} /> {index === 0 ? 'Send confirmation' : number.display}
                </a>
              ))}
            </div>
          </Step>
        </div>

        <aside className="min-w-0 space-y-4">
          {!settings.impact.donationAccountConfirmed && (
            <div className="rounded-ds-lg bg-ds-warning-soft p-5 text-[0.875rem] leading-relaxed text-ds-ink">
              <p className="font-bold text-ds-warning">Before you give</p>
              <p className="mt-1">Please message us on WhatsApp first to confirm the current donation details and the project they go to. We confirm every donation personally.</p>
            </div>
          )}
          <div className="rounded-ds-lg bg-ds-surface-raised p-5 text-[0.875rem] leading-relaxed text-ds-ink-muted shadow-ds-1">
            <p className="font-bold text-ds-ink">Where the money goes</p>
            <p className="mt-1">{settings.impact.donationUse}</p>
          </div>
          <div className="rounded-ds-lg bg-ds-surface-raised p-5 text-[0.875rem] leading-relaxed text-ds-ink-muted shadow-ds-1">
            <p className="font-bold text-ds-ink">Who receives it</p>
            <p className="mt-1">Donations go to the account shown and are used for Enhakkore Impact’s community work, including WSC — We Save Children. They are recorded separately from Enhakkore’s business income.</p>
          </div>
          {(projects ?? []).length > 0 && (
            <div className="rounded-ds-lg bg-ds-surface-raised p-5 shadow-ds-1">
              <p className="text-[0.875rem] font-bold text-ds-ink">Projects</p>
              <ul className="mt-2 divide-y divide-ds-line">
                {projects!.map((item) => (
                  <li key={item.slug}>
                    <Link className="flex min-h-11 items-center justify-between gap-2 text-[0.875rem] font-semibold text-ds-primary-strong hover:underline" href={`/impact/${item.slug}`}>{item.title}<DsIcon.chevronRight size={16} /></Link>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </aside>
      </div>
      </div>
    </PublicShell>
  );
}
