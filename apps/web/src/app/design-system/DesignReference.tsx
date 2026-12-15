'use client';

import { useEffect, useRef, useState, type ReactNode } from 'react';
import { cx } from '@/components/ui';
import {
  Avatar, Badge, Button, ButtonLink, CardSkeleton, Chip, ChipRow, CompactCard, ContextHeader, DemoMark, DsIcon,
  EmptyState, FeatureCard, FilterChip, IconButton, ImageFallback, PhotoCard, Rail, Section, SegmentedTabs, Sheet,
  Skeleton, TileCard, Toaster, toast, type DsBadgeTone, type DsIconName,
} from '@/components/ds';
import { ThemeToggle } from '@/components/ds/ThemeToggle';
import { DESTINATIONS } from '@/components/layout/destinations';
import { contrast } from '@/lib/contrast';

type Theme = 'light' | 'dark';

const SWATCHES: { token: string; on?: string; note: string }[] = [
  { token: 'surface', on: 'ink', note: 'Page' },
  { token: 'surface-raised', on: 'ink', note: 'Cards, sheets' },
  { token: 'surface-sunken', on: 'ink', note: 'Wells, tracks' },
  { token: 'ink', on: 'surface', note: 'Text' },
  { token: 'ink-muted', on: 'surface', note: 'Secondary text' },
  { token: 'line', note: 'Hairlines' },
  { token: 'line-strong', on: 'surface', note: 'Control borders' },
  { token: 'primary', on: 'primary-ink', note: 'Ultramarine' },
  { token: 'primary-soft', on: 'primary-strong', note: 'Active pill' },
  { token: 'accent-coral', on: 'on-accent', note: 'Accent' },
  { token: 'accent-coral-soft', on: 'accent-coral-ink', note: 'Accent tint' },
  { token: 'accent-citrus', on: 'on-accent', note: 'Accent' },
  { token: 'accent-citrus-soft', on: 'accent-citrus-ink', note: 'Accent tint' },
  { token: 'accent-sky', on: 'on-accent', note: 'Accent' },
  { token: 'accent-sky-soft', on: 'accent-sky-ink', note: 'Accent tint' },
  { token: 'accent-lavender', on: 'on-accent', note: 'Accent' },
  { token: 'accent-lavender-soft', on: 'accent-lavender-ink', note: 'Accent tint' },
  { token: 'success', on: 'surface-raised', note: 'Status' },
  { token: 'warning', on: 'surface-raised', note: 'Status' },
  { token: 'danger', on: 'surface-raised', note: 'Status' },
  { token: 'focus', on: 'surface', note: 'Focus ring' },
];

const TYPE = [
  { cls: 'font-display text-[2.5rem] leading-[1.05]', name: 'Display · serif 40', sample: 'Weekend in Zanzibar' },
  { cls: 'font-display text-[1.875rem] leading-tight', name: 'H1 · serif 30', sample: 'Things to do in Arusha' },
  { cls: 'text-[1.375rem] font-bold leading-tight tracking-[-0.01em]', name: 'H2 · sans 22', sample: 'Near you' },
  { cls: 'text-[1.125rem] font-semibold leading-snug', name: 'H3 · sans 18', sample: 'Card title' },
  { cls: 'text-[0.9375rem] leading-relaxed', name: 'Body · sans 15', sample: 'Plan a trip with friends, join a community or find something to do this weekend.' },
  { cls: 'text-[0.8125rem] text-ds-ink-muted', name: 'Meta · sans 13', sample: 'Arusha, Tanzania · Sat 12:00' },
  { cls: 'text-[0.6875rem] font-bold uppercase tracking-[0.12em] text-ds-ink-muted', name: 'Label · sans 11', sample: 'Section label' },
];

const BADGES: DsBadgeTone[] = ['neutral', 'primary', 'coral', 'citrus', 'sky', 'lavender', 'success', 'warning', 'danger'];
const ICONS: DsIconName[] = ['search', 'bell', 'user', 'menu', 'close', 'back', 'filter', 'location', 'calendar', 'image', 'food', 'stay', 'venue', 'attraction', 'people', 'ticket', 'sun', 'moon'];

function useTokenValue(ref: React.RefObject<HTMLElement | null>, deps: unknown[]) {
  const [read, setRead] = useState<(name: string) => string>(() => () => '');
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const style = getComputedStyle(el);
    setRead(() => (name: string) => style.getPropertyValue(`--ds-${name}`).trim());
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);
  return read;
}

function Tokens({ theme }: { theme: Theme }) {
  const ref = useRef<HTMLDivElement>(null);
  const read = useTokenValue(ref, [theme]);
  return (
    <div ref={ref} className="grid grid-cols-2 gap-2 sm:grid-cols-3">
      {SWATCHES.map((s) => {
        const bg = read(s.token);
        const fg = s.on ? read(s.on) : '';
        const ratio = bg && fg && /^#[0-9a-f]{6}$/i.test(bg) && /^#[0-9a-f]{6}$/i.test(fg) ? contrast(fg, bg) : null;
        return (
          <div key={s.token} className="overflow-hidden rounded-ds-md border border-ds-line bg-ds-surface-raised">
            <div className="flex h-14 items-end p-2 text-[0.8125rem] font-semibold" style={{ background: `var(--ds-${s.token})`, color: s.on ? `var(--ds-${s.on})` : undefined }}>
              {s.on ? 'Aa' : ''}
            </div>
            <div className="p-2 text-[0.75rem] leading-snug">
              <p className="font-semibold text-ds-ink">{s.token}</p>
              <p className="text-ds-ink-muted">{bg || '—'}{s.note ? ` · ${s.note}` : ''}</p>
              {ratio !== null && (
                <p className={cx('font-semibold', ratio >= 4.5 ? 'text-ds-success' : ratio >= 3 ? 'text-ds-warning' : 'text-ds-danger')}>
                  {s.on} on it: {ratio.toFixed(2)}:1 {ratio >= 4.5 ? 'AA' : ratio >= 3 ? 'AA large' : 'fail'}
                </p>
              )}
            </div>
          </div>
        );
      })}
    </div>
  );
}

function Block({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="space-y-3 border-t border-ds-line pt-5">
      <h3 className="text-[0.6875rem] font-bold uppercase tracking-[0.12em] text-ds-ink-muted">{title}</h3>
      {children}
    </section>
  );
}

/** Static previews of the header row and tab bar, one per active destination. */
function NavStates() {
  return (
    <div className="space-y-4">
      <div className="overflow-x-auto rounded-ds-md border border-ds-line bg-ds-surface-raised p-2">
        <div className="flex min-w-max items-center gap-1" aria-hidden>
          {DESTINATIONS.map((d, i) => {
            const Glyph = DsIcon[d.icon];
            const active = i === 0;
            return (
              <span key={d.key} className={cx('inline-flex h-11 items-center gap-1.5 rounded-full px-3 text-[0.875rem] font-semibold', active ? 'bg-ds-primary-soft text-ds-primary-strong' : 'text-ds-ink-muted')}>
                <Glyph size={18} filled={active} />{d.label}
              </span>
            );
          })}
        </div>
      </div>
      {DESTINATIONS.map((current) => (
        <div key={current.key} className="max-w-[390px] rounded-ds-md border border-ds-line bg-ds-surface-raised shadow-ds-1">
          <ul className="grid grid-cols-6" aria-label={`Tab bar with ${current.label} active (preview)`}>
            {DESTINATIONS.map((tab) => {
              const active = tab.key === current.key;
              const Glyph = DsIcon[tab.icon];
              return (
                <li key={tab.key} className={cx('flex h-16 min-w-0 flex-col items-center justify-center gap-0.5', active ? 'text-ds-ink' : 'text-ds-ink-muted')}>
                  <span className={cx('inline-flex h-8 w-14 max-w-full items-center justify-center rounded-full', active && 'bg-ds-primary-soft text-ds-primary-strong')}>
                    <Glyph size={22} filled={active} />
                  </span>
                  <span className={cx('block max-w-full truncate text-[0.6875rem] leading-tight', active ? 'font-bold' : 'font-medium')}>{tab.label}</span>
                </li>
              );
            })}
          </ul>
        </div>
      ))}
    </div>
  );
}

function Primitives({ theme }: { theme: Theme }) {
  const [filters, setFilters] = useState<Record<string, boolean>>({ open: true, free: false, family: false });
  const [seg, setSeg] = useState<'all' | 'food' | 'stay'>('all');
  const [sheet, setSheet] = useState(false);
  const id = `ref-${theme}`;
  return (
    <div className="space-y-6">
      <Block title="Buttons">
        <div className="flex flex-wrap items-center gap-2">
          <Button>Primary</Button>
          <Button variant="secondary">Secondary</Button>
          <Button variant="ghost">Ghost</Button>
          <Button size="sm" icon={<DsIcon.plus size={16} />}>Small</Button>
          <Button disabled>Disabled</Button>
          <IconButton label="Search"><DsIcon.search size={20} /></IconButton>
          <IconButton label="Filters" variant="secondary"><DsIcon.filter size={20} /></IconButton>
          <IconButton label="Add" variant="primary"><DsIcon.plus size={20} /></IconButton>
        </div>
      </Block>
      <Block title="Chips, filter chips, segmented tabs">
        <ChipRow label="Categories">
          <Chip active icon={<DsIcon.food size={16} />}>Food</Chip>
          <Chip icon={<DsIcon.stay size={16} />}>Stays</Chip>
          <Chip icon={<DsIcon.venue size={16} />}>Venues</Chip>
          <Chip icon={<DsIcon.attraction size={16} />}>Attractions</Chip>
        </ChipRow>
        <ChipRow label="Filters">
          {(['open', 'free', 'family'] as const).map((k) => (
            <FilterChip key={k} selected={filters[k] ?? false} onToggle={(next) => setFilters({ ...filters, [k]: next })}>
              {k === 'open' ? 'Open now' : k === 'free' ? 'Free entry' : 'Family friendly'}
            </FilterChip>
          ))}
        </ChipRow>
        <SegmentedTabs label="View" idPrefix={id} value={seg} onChange={setSeg} options={[{ value: 'all', label: 'All' }, { value: 'food', label: 'Food' }, { value: 'stay', label: 'Stays' }]} />
        <SegmentedTabs label="View (underline)" variant="underline" value={seg} onChange={setSeg} options={[{ value: 'all', label: 'All' }, { value: 'food', label: 'Food' }, { value: 'stay', label: 'Stays' }]} />
      </Block>
      <Block title="Badges and demo marking">
        <div className="flex flex-wrap gap-2">
          {BADGES.map((t) => <Badge key={t} tone={t}>{t}</Badge>)}
          <DemoMark />
        </div>
      </Block>
      <Block title="Context header">
        <div className="overflow-hidden rounded-ds-md border border-ds-line">
          <ContextHeader back="/design-system" title="Arusha" context="Things to do near" contextIcon={<DsIcon.location size={14} />} actions={<IconButton label="Filters"><DsIcon.filter size={20} /></IconButton>} />
        </div>
      </Block>
      <Block title="Section, rail and media cards (samples — images missing on purpose to show the fallback)">
        <FeatureCard href="/design-system" title="Sample feature card" eyebrow="Sample" location="Arusha, Tanzania" category="attraction" isDemo />
        <Section title="Photo cards in a rail" viewAllHref="/design-system">
          <Rail label="Photo card samples" gridFrom={3}>
            {([['Sample photo card', 'stay', 'Zanzibar', undefined], ['Broken image URL', 'food', 'Moshi', '/does-not-exist.jpg'], ['Another sample', 'venue', 'Dar es Salaam', undefined]] as const).map(([t, c, l, img]) => (
              <li key={t} className="w-64 shrink-0 snap-start lg:w-auto">
                <PhotoCard href="/design-system" title={t} eyebrow="Sample" location={l} image={img} category={c} isDemo />
              </li>
            ))}
          </Rail>
        </Section>
        <div className="space-y-2">
          <CompactCard href="/design-system" title="Sample compact card" eyebrow="Venue" location="Dar es Salaam" category="venue" isDemo />
          <CompactCard href="/design-system" title="Another compact card" eyebrow="Food" location="Arusha" category="food" isDemo />
        </div>
        <div className="grid grid-cols-2 gap-3">
          <TileCard href="/design-system" title="Tile one" location="Arusha" category="community" isDemo />
          <TileCard href="/design-system" title="Tile two" location="Moshi" category="event" isDemo />
        </div>
        <div className="grid grid-cols-5 gap-2">
          {(['food', 'stay', 'venue', 'attraction', 'travel'] as const).map((c) => (
            <div key={c} className="relative aspect-square overflow-hidden rounded-ds-sm"><ImageFallback category={c} label={c} /></div>
          ))}
        </div>
      </Block>
      <Block title="Avatar, skeleton, empty state">
        <div className="flex items-center gap-2">
          <Avatar name="Amani Mushi" size="lg" />
          <Avatar name="Neema" />
          <Avatar name="Broken Src" src="/does-not-exist.jpg" size="sm" />
          <Avatar name="Juma" size="xs" ring />
        </div>
        <div className="grid gap-3 sm:grid-cols-2">
          <CardSkeleton />
          <div className="space-y-2"><Skeleton className="h-5 w-2/3" /><Skeleton className="h-4 w-1/2" /><Skeleton className="h-10 w-10" rounded="full" /></div>
        </div>
        <EmptyState icon={<DsIcon.search size={28} />} title="Nothing here yet" body="Try another city or clear a filter." action={<ButtonLink href="/design-system" variant="secondary" size="sm">Clear filters</ButtonLink>} />
      </Block>
      <Block title="Sheet and toast">
        <div className="flex flex-wrap gap-2">
          <Button variant="secondary" onClick={() => setSheet(true)}>Open sheet</Button>
          <Button variant="secondary" onClick={() => toast('Saved to your list', 'success')}>Success toast</Button>
          <Button variant="secondary" onClick={() => toast('Could not save — try again', 'danger')}>Error toast</Button>
        </div>
        <Sheet open={sheet} onClose={() => setSheet(false)} title="Filters" description="Bottom sheet on phones, centred from tablets. Esc closes; focus is trapped and returned." footer={<Button full onClick={() => setSheet(false)}>Show results</Button>}>
          <ChipRow label="Sheet filters">
            <FilterChip selected={filters.open ?? false} onToggle={(next) => setFilters({ ...filters, open: next })}>Open now</FilterChip>
            <FilterChip selected={filters.free ?? false} onToggle={(next) => setFilters({ ...filters, free: next })}>Free entry</FilterChip>
          </ChipRow>
        </Sheet>
      </Block>
      <Block title="Icons">
        <div className="flex flex-wrap gap-3 text-ds-ink">
          {ICONS.map((n) => { const G = DsIcon[n]; return <span key={n} title={n}><G size={22} /></span>; })}
          {DESTINATIONS.map((d) => { const G = DsIcon[d.icon]; return <span key={d.key} title={`${d.icon} filled`} className="text-ds-primary"><G size={22} filled /></span>; })}
        </div>
      </Block>
    </div>
  );
}

function Panel({ theme }: { theme: Theme }) {
  return (
    <div data-theme={theme} className="min-w-0 space-y-8 rounded-ds-lg bg-ds-surface p-4 text-ds-ink sm:p-6">
      <p className="text-[0.6875rem] font-bold uppercase tracking-[0.12em] text-ds-ink-muted">{theme} theme</p>
      <Block title="Colour tokens (live contrast, WCAG 2.x)"><Tokens theme={theme} /></Block>
      <Block title="Type">
        <div className="space-y-3">
          {TYPE.map((t) => (
            <div key={t.name}>
              <p className="text-[0.6875rem] text-ds-ink-muted">{t.name}</p>
              <p className={t.cls}>{t.sample}</p>
            </div>
          ))}
        </div>
      </Block>
      <Block title="Navigation states (preview)"><NavStates /></Block>
      <Primitives theme={theme} />
    </div>
  );
}

export function DesignReference() {
  return (
    <main className="min-h-[100svh] bg-ds-surface-sunken text-ds-ink">
      <header className="sticky top-0 z-30 border-b border-ds-line bg-ds-surface-raised/95 backdrop-blur">
        <div className="mx-auto flex max-w-[1500px] flex-wrap items-center gap-3 px-4 py-3">
          <img src="/partners/enhakkore-mark.webp" alt="Enhakkore" width={60} height={31} className="h-8 w-auto dark:hidden" />
          <img src="/brand/refined/enhakkore-emblem-on-dark-96.png" alt="Enhakkore" width={45} height={32} className="hidden h-8 w-auto dark:block" />
          <div className="min-w-0 flex-1">
            <h1 className="text-[1.125rem] font-bold leading-tight">Design reference</h1>
            <p className="text-[0.8125rem] text-ds-ink-muted">Not part of the public site. Tokens in src/app/globals.css; primitives in src/components/ds.</p>
          </div>
          <ThemeToggle />
        </div>
      </header>
      <div className="mx-auto grid max-w-[1500px] gap-4 p-4 xl:grid-cols-2">
        <Panel theme="light" />
        <Panel theme="dark" />
      </div>
      <Toaster />
    </main>
  );
}
