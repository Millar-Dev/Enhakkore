'use client';

import { useMemo, useState } from 'react';
import { AdminShell } from '@/components/admin/AdminShell';
import { Choices, fail, useCached, useToast } from '@/components/admin/kit';
import { Field, INK, Segmented, Sheet, Toggle, input, pill } from '@/components/ui/canvas';
import { askConfirm } from '@/components/ui/AskSheet';
import { SearchSelect } from '@/components/ui/SearchSelect';
import { api } from '@/lib/api';

/* eslint-disable @typescript-eslint/no-explicit-any */

type Dest = 'ACTIVITY' | 'EVENT' | 'TRAVEL';
type FieldType = 'text' | 'textarea' | 'number' | 'select' | 'chips' | 'list' | 'toggle';
interface Q { _new?: boolean; key: string; label: string; type: FieldType; options?: string[]; unit?: string; placeholder?: string; help?: string; required?: boolean; min?: number; max?: number }
interface Opt {
  key: string; label: string; icon: string; blurb: string; destination: Dest; enabled: boolean; custom?: boolean;
  hosts?: 'ANYONE' | 'ORGANISERS' | 'STAFF'; minAge: number | null; alwaysReview: boolean; visibility: 'ANY' | 'PUBLIC' | 'PRIVATE';
  adultsOnly?: boolean; official?: boolean; commercial?: boolean; module?: string;
  fieldsOverride: Q[] | null; moduleFields: Q[]; listings: number;
  category: { id: string; name: string; status: string; hostable: boolean; requiresReview: boolean; fields: Q[] } | null;
}
interface Config { groups: { destination: Dest; label: string; blurb: string; icon: string }[]; modules: Record<string, Q[]>; categories: { id: string; kind: string; name: string; parentId: string | null; status: string }[]; options: Opt[] }

const TYPE_LABEL: Record<FieldType, string> = { text: 'Short answer', textarea: 'Long answer', number: 'Number', select: 'Pick one', chips: 'Pick one (chips)', list: 'List', toggle: 'Yes / no' };
const HOSTS_LABEL = { ANYONE: 'Anyone', ORGANISERS: 'Organisers only', STAFF: 'Team only' } as const;
const MODULE_LABEL: Record<string, string> = { running: 'Running', football: 'Football', basketball: 'Basketball', racket: 'Racket sports', hiking: 'Hiking', cycling: 'Cycling', sports: 'Sports', creative: 'Creative', meetup: 'Meetup', nightlife: 'Nightlife', conference: 'Conference', concert: 'Concert', ceremony: 'Ceremony', exhibition: 'Exhibition', learning: 'Learning', official: 'Official', trip: 'Trip' };
const ICONS = ['⚡', '🏋️', '⚽', '🏐', '🏓', '🧘', '🎮', '♟️', '🎨', '🎤', '🎶', '📚', '🍽️', '🌙', '🏛️', '🎓', '🫶', '🚐', '🏝️', '⛺'];

const keyFrom = (label: string, taken: string[]) => {
  const base = (label.toLowerCase().replace(/[^a-z0-9]+(.)?/g, (_, c: string | undefined) => (c ? c.toUpperCase() : '')).replace(/^[^a-z]+/, '') || 'question').slice(0, 30);
  let key = base;
  for (let n = 2; taken.includes(key); n++) key = `${base}${n}`;
  return key;
};

/** Which questions a kind asks now: the team's own, else its category's, else the built-in ones. */
function effective(o: Opt): { fields: Q[]; source: 'yours' | 'category' | 'built-in' } {
  if (o.fieldsOverride?.length) return { fields: o.fieldsOverride, source: 'yours' };
  if (o.category?.fields?.length) return { fields: o.category.fields, source: 'category' };
  return { fields: o.moduleFields ?? [], source: 'built-in' };
}

function badges(o: Opt) {
  const b: { text: string; tone: string }[] = [];
  if (!o.enabled) b.push({ text: 'Off', tone: 'bg-[#f2f4f7] text-[#667085]' });
  if (o.hosts && o.hosts !== 'ANYONE') b.push({ text: HOSTS_LABEL[o.hosts], tone: 'bg-[#eaf1ff] text-[#1d4ed8]' });
  if (o.alwaysReview || o.category?.requiresReview) b.push({ text: 'Checked first', tone: 'bg-[#fff4dc] text-[#8a5a00]' });
  if (o.minAge || o.adultsOnly) b.push({ text: `${o.minAge ?? 18}+`, tone: 'bg-[#fde8f0] text-[#b4235a]' });
  if (o.visibility === 'PUBLIC') b.push({ text: 'Public only', tone: 'bg-[#e8f8ee] text-[#0b6b3a]' });
  if (o.visibility === 'PRIVATE') b.push({ text: 'Private only', tone: 'bg-[#eef0f4] text-[#344054]' });
  if (o.custom) b.push({ text: 'Added', tone: 'bg-[#0b1f3a] text-white' });
  return b;
}

export default function BuilderSettingsPage() {
  const cfg = useCached<Config>('/cc/builder');
  const toast = useToast('builder-admin-toast');
  const [editing, setEditing] = useState<string | null>(null);
  const [adding, setAdding] = useState<Dest | null>(null);
  const [q, setQ] = useState('');
  const option = cfg.data?.options.find((o) => o.key === editing) ?? null;

  const shown = useMemo(() => {
    const t = q.trim().toLowerCase();
    return (cfg.data?.options ?? []).filter((o) => !t || o.label.toLowerCase().includes(t) || o.blurb.toLowerCase().includes(t));
  }, [cfg.data, q]);

  return (
    <AdminShell title="Hosting builder" permission="catalogue.view">
      <style>{'@keyframes hbIn{from{opacity:0}to{opacity:1}}@keyframes vaRise{from{opacity:0;transform:translateY(8px)}to{opacity:1;transform:none}}'}</style>
      <div className="mx-auto grid max-w-5xl gap-5" data-testid="builder-admin">
        <section className="overflow-hidden rounded-[22px] bg-[#0b1f3a] p-5 text-white md:p-6">
          <p className="text-[0.75rem] font-bold uppercase tracking-[0.14em] text-[#ff8fb6]">What members can host</p>
          <h1 className="mt-1 text-[1.35rem] font-bold leading-tight md:text-[1.6rem]">Tap a kind to change who can host it, the age limit, team checks and the questions asked.</h1>
          <p className="mt-2 text-[0.85rem] text-white/70">Changes apply to the hosting builder on the website and in the app straight away. The server enforces them on every publish.</p>
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Find a kind…" aria-label="Find a kind" className="mt-4 h-11 w-full rounded-full bg-white/10 px-4 text-[0.92rem] text-white outline-none ring-1 ring-white/15 placeholder:text-white/50 focus:ring-white/40" />
        </section>

        {cfg.error && !cfg.data && <p className="rounded-2xl bg-[#fef3f2] px-4 py-3 text-[0.88rem] text-[#b42318]">{cfg.error}</p>}
        {!cfg.data && !cfg.error && <div className="grid grid-cols-2 gap-3 md:grid-cols-4">{Array.from({ length: 8 }, (_, i) => <div key={i} className="h-32 animate-pulse rounded-2xl bg-[#f2f4f7]" />)}</div>}

        {cfg.data?.groups.map((g) => {
          const list = shown.filter((o) => o.destination === g.destination);
          if (q && !list.length) return null;
          return (
            <section key={g.destination} className="grid gap-3">
              <div className="flex items-end justify-between gap-3">
                <div><h2 className={`text-[1.05rem] font-bold ${INK}`}>{g.icon} {g.label}</h2><p className="text-[0.8rem] text-[#667085]">{g.blurb}</p></div>
                <span className="shrink-0 text-[0.78rem] font-semibold text-[#667085]">{list.filter((o) => o.enabled).length} on</span>
              </div>
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
                {list.map((o, i) => (
                  <button key={o.key} type="button" onClick={() => setEditing(o.key)} data-testid={`builder-option-${o.key}`}
                    className={`flex min-h-[7.25rem] flex-col items-start gap-2 rounded-2xl bg-white p-4 text-left ring-1 ring-[#eaecf0] transition hover:-translate-y-0.5 hover:shadow-md active:scale-[0.98] ${o.enabled ? '' : 'opacity-55'}`}
                    style={{ animation: `vaRise .3s ease-out ${Math.min(i, 10) * 25}ms both` }}>
                    <span className="text-[1.9rem] leading-none" aria-hidden>{o.icon}</span>
                    <span className={`line-clamp-2 text-[0.92rem] font-bold leading-tight ${INK}`}>{o.label}</span>
                    <span className="mt-auto flex flex-wrap gap-1">{badges(o).map((b) => <span key={b.text} className={`rounded-full px-2 py-0.5 text-[0.66rem] font-bold ${b.tone}`}>{b.text}</span>)}</span>
                  </button>
                ))}
                {!q && (
                  <button type="button" onClick={() => setAdding(g.destination)} data-testid={`builder-add-${g.destination}`}
                    className="flex min-h-[7.25rem] flex-col items-center justify-center gap-1 rounded-2xl border-2 border-dashed border-[#d0d5dd] text-[#475467] transition hover:border-[#0b1f3a] hover:text-[#0b1f3a]">
                    <span className="text-2xl" aria-hidden>＋</span><span className="text-[0.85rem] font-semibold">Add a kind</span>
                  </button>
                )}
              </div>
            </section>
          );
        })}
      </div>

      {option && cfg.data && <OptionSheet key={option.key} option={option} onClose={() => setEditing(null)} onSaved={async (msg) => { toast.show(msg); setEditing(null); await cfg.reload(); }} onError={(m) => toast.show(m, 'bad')} />}
      {adding && cfg.data && <AddSheet dest={adding} config={cfg.data} onClose={() => setAdding(null)} onSaved={async (key) => { toast.show('Added. It now shows in the builder.'); setAdding(null); await cfg.reload(); setEditing(key); }} onError={(m) => toast.show(m, 'bad')} />}
      {toast.node}
    </AdminShell>
  );
}

/* ---------------------------------------------------------------- editor */

function OptionSheet({ option, onClose, onSaved, onError }: { option: Opt; onClose: () => void; onSaved: (msg: string) => void; onError: (m: string) => void }) {
  const start = effective(option);
  const [s, setS] = useState({
    enabled: option.enabled, label: option.label, icon: option.icon, blurb: option.blurb,
    hosts: option.hosts ?? 'ANYONE', minAge: option.minAge, alwaysReview: option.alwaysReview, visibility: option.visibility,
  });
  const [fields, setFields] = useState<Q[]>(start.fields);
  const [custom, setCustom] = useState(start.source === 'yours');
  const [open, setOpen] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const set = <K extends keyof typeof s>(k: K, v: (typeof s)[K]) => setS((p) => ({ ...p, [k]: v }));
  const edit = (next: Q[]) => { setFields(next); setCustom(true); };
  const trip = option.destination === 'TRAVEL';

  const save = async () => {
    for (const f of fields) {
      if (!f.label.trim()) return onError('Every question needs a label.');
      if ((f.type === 'select' || f.type === 'chips') && (f.options?.length ?? 0) < 2) return onError(`“${f.label}” needs at least two choices.`);
    }
    // New questions take their key from the label; existing ones keep theirs (answers are stored by key).
    const taken = fields.filter((f) => !f._new).map((f) => f.key);
    const clean = fields.map(({ _new, ...f }) => {
      if (!_new) return f;
      const key = keyFrom(f.label, taken);
      taken.push(key);
      return { ...f, label: f.label.trim(), key };
    });
    setBusy(true);
    try {
      await api.patch(`/cc/builder/options/${option.key}`, { ...s, label: s.label.trim(), icon: s.icon.trim(), blurb: s.blurb.trim(), minAge: s.minAge ?? null, fields: custom ? clean : null });
      onSaved(`${s.label.trim() || option.label} saved.`);
    } catch (e) { onError(fail(e)); } finally { setBusy(false); }
  };

  const remove = async () => {
    if (!(await askConfirm(`Delete “${option.label}”? Members will no longer see it. Kinds that were already used cannot be deleted; switch them off instead.`))) return;
    try { await api.delete(`/cc/builder/options/${option.key}`); onSaved('Deleted.'); } catch (e) { onError(fail(e)); }
  };

  return (
    <Sheet title={option.label} onClose={onClose} footer={
      <div className="flex gap-2">
        {option.custom && <button type="button" onClick={remove} className="h-12 rounded-full px-4 text-[0.88rem] font-semibold text-[#b42318] ring-1 ring-[#fecdca]" data-testid="builder-delete">Delete</button>}
        <button type="button" onClick={save} disabled={busy} className="h-12 flex-1 rounded-full bg-[#0b1f3a] text-[0.95rem] font-semibold text-white disabled:opacity-60" data-testid="builder-save">{busy ? 'Saving…' : 'Save'}</button>
      </div>
    }>
      <div className="grid gap-5 pb-2" data-testid="builder-sheet">
        <div className="rounded-2xl bg-[#f9fafb] p-1 px-3"><Toggle on={s.enabled} onChange={(v) => set('enabled', v)} label="Offered in the builder" hint={s.enabled ? 'Members can choose it when they tap Host.' : 'Hidden from members. Existing listings stay as they are.'} /></div>

        <div className="grid gap-2">
          <p className={`text-[0.85rem] font-semibold ${INK}`}>How it looks</p>
          <div className="flex gap-2">
            <input value={s.icon} onChange={(e) => set('icon', e.target.value)} maxLength={8} aria-label="Icon" className={`${input} w-16 text-center text-xl`} />
            <input value={s.label} onChange={(e) => set('label', e.target.value)} maxLength={60} aria-label="Name" className={input} data-testid="builder-label" />
          </div>
          <input value={s.blurb} onChange={(e) => set('blurb', e.target.value)} maxLength={160} aria-label="Short description" placeholder="One line members see under the name" className={input} />
        </div>

        <div className="grid gap-2">
          <p className={`text-[0.85rem] font-semibold ${INK}`}>Who can host</p>
          <Choices value={s.hosts} onPick={(v) => set('hosts', v as typeof s.hosts)} testId="builder-hosts" options={[
            { key: 'ANYONE', icon: '🙋', title: 'Any member', text: trip ? 'Trips still need a verified travel organiser.' : 'The usual rules still apply (paid or large listings are checked).' },
            { key: 'ORGANISERS', icon: '🪪', title: 'Approved organisers', text: 'Members approved as organisers, verified organisers and the team.' },
            { key: 'STAFF', icon: '🛡️', title: 'Enhakkore team only', text: 'Only team members allowed to publish this kind.' },
          ]} />
        </div>

        <div className="grid gap-2">
          <p className={`text-[0.85rem] font-semibold ${INK}`}>Minimum host age</p>
          <div className="flex flex-wrap gap-2">
            {[null, 16, 18, 21, 25].map((a) => <button key={String(a)} type="button" onClick={() => set('minAge', a)} className={pill(s.minAge === a)} data-testid={`builder-age-${a ?? 'none'}`}>{a ? `${a}+` : 'No limit'}</button>)}
          </div>
          {option.adultsOnly && <p className="text-[0.78rem] text-[#667085]">This kind is always 18+ for hosts and guests.</p>}
        </div>

        <div className="grid gap-1 rounded-2xl bg-[#f9fafb] px-3 py-1">
          <Toggle on={s.alwaysReview} onChange={(v) => set('alwaysReview', v)} label="Team checks every listing first" hint="Listings wait in the review queue until someone approves them." />
        </div>

        {!trip && (
          <div className="grid gap-2">
            <p className={`text-[0.85rem] font-semibold ${INK}`}>Who can see listings</p>
            <Segmented value={s.visibility} onChange={(v) => set('visibility', v)} options={[['ANY', 'Host chooses'], ['PUBLIC', 'Public only'], ['PRIVATE', 'Private only']]} />
          </div>
        )}

        <div className="grid gap-2" data-testid="builder-questions">
          <div className="flex items-center justify-between gap-2">
            <p className={`text-[0.85rem] font-semibold ${INK}`}>Questions hosts answer</p>
            <span className="text-[0.72rem] font-semibold text-[#667085]">{custom ? 'Your questions' : start.source === 'category' ? 'From the category' : 'Built-in'}</span>
          </div>
          {fields.length === 0 && <p className="rounded-xl bg-[#f9fafb] px-3 py-3 text-[0.82rem] text-[#667085]">No extra questions. Hosts still fill in the title, dates, place and price. A “Good to know” box is always added.</p>}
          <ul className="grid gap-2">
            {fields.map((f, i) => (
              <li key={`${f.key}-${i}`} className="rounded-2xl ring-1 ring-[#eaecf0]" data-testid="builder-question">
                <div className="flex items-center gap-2 p-3">
                  <button type="button" onClick={() => setOpen(open === i ? null : i)} className="min-w-0 flex-1 text-left">
                    <span className={`block truncate text-[0.9rem] font-semibold ${INK}`}>{f.label || 'New question'}</span>
                    <span className="block text-[0.74rem] text-[#667085]">{TYPE_LABEL[f.type]}{f.required ? ' · Required' : ''}{f.options?.length ? ` · ${f.options.length} choices` : ''}</span>
                  </button>
                  <button type="button" aria-label="Move up" disabled={i === 0} onClick={() => { const n = [...fields]; [n[i - 1], n[i]] = [n[i], n[i - 1]]; edit(n); }} className="grid h-9 w-9 place-items-center rounded-full text-[#667085] hover:bg-[#f2f4f7] disabled:opacity-30">↑</button>
                  <button type="button" aria-label="Remove question" onClick={() => { edit(fields.filter((_, j) => j !== i)); setOpen(null); }} className="grid h-9 w-9 place-items-center rounded-full text-[#b42318] hover:bg-[#fef3f2]">✕</button>
                </div>
                {open === i && <QuestionEditor q={f} onChange={(next) => edit(fields.map((x, j) => (j === i ? next : x)))} />}
              </li>
            ))}
          </ul>
          <div className="flex flex-wrap gap-2">
            <button type="button" onClick={() => { const next = [...fields, { _new: true, key: `new${Date.now()}`, label: '', type: 'text' as FieldType }]; edit(next); setOpen(next.length - 1); }} className="h-10 rounded-full bg-[#f2f4f7] px-4 text-[0.85rem] font-semibold text-[#101828]" data-testid="builder-add-question">＋ Add question</button>
            {custom && <button type="button" onClick={() => { const d = effective({ ...option, fieldsOverride: null }); setFields(d.fields); setCustom(false); setOpen(null); }} className="h-10 rounded-full px-4 text-[0.85rem] font-semibold text-[#475467] ring-1 ring-[#eaecf0]" data-testid="builder-reset-questions">Use the standard questions</button>}
          </div>
        </div>
        {option.listings > 0 && <p className="text-[0.78rem] text-[#667085]">{option.listings} listing{option.listings === 1 ? '' : 's'} made with this kind so far.</p>}
      </div>
    </Sheet>
  );
}

function QuestionEditor({ q, onChange }: { q: Q; onChange: (q: Q) => void }) {
  const [choice, setChoice] = useState('');
  const set = (patch: Partial<Q>) => onChange({ ...q, ...patch });
  const needsChoices = q.type === 'select' || q.type === 'chips';
  const addChoice = () => { const t = choice.trim(); if (!t || q.options?.includes(t)) return; set({ options: [...(q.options ?? []), t] }); setChoice(''); };
  return (
    <div className="grid gap-3 border-t border-[#f2f4f7] p-3">
      <Field label="Question"><input value={q.label} onChange={(e) => set({ label: e.target.value })} maxLength={60} placeholder="e.g. Skill level" className={input} data-testid="builder-question-label" autoFocus /></Field>
      <div className="grid gap-1.5">
        <span className={`text-[0.85rem] font-semibold ${INK}`}>Answer type</span>
        <div className="flex flex-wrap gap-2">{(Object.keys(TYPE_LABEL) as FieldType[]).map((t) => <button key={t} type="button" onClick={() => set({ type: t, options: t === 'select' || t === 'chips' ? q.options ?? [] : undefined })} className={pill(q.type === t)} data-testid={`builder-type-${t}`}>{TYPE_LABEL[t]}</button>)}</div>
      </div>
      {needsChoices && (
        <div className="grid gap-2">
          <span className={`text-[0.85rem] font-semibold ${INK}`}>Choices</span>
          <div className="flex flex-wrap gap-1.5">{(q.options ?? []).map((o) => <span key={o} className="flex items-center gap-1 rounded-full bg-[#f2f4f7] py-1 pl-3 pr-1 text-[0.8rem] font-semibold text-[#344054]">{o}<button type="button" aria-label={`Remove ${o}`} onClick={() => set({ options: (q.options ?? []).filter((x) => x !== o) })} className="grid h-6 w-6 place-items-center rounded-full hover:bg-white">✕</button></span>)}</div>
          <div className="flex gap-2"><input value={choice} onChange={(e) => setChoice(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); addChoice(); } }} placeholder="Type a choice" className={input} data-testid="builder-choice" /><button type="button" onClick={addChoice} className="h-12 shrink-0 rounded-xl bg-[#0b1f3a] px-4 text-[0.88rem] font-semibold text-white" data-testid="builder-choice-add">Add</button></div>
        </div>
      )}
      {q.type === 'number' && <Field label="Unit (optional)"><input value={q.unit ?? ''} onChange={(e) => set({ unit: e.target.value || undefined })} maxLength={20} placeholder="km, people, years…" className={input} /></Field>}
      <Field label="Help text (optional)"><input value={q.help ?? ''} onChange={(e) => set({ help: e.target.value || undefined })} maxLength={200} placeholder="Shown under the question" className={input} /></Field>
      <Toggle on={!!q.required} onChange={(v) => set({ required: v || undefined })} label="Required" hint="Hosts cannot publish without answering." />
    </div>
  );
}

/* ---------------------------------------------------------------- add */

function AddSheet({ dest, config, onClose, onSaved, onError }: { dest: Dest; config: Config; onClose: () => void; onSaved: (key: string) => void; onError: (m: string) => void }) {
  const [d, setD] = useState<Dest>(dest);
  const [icon, setIcon] = useState(dest === 'TRAVEL' ? '🚐' : dest === 'EVENT' ? '🎤' : '⚡');
  const [label, setLabel] = useState('');
  const [blurb, setBlurb] = useState('');
  const [categoryId, setCategoryId] = useState('');
  const [tripType, setTripType] = useState('GROUP');
  const [module, setModule] = useState<string>('');
  const [busy, setBusy] = useState(false);
  const cats = useMemo(() => {
    const kind = d === 'EVENT' ? 'EVENT' : 'ACTIVITY';
    const list = config.categories.filter((c) => c.kind === kind && c.status === 'PUBLISHED');
    const parent = new Map(list.map((c) => [c.id, c.name]));
    return list.map((c) => ({ value: c.id, label: c.parentId && parent.get(c.parentId) ? `${parent.get(c.parentId)} › ${c.name}` : c.name }));
  }, [config.categories, d]);

  const save = async () => {
    if (label.trim().length < 2) return onError('Give it a name.');
    if (d !== 'TRAVEL' && !categoryId) return onError('Choose the category it is listed under.');
    setBusy(true);
    try {
      const r = await api.post<{ key: string }>('/cc/builder/options', { label: label.trim(), icon: icon.trim() || '✨', blurb: blurb.trim(), destination: d, categoryId: d === 'TRAVEL' ? undefined : categoryId, tripType: d === 'TRAVEL' ? tripType : undefined, module: module || undefined });
      onSaved(r.key);
    } catch (e) { onError(fail(e)); } finally { setBusy(false); }
  };

  return (
    <Sheet title="Add a kind" onClose={onClose} footer={<button type="button" onClick={save} disabled={busy} className="h-12 w-full rounded-full bg-[#0b1f3a] text-[0.95rem] font-semibold text-white disabled:opacity-60" data-testid="builder-add-save">{busy ? 'Adding…' : 'Add to the builder'}</button>}>
      <div className="grid gap-5 pb-2" data-testid="builder-add-sheet">
        <Segmented value={d} onChange={(v) => { setD(v); setCategoryId(''); }} options={[['ACTIVITY', 'Activity'], ['EVENT', 'Event'], ['TRAVEL', 'Trip']]} />
        <div className="grid gap-2">
          <p className={`text-[0.85rem] font-semibold ${INK}`}>Name and icon</p>
          <div className="flex gap-2">
            <input value={icon} onChange={(e) => setIcon(e.target.value)} maxLength={8} aria-label="Icon" className={`${input} w-16 text-center text-xl`} />
            <input value={label} onChange={(e) => setLabel(e.target.value)} maxLength={60} placeholder="e.g. Volleyball" aria-label="Name" className={input} data-testid="builder-add-label" autoFocus />
          </div>
          <div className="flex flex-wrap gap-1.5">{ICONS.map((i) => <button key={i} type="button" onClick={() => setIcon(i)} className={`grid h-10 w-10 place-items-center rounded-xl text-xl ring-1 ${icon === i ? 'bg-[#0b1f3a] ring-[#0b1f3a]' : 'ring-[#eaecf0]'}`} aria-label={`Icon ${i}`}>{i}</button>)}</div>
          <input value={blurb} onChange={(e) => setBlurb(e.target.value)} maxLength={160} placeholder="One line members see under the name" aria-label="Short description" className={input} />
        </div>
        {d !== 'TRAVEL' ? (
          <Field label="Listed under" hint={`Listings appear in Explore › ${d === 'EVENT' ? 'Events' : 'Activities'} in this category.`}>
            <SearchSelect ariaLabel="Category" placeholder="Choose a category…" value={categoryId} options={cats} onChange={setCategoryId} />
          </Field>
        ) : (
          <div className="grid gap-2">
            <p className={`text-[0.85rem] font-semibold ${INK}`}>Trip type</p>
            <div className="flex flex-wrap gap-2">{[['GROUP', 'Group'], ['SAFARI', 'Safari'], ['BEACH', 'Beach'], ['ADVENTURE', 'Adventure'], ['CULTURAL', 'Cultural'], ['INTERNATIONAL', 'International']].map(([k, l]) => <button key={k} type="button" onClick={() => setTripType(k)} className={pill(tripType === k)}>{l}</button>)}</div>
          </div>
        )}
        <div className="grid gap-2">
          <p className={`text-[0.85rem] font-semibold ${INK}`}>Start from questions for</p>
          <div className="flex flex-wrap gap-2">
            <button type="button" onClick={() => setModule('')} className={pill(module === '')}>None</button>
            {Object.keys(config.modules).map((m) => <button key={m} type="button" onClick={() => setModule(m)} className={pill(module === m)}>{MODULE_LABEL[m] ?? m}</button>)}
          </div>
          <p className="text-[0.78rem] text-[#667085]">You can change the questions after adding it.</p>
        </div>
      </div>
    </Sheet>
  );
}
