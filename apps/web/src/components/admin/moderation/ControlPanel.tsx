'use client';

import { useState } from 'react';
import { Sheet, textarea } from '@/components/ui/canvas';
import { ApiError, api } from '@/lib/api';
import { fail } from '@/components/admin/kit';
import { Locked, WORD_FILTER_ROLE_NOTE, forget, when, type Settings, type TermsPage } from './common';

interface Access { canView: boolean; canDecide: boolean; canManage: boolean; roleName: string }

const REASONS_ON = ['Launch: moderation is ready', 'Word list reviewed and approved', 'Testing with the team'];
const REASONS_OFF = ['Pausing to review the word list', 'Too many posts held by mistake', 'Testing finished'];

/**
 * The master switch, the six category switches and who can do what.
 * Everything here is checked again by the API; the screen only explains.
 */
export function ControlPanel({
  settings,
  terms,
  access,
  onSettings,
  onOpenQueue,
  onOpenWords,
  toast,
}: {
  settings: Settings | null;
  terms: TermsPage | null;
  access: Access;
  onSettings: (s: Settings) => void;
  onOpenQueue: () => void;
  onOpenWords: () => void;
  toast: (text: string, tone?: 'ok' | 'bad') => void;
}) {
  const [asking, setAsking] = useState<null | boolean>(null);
  const [busyCategory, setBusyCategory] = useState<string | null>(null);
  const canManage = settings?.canManage ?? access.canManage;
  const enabledWords = terms?.counts.enabled ?? null;

  const flipCategory = async (key: string, on: boolean) => {
    if (!settings || !canManage) return;
    setBusyCategory(key);
    const before = settings;
    onSettings({ ...settings, categories: settings.categories.map((c) => (c.key === key ? { ...c, enabled: on } : c)) });
    try {
      const next = await api.put<Settings>('/cc/content-moderation/categories', { categories: { [key]: on }, version: before.version });
      onSettings(next);
      forget('/cc/content-moderation/history');
      toast(`${before.categories.find((c) => c.key === key)?.label ?? 'Category'} turned ${on ? 'on' : 'off'}.`);
    } catch (e) {
      onSettings(before);
      toast(fail(e), 'bad');
      if (e instanceof ApiError && e.code === 'stale_settings') void reloadSettings(onSettings);
    } finally {
      setBusyCategory(null);
    }
  };

  return (
    <div className="grid gap-5 lg:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)]">
      <div className="grid gap-5">
        <SwitchCard settings={settings} canManage={canManage} enabledWords={enabledWords} onAsk={setAsking} onOpenQueue={onOpenQueue} />

        <section className="rounded-[1.25rem] bg-white p-4 shadow-[0_6px_20px_-14px_rgba(0,0,0,0.35)] ring-1 ring-black/5 md:p-6" aria-label="Categories">
          <div className="mb-1 flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-[1.05rem] font-extrabold tracking-tight text-[#0b0e16]">Categories</h2>
            {settings?.lastCategoryChange && <span className="text-[0.75rem] text-[#5d6474]">Last change {when(settings.lastCategoryChange.at)} by {settings.lastCategoryChange.by?.name ?? 'System'}</span>}
          </div>
          <p className="mb-4 text-[0.85rem] text-[#5d6474]">Only words in categories that are on can hold a post. A category that is off is skipped, even when the master switch is on.</p>
          <div className="grid gap-2.5 sm:grid-cols-2">
            {(settings?.categories ?? []).map((c) => {
              const count = terms?.counts.byCategory.find((b) => b.key === c.key);
              return (
                <button
                  key={c.key}
                  type="button"
                  role="switch"
                  aria-checked={c.enabled}
                  aria-label={c.label}
                  disabled={!canManage || busyCategory === c.key}
                  onClick={() => void flipCategory(c.key, !c.enabled)}
                  data-testid={`category-${c.key}`}
                  className={`group flex min-h-[4.5rem] items-center gap-3 rounded-2xl p-3.5 text-left ring-1 transition active:scale-[0.99] disabled:cursor-not-allowed ${c.enabled ? 'bg-[#fbf6ec] ring-[#e8d6b3]' : 'bg-[#faf8f4] ring-[#ece7de]'} ${canManage ? 'hover:ring-[#c9a66b]' : ''}`}
                >
                  <span className="min-w-0 flex-1">
                    <span className="block text-[0.9rem] font-bold text-[#0b0e16]">{c.label}</span>
                    <span className="block text-[0.75rem] text-[#5d6474]">{count && count.total > 0 ? `${count.enabled} of ${count.total} word${count.total === 1 ? '' : 's'} on` : 'No words yet'}</span>
                  </span>
                  {!canManage && <span aria-hidden className="text-[0.8rem]" title="Locked for your role">🔒</span>}
                  <span className={`relative h-7 w-12 shrink-0 rounded-full transition ${c.enabled ? (canManage ? 'bg-[#111521]' : 'bg-[#9aa0ad]') : 'bg-[#d8d0c2]'} ${canManage ? '' : 'opacity-60'}`} aria-hidden>
                    <span className={`absolute top-0.5 h-6 w-6 rounded-full bg-white shadow transition-all ${c.enabled ? 'left-[1.4rem]' : 'left-0.5'}`} />
                  </span>
                </button>
              );
            })}
          </div>
          {!canManage && <div className="mt-3"><Locked testId="categories-locked">{WORD_FILTER_ROLE_NOTE}</Locked></div>}
        </section>
      </div>

      <div className="grid content-start gap-5">
        <AccessCard access={{ ...access, canManage }} />
        <section className="rounded-[1.25rem] bg-white p-4 shadow-[0_6px_20px_-14px_rgba(0,0,0,0.35)] ring-1 ring-black/5 md:p-5" aria-label="Word library">
          <h2 className="text-[1rem] font-extrabold text-[#0b0e16]">Word library</h2>
          {terms ? (
            terms.counts.total === 0 ? (
              <p className="mt-1.5 text-[0.85rem] text-[#5d6474]" data-testid="library-empty-note">The library is empty, so no post can be held yet. The prepared starter list is <b>not loaded</b>; it is waiting for review with a trusted Swahili speaker.</p>
            ) : (
              <p className="mt-1.5 text-[0.85rem] text-[#5d6474]"><b className="text-[#0b0e16]">{terms.counts.enabled}</b> word{terms.counts.enabled === 1 ? '' : 's'} on, {terms.counts.disabled} off.</p>
            )
          ) : (
            <p className="mt-1.5 h-4 w-40 animate-pulse rounded bg-[#f4efe6]" />
          )}
          <button type="button" onClick={onOpenWords} className="mt-3 inline-flex min-h-10 items-center rounded-full bg-[#f4efe6] px-4 text-[0.85rem] font-bold text-[#232838] hover:bg-[#e9e4da]">Open the word library →</button>
        </section>
        <section className="rounded-[1.25rem] bg-[#fbf6ec] p-4 text-[0.82rem] leading-relaxed text-[#5b4a2e] ring-1 ring-[#efe2c6] md:p-5">
          <p className="font-bold text-[#3d2f17]">What this covers</p>
          <p className="mt-1">Community and study-group announcements, activity recaps, recap comments, trip reviews and group resources. Personal messages, group chats and community chat are <b>not</b> checked by this filter. Reporting and the existing review tools keep working whether the switch is on or off.</p>
        </section>
      </div>

      {asking !== null && settings && (
        <SwitchSheet
          turnOn={asking}
          settings={settings}
          enabledWords={enabledWords}
          onClose={() => setAsking(null)}
          onDone={(next) => {
            onSettings(next);
            forget('/cc/content-moderation/history');
            setAsking(null);
            toast(next.enabled ? 'Moderation is ON. New posts are now checked.' : 'Moderation is OFF. Held posts stay held until someone decides them.');
          }}
          onStale={() => { setAsking(null); void reloadSettings(onSettings); }}
          toast={toast}
        />
      )}
    </div>
  );
}

async function reloadSettings(onSettings: (s: Settings) => void) {
  try { onSettings(await api.get<Settings>('/cc/content-moderation/settings')); } catch { /* the page shows the error on its next load */ }
}

function SwitchCard({ settings, canManage, enabledWords, onAsk, onOpenQueue }: { settings: Settings | null; canManage: boolean; enabledWords: number | null; onAsk: (on: boolean) => void; onOpenQueue: () => void }) {
  if (!settings) return <div className="h-64 animate-pulse rounded-[1.5rem] bg-white ring-1 ring-black/5" aria-hidden />;
  const on = settings.enabled;
  const last = settings.lastSwitchChange;
  return (
    <section
      aria-label="Master switch"
      data-testid="master-switch-card"
      data-state={on ? 'on' : 'off'}
      className={`relative overflow-hidden rounded-[1.5rem] p-5 text-white shadow-[0_18px_40px_-22px_rgba(0,0,0,0.6)] md:p-7 ${on ? 'bg-[radial-gradient(120%_140%_at_100%_0%,#1f6f4a_0%,#0f3b2a_45%,#0b0e16_100%)]' : 'bg-[radial-gradient(120%_140%_at_100%_0%,#3a3f4d_0%,#1b1f2b_55%,#0b0e16_100%)]'}`}
    >
      <div className="pointer-events-none absolute -right-16 -top-16 h-56 w-56 rounded-full bg-white/5 blur-2xl" aria-hidden />
      <p className="text-[0.72rem] font-extrabold uppercase tracking-[0.16em] text-white/60">Abusive-word moderation</p>
      <div className="mt-2 flex flex-wrap items-center gap-4">
        <span className="relative flex h-4 w-4" aria-hidden>
          {on && <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-[#4ade80] opacity-60" />}
          <span className={`relative inline-flex h-4 w-4 rounded-full ${on ? 'bg-[#4ade80]' : 'bg-[#8d93a1]'}`} />
        </span>
        <h2 className="text-[2.2rem] font-extrabold leading-none tracking-tight md:text-[2.8rem]" data-testid="switch-state">{on ? 'ON' : 'OFF'}</h2>
        <span className="rounded-full bg-white/10 px-3 py-1 text-[0.78rem] font-semibold text-white/85 ring-1 ring-white/15">{on ? 'Checking new posts' : 'Not checking new posts'}</span>
      </div>
      <p className="mt-3 max-w-xl text-[0.9rem] leading-relaxed text-white/80" data-testid="switch-notice">{settings.notice}</p>
      {on && enabledWords === 0 && <p className="mt-3 rounded-xl bg-[#fbbf24]/15 px-3 py-2 text-[0.82rem] font-semibold text-[#fde68a] ring-1 ring-[#fbbf24]/30">The word library has no words switched on, so nothing will be held.</p>}

      <div className="mt-5 flex flex-wrap items-center gap-3">
        {canManage ? (
          <button
            type="button"
            onClick={() => onAsk(!on)}
            data-testid="switch-toggle"
            className={`inline-flex h-12 items-center gap-2 rounded-full px-6 text-[0.95rem] font-bold shadow-lg transition active:scale-[0.98] ${on ? 'bg-white text-[#0b0e16] hover:bg-[#f4efe6]' : 'bg-[#d4b07a] text-[#0b0e16] hover:bg-[#e0c08f]'}`}
          >
            <span aria-hidden>{on ? '⏸' : '▶'}</span>
            {on ? 'Turn moderation off' : 'Turn moderation on'}
          </button>
        ) : (
          <span className="inline-flex min-h-12 items-center gap-2 rounded-full bg-white/10 px-4 text-[0.85rem] font-semibold text-white/80 ring-1 ring-white/15" data-testid="switch-locked">🔒 {WORD_FILTER_ROLE_NOTE}</span>
        )}
        <button type="button" onClick={onOpenQueue} className="inline-flex h-12 items-center gap-2 rounded-full bg-white/10 px-5 text-[0.9rem] font-semibold text-white ring-1 ring-white/20 hover:bg-white/15" data-testid="pending-link">
          ⏳ {settings.pendingHolds} waiting for review
        </button>
      </div>

      <p className="mt-4 text-[0.75rem] text-white/55" data-testid="switch-last-change">
        {last ? <>Last turned {on ? 'on' : 'off'} {when(last.at)} by {last.by?.name ?? 'System'}{last.reason ? <> — “{last.reason}”</> : null}</> : 'Never switched on. It starts OFF.'}
      </p>
    </section>
  );
}

function SwitchSheet({ turnOn, settings, enabledWords, onClose, onDone, onStale, toast }: {
  turnOn: boolean;
  settings: Settings;
  enabledWords: number | null;
  onClose: () => void;
  onDone: (s: Settings) => void;
  onStale: () => void;
  toast: (text: string, tone?: 'ok' | 'bad') => void;
}) {
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const ok = reason.trim().length >= 3;

  const confirm = async () => {
    if (!ok || busy) return;
    setBusy(true);
    setError(null);
    try {
      // A recent sign-in is required: if needed, "Confirm it's you" appears and the change continues by itself.
      const next = await api.put<Settings>('/cc/content-moderation/switch', { enabled: turnOn, reason: reason.trim(), version: settings.version });
      onDone(next);
    } catch (e) {
      if (e instanceof ApiError && e.code === 'stale_settings') { toast(e.message, 'bad'); onStale(); return; }
      setError(fail(e));
      setBusy(false);
    }
  };

  const points = turnOn
    ? [
        ['🔎', 'New announcements, recaps, recap comments, trip reviews and group resources are checked against the words that are on.'],
        ['✅', 'Clean posts publish at once, exactly as now.'],
        ['⏳', 'Posts with a listed word wait here for a moderator. Nothing is deleted.'],
        ['💬', 'Personal messages, group chats and community chat are not affected.'],
      ]
    : [
        ['📝', 'New posts publish normally without the word check.'],
        ['🛑', `The ${settings.pendingHolds} post${settings.pendingHolds === 1 ? '' : 's'} already waiting ${settings.pendingHolds === 1 ? 'stays' : 'stay'} waiting. Nothing is published automatically.`],
        ['🚩', 'Reporting and the existing review tools keep working.'],
      ];

  return (
    <Sheet
      title={turnOn ? 'Turn moderation on?' : 'Turn moderation off?'}
      onClose={onClose}
      footer={
        <div className="flex gap-2">
          <button type="button" onClick={onClose} className="h-12 flex-1 rounded-full bg-[#f4efe6] text-[0.95rem] font-semibold text-[#232838]">Cancel</button>
          <button type="button" disabled={!ok || busy} onClick={() => void confirm()} data-testid="switch-confirm" className={`h-12 flex-[1.4] rounded-full text-[0.95rem] font-bold text-white transition disabled:opacity-40 ${turnOn ? 'bg-[#1f6f4a]' : 'bg-[#111521]'}`}>
            {busy ? 'Saving…' : turnOn ? 'Turn on' : 'Turn off'}
          </button>
        </div>
      }
    >
      <ul className="grid gap-2.5">
        {points.map(([icon, text]) => (
          <li key={text} className="flex gap-3 rounded-2xl bg-[#faf8f4] p-3 text-[0.86rem] text-[#232838]"><span aria-hidden className="text-lg">{icon}</span><span>{text}</span></li>
        ))}
      </ul>
      {turnOn && enabledWords === 0 && <p className="mt-3 rounded-2xl bg-[#fff7e6] p-3 text-[0.84rem] font-semibold text-[#8a5a00]">The word library has no words switched on yet, so no post will be held until words are added.</p>}
      <p className="mt-5 text-[0.85rem] font-semibold text-[#0b0e16]">Why are you changing it?</p>
      <div className="mt-2 flex flex-wrap gap-2">
        {(turnOn ? REASONS_ON : REASONS_OFF).map((r) => (
          <button key={r} type="button" onClick={() => setReason(r)} className={`rounded-full px-3 py-1.5 text-[0.8rem] font-semibold ring-1 transition ${reason === r ? 'bg-[#111521] text-white ring-[#111521]' : 'bg-white text-[#232838] ring-[#e9e4da] hover:ring-[#8d93a1]'}`}>{r}</button>
        ))}
      </div>
      <textarea value={reason} onChange={(e) => setReason(e.target.value)} maxLength={500} placeholder="Or write your own reason (kept in the history)" className={`${textarea} mt-2`} data-testid="switch-reason" aria-label="Reason" />
      <p className="mt-2 text-[0.75rem] text-[#5d6474]">You may be asked to confirm it&apos;s you. The change and your reason are saved in the history.</p>
      {error && <p className="mt-2 text-[0.82rem] font-semibold text-[#b42318]" role="alert">{error}</p>}
    </Sheet>
  );
}

function AccessCard({ access }: { access: Access }) {
  const rows: [boolean, string, string][] = [
    [access.canView, 'See settings, held posts and history', 'Review queue: view'],
    [access.canDecide, 'Approve or reject held posts', 'Review queue: decide'],
    [access.canManage, 'Turn moderation on or off, change categories and words', 'Word filter (Owner, Super Administrator or a role that names it)'],
  ];
  return (
    <section className="rounded-[1.25rem] bg-white p-4 shadow-[0_6px_20px_-14px_rgba(0,0,0,0.35)] ring-1 ring-black/5 md:p-5" aria-label="Your access" data-testid="access-card">
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-[1rem] font-extrabold text-[#0b0e16]">Your access</h2>
        <span className="rounded-full bg-[#fbf6ec] px-2.5 py-1 text-[0.72rem] font-bold text-[#8a6630]">{access.roleName}</span>
      </div>
      <ul className="mt-3 grid gap-2">
        {rows.map(([yes, what, perm]) => (
          <li key={what} className="flex items-start gap-3" data-testid={`access-${yes ? 'yes' : 'no'}`}>
            <span className={`mt-0.5 grid h-6 w-6 shrink-0 place-items-center rounded-full text-[0.75rem] font-bold ${yes ? 'bg-[#e6f4ec] text-[#1f6f4a]' : 'bg-[#f4efe6] text-[#8d93a1]'}`} aria-hidden>{yes ? '✓' : '🔒'}</span>
            <span className="min-w-0">
              <span className={`block text-[0.86rem] font-semibold ${yes ? 'text-[#0b0e16]' : 'text-[#8d93a1]'}`}>{what}<span className="sr-only">{yes ? ' — allowed' : ' — not allowed'}</span></span>
              <span className="block text-[0.72rem] text-[#8d93a1]">{perm}</span>
            </span>
          </li>
        ))}
      </ul>
      <p className="mt-3 text-[0.72rem] text-[#8d93a1]">Every action is checked again by the server. The owner can change roles in Team &amp; roles.</p>
    </section>
  );
}
