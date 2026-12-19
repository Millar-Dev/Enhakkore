'use client';

import { useEffect, useMemo, useState } from 'react';
import { MODERATION_CATEGORIES, MODERATION_LANGUAGES, MODERATION_MATCH_TYPES } from '@enhakkore/shared';
import { Sheet, input, textarea } from '@/components/ui/canvas';
import { askConfirm } from '@/components/ui/AskSheet';
import { ApiError, api } from '@/lib/api';
import { fail } from '@/components/admin/kit';
import { Count, Locked, Marked, Skeleton, WORD_FILTER_ROLE_NOTE, chip, forget, useLive, type TermView, type TermsPage } from './common';

const LANG_LABEL: Record<string, string> = Object.fromEntries(MODERATION_LANGUAGES.map((l) => [l.key, l.label]));
const MATCH_LABEL: Record<string, string> = Object.fromEntries(MODERATION_MATCH_TYPES.map((m) => [m.key, m.label]));

/** The flagged-word library: search, filter, add, edit, switch off, remove. Managed here, never in code. */
export function WordLibrary({ canManageHint, toast, onChanged }: { canManageHint: boolean; toast: (text: string, tone?: 'ok' | 'bad') => void; onChanged: () => void }) {
  const [typed, setTyped] = useState('');
  const [q, setQ] = useState('');
  const [category, setCategory] = useState('');
  const [language, setLanguage] = useState('');
  const [status, setStatus] = useState<'all' | 'enabled' | 'disabled'>('all');
  const [page, setPage] = useState(1);
  const [editing, setEditing] = useState<TermView | 'new' | null>(null);

  useEffect(() => { const t = setTimeout(() => setQ(typed.trim()), 250); return () => clearTimeout(t); }, [typed]);
  useEffect(() => setPage(1), [q, category, language, status]);

  const path = useMemo(() => {
    const p = new URLSearchParams({ status, page: String(page), limit: '50', sort: 'az' });
    if (q) p.set('q', q);
    if (category) p.set('category', category);
    if (language) p.set('language', language);
    return `/cc/content-moderation/terms?${p}`;
  }, [q, category, language, status, page]);
  const list = useLive<TermsPage>(path);
  const data = list.data;
  const canManage = data?.canManage ?? canManageHint;

  const changed = async () => {
    forget('/cc/content-moderation/terms');
    forget('/cc/content-moderation/history');
    await list.reload();
    onChanged();
  };

  const flip = async (t: TermView) => {
    if (!data) return;
    list.setData({ ...data, items: data.items.map((x) => (x.id === t.id ? { ...x, enabled: !t.enabled } : x)) });
    try {
      await api.patch(`/cc/content-moderation/terms/${t.id}`, { enabled: !t.enabled, updatedAt: t.updatedAt });
      toast(`“${t.term}” switched ${t.enabled ? 'off' : 'on'}.`);
    } catch (e) {
      toast(fail(e), 'bad');
    }
    void changed();
  };

  const remove = async (t: TermView) => {
    if (!(await askConfirm(`Remove “${t.term}” from the library? Posts already held stay held. This is recorded in the history.`))) return;
    try {
      await api.delete(`/cc/content-moderation/terms/${t.id}`);
      toast(`“${t.term}” removed.`);
    } catch (e) {
      toast(fail(e), 'bad');
    }
    void changed();
  };

  const counts = data?.counts;
  const filtered = !!(q || category || language || status !== 'all');

  return (
    <div className="grid gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-[0.88rem] text-[#5d6474]">{counts ? <><b className="text-[#0b0e16]">{counts.total}</b> words · {counts.enabled} on · {counts.disabled} off</> : ' '}</p>
        {canManage ? (
          <button type="button" onClick={() => setEditing('new')} className="inline-flex h-11 items-center gap-2 rounded-full bg-[#111521] px-5 text-[0.9rem] font-bold text-white shadow-lg active:scale-[0.98]" data-testid="word-add">＋ Add a word</button>
        ) : null}
      </div>
      {data && !canManage && <Locked testId="words-locked">You can see the library. {WORD_FILTER_ROLE_NOTE}</Locked>}

      <div className="grid gap-2.5 rounded-[1.25rem] bg-white p-3 ring-1 ring-black/5 md:p-4">
        <input value={typed} onChange={(e) => setTyped(e.target.value)} placeholder="Search words" className={input} aria-label="Search words" data-testid="word-search" />
        <div className="no-scrollbar -mx-1 flex gap-2 overflow-x-auto px-1">
          <button type="button" onClick={() => setCategory('')} className={chip(!category)}>All categories</button>
          {MODERATION_CATEGORIES.map((c) => {
            const n = counts?.byCategory.find((b) => b.key === c.key)?.total ?? 0;
            return <button key={c.key} type="button" onClick={() => setCategory(category === c.key ? '' : c.key)} className={chip(category === c.key)}>{c.label} <Count n={n} on={category === c.key} /></button>;
          })}
        </div>
        <div className="flex flex-wrap gap-2">
          {(['all', 'enabled', 'disabled'] as const).map((s) => <button key={s} type="button" onClick={() => setStatus(s)} className={chip(status === s)}>{s === 'all' ? 'On and off' : s === 'enabled' ? 'On' : 'Off'}</button>)}
          <span className="mx-1 w-px self-stretch bg-[#ece7de]" aria-hidden />
          <button type="button" onClick={() => setLanguage('')} className={chip(!language)}>Any language</button>
          {MODERATION_LANGUAGES.filter((l) => l.key !== 'BOTH').map((l) => <button key={l.key} type="button" onClick={() => setLanguage(language === l.key ? '' : l.key)} className={chip(language === l.key)}>{l.label}</button>)}
        </div>
      </div>

      {!data ? (
        <Skeleton rows={4} />
      ) : data.items.length === 0 ? (
        <div className="grid place-items-center rounded-[1.25rem] bg-white px-6 py-12 text-center ring-1 ring-black/5" data-testid="words-empty">
          <span className="text-4xl" aria-hidden>📖</span>
          <p className="mt-3 font-bold text-[#0b0e16]">{filtered ? 'No words match' : 'The word library is empty'}</p>
          <p className="mt-1 max-w-md text-[0.85rem] text-[#5d6474]">{filtered ? 'Try another filter.' : 'No post can be held until words are added here. The prepared starter list has not been loaded; it is waiting for review with a trusted Swahili speaker.'}</p>
        </div>
      ) : (
        <ul className="grid gap-2" data-testid="word-list">
          {data.items.map((t) => (
            <li key={t.id} className={`flex flex-wrap items-center gap-3 rounded-2xl bg-white p-3.5 ring-1 ring-black/5 ${t.enabled ? '' : 'opacity-70'}`} data-testid="word-row">
              <div className="min-w-0 flex-1">
                <p className="text-[0.95rem] font-bold text-[#0b0e16]">{t.term}</p>
                <p className="mt-0.5 flex flex-wrap gap-1.5 text-[0.72rem]">
                  <span className="rounded-full bg-[#fbf6ec] px-2 py-0.5 font-bold text-[#8a6630]">{t.categoryLabel}</span>
                  <span className="rounded-full bg-[#f4efe6] px-2 py-0.5 font-semibold text-[#5d6474]">{LANG_LABEL[t.language]}</span>
                  <span className="rounded-full bg-[#f4efe6] px-2 py-0.5 font-semibold text-[#5d6474]">{MATCH_LABEL[t.matchType]}</span>
                </p>
              </div>
              <button type="button" role="switch" aria-checked={t.enabled} aria-label={`${t.term} ${t.enabled ? 'on' : 'off'}`} disabled={!canManage} onClick={() => void flip(t)} className="disabled:cursor-not-allowed">
                <span className={`relative block h-7 w-12 rounded-full transition ${t.enabled ? 'bg-[#111521]' : 'bg-[#d8d0c2]'}`}><span className={`absolute top-0.5 h-6 w-6 rounded-full bg-white shadow transition-all ${t.enabled ? 'left-[1.4rem]' : 'left-0.5'}`} /></span>
              </button>
              {canManage && (
                <span className="flex gap-1">
                  <button type="button" onClick={() => setEditing(t)} className="h-9 rounded-full bg-[#f4efe6] px-3 text-[0.8rem] font-semibold text-[#232838]">Edit</button>
                  <button type="button" onClick={() => void remove(t)} className="h-9 rounded-full px-3 text-[0.8rem] font-semibold text-[#b42318] hover:bg-[#fde8e4]">Remove</button>
                </span>
              )}
            </li>
          ))}
        </ul>
      )}
      {data && data.pages > 1 && (
        <div className="flex items-center justify-center gap-3 text-[0.85rem]">
          <button type="button" disabled={page <= 1} onClick={() => setPage(page - 1)} className="h-10 rounded-full bg-white px-4 font-semibold ring-1 ring-[#e9e4da] disabled:opacity-40">← Previous</button>
          <span className="text-[#5d6474]">Page {data.page} of {data.pages}</span>
          <button type="button" disabled={page >= data.pages} onClick={() => setPage(page + 1)} className="h-10 rounded-full bg-white px-4 font-semibold ring-1 ring-[#e9e4da] disabled:opacity-40">Next →</button>
        </div>
      )}

      {editing && (
        <WordSheet
          term={editing === 'new' ? null : editing}
          onClose={() => setEditing(null)}
          onSaved={(msg) => { setEditing(null); toast(msg); void changed(); }}
        />
      )}
    </div>
  );
}

function WordSheet({ term, onClose, onSaved }: { term: TermView | null; onClose: () => void; onSaved: (msg: string) => void }) {
  const [text, setText] = useState(term?.term ?? '');
  const [category, setCategory] = useState(term?.category ?? '');
  const [language, setLanguage] = useState<string>(term?.language ?? 'BOTH');
  const [matchType, setMatchType] = useState<string>(term?.matchType ?? 'WORD');
  const [enabled, setEnabled] = useState(term?.enabled ?? true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const ready = text.trim().length > 0 && !!category;

  const save = async () => {
    if (!ready || busy) return;
    setBusy(true);
    setError(null);
    try {
      if (term) {
        await api.patch(`/cc/content-moderation/terms/${term.id}`, { term: text, category, language, matchType, enabled, updatedAt: term.updatedAt });
        onSaved(`“${text.trim()}” saved.`);
      } else {
        await api.post('/cc/content-moderation/terms', { term: text, category, language, matchType, enabled });
        onSaved(`“${text.trim()}” added to the library.`);
      }
    } catch (e) {
      setError(e instanceof ApiError ? e.fields.term ?? e.message : fail(e));
      setBusy(false);
    }
  };

  return (
    <Sheet
      title={term ? 'Edit word' : 'Add a word'}
      onClose={onClose}
      footer={<button type="button" disabled={!ready || busy} onClick={() => void save()} className="h-12 w-full rounded-full bg-[#111521] text-[0.95rem] font-bold text-white disabled:opacity-40" data-testid="word-save">{busy ? 'Saving…' : term ? 'Save' : 'Add to library'}</button>}
    >
      <div className="grid gap-5">
        <div>
          <input value={text} onChange={(e) => setText(e.target.value)} maxLength={100} placeholder="Word or phrase" className={`${input} h-14 text-[1.1rem] font-semibold`} aria-label="Word or phrase" data-testid="word-text" autoFocus />
          <p className="mt-1.5 text-[0.75rem] text-[#5d6474]">Spelling tricks like “i.d.i.o.t” or “1d10t” are caught automatically.</p>
        </div>
        <div>
          <p className="mb-2 text-[0.85rem] font-semibold text-[#0b0e16]">Category</p>
          <div className="flex flex-wrap gap-2" role="radiogroup" aria-label="Category">
            {MODERATION_CATEGORIES.map((c) => <button key={c.key} type="button" role="radio" aria-checked={category === c.key} onClick={() => setCategory(c.key)} className={chip(category === c.key)} data-testid={`word-category-${c.key}`}>{c.label}</button>)}
          </div>
        </div>
        <div>
          <p className="mb-2 text-[0.85rem] font-semibold text-[#0b0e16]">Language</p>
          <div className="flex rounded-full bg-[#f4efe6] p-1" role="radiogroup" aria-label="Language">
            {MODERATION_LANGUAGES.map((l) => <button key={l.key} type="button" role="radio" aria-checked={language === l.key} onClick={() => setLanguage(l.key)} className={`h-10 flex-1 rounded-full text-[0.82rem] font-semibold transition ${language === l.key ? 'bg-white text-[#0b0e16] shadow-sm' : 'text-[#5d6474]'}`}>{l.label}</button>)}
          </div>
        </div>
        <div>
          <p className="mb-2 text-[0.85rem] font-semibold text-[#0b0e16]">How it matches</p>
          <div className="grid gap-2" role="radiogroup" aria-label="How it matches">
            {MODERATION_MATCH_TYPES.map((m) => (
              <button key={m.key} type="button" role="radio" aria-checked={matchType === m.key} onClick={() => setMatchType(m.key)} className={`rounded-2xl p-3 text-left ring-1 transition ${matchType === m.key ? 'bg-[#111521] text-white ring-[#111521]' : 'bg-white ring-[#e9e4da] hover:ring-[#8d93a1]'}`}>
                <span className="block text-[0.88rem] font-bold">{m.label}</span>
                <span className={`block text-[0.75rem] ${matchType === m.key ? 'text-white/75' : 'text-[#5d6474]'}`}>{m.description}</span>
              </button>
            ))}
          </div>
        </div>
        <button type="button" role="switch" aria-checked={enabled} onClick={() => setEnabled(!enabled)} className="flex min-h-12 items-center gap-3 rounded-2xl bg-[#faf8f4] px-3.5 text-left">
          <span className="flex-1"><span className="block text-[0.9rem] font-semibold text-[#0b0e16]">Switched on</span><span className="block text-[0.75rem] text-[#5d6474]">Off keeps the word in the library without using it.</span></span>
          <span className={`relative h-7 w-12 rounded-full transition ${enabled ? 'bg-[#111521]' : 'bg-[#d8d0c2]'}`}><span className={`absolute top-0.5 h-6 w-6 rounded-full bg-white shadow transition-all ${enabled ? 'left-[1.4rem]' : 'left-0.5'}`} /></span>
        </button>
        {error && <p className="text-[0.84rem] font-semibold text-[#b42318]" role="alert" data-testid="word-error">{error}</p>}
      </div>
    </Sheet>
  );
}

interface TestResult {
  switchOn: boolean;
  flagged: boolean;
  wouldHold: boolean;
  verdict: string;
  matches: { term: string; category: string; categoryLabel: string; start: number; end: number; found: string }[];
  inactiveMatches: { term: string; categoryLabel: string; start: number; end: number; found: string; why: 'word_off' | 'category_off' }[];
  librarySize: number;
}

/** The test box: see what would happen to a post, without posting anything. Nothing is saved. */
export function TestBox() {
  const [text, setText] = useState('');
  const [result, setResult] = useState<TestResult | null>(null);
  const [checked, setChecked] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const run = async () => {
    if (!text.trim() || busy) return;
    setBusy(true);
    setError(null);
    try {
      setResult(await api.post<TestResult>('/cc/content-moderation/test', { text }));
      setChecked(text);
    } catch (e) { setError(fail(e)); }
    setBusy(false);
  };

  const tone = !result ? '' : result.wouldHold ? 'bg-[#fff4e0] text-[#8a5a00] ring-[#f3dcae]' : result.flagged ? 'bg-[#f0eeea] text-[#3d4250] ring-[#e1ddd5]' : 'bg-[#e6f4ec] text-[#1f6f4a] ring-[#c7e6d3]';

  return (
    <div className="grid gap-4 lg:grid-cols-2">
      <section className="rounded-[1.25rem] bg-white p-4 ring-1 ring-black/5 md:p-5">
        <h2 className="text-[1rem] font-extrabold text-[#0b0e16]">Try a sentence</h2>
        <p className="mt-1 text-[0.84rem] text-[#5d6474]">Checked exactly as a new post would be. Nothing is posted, saved or logged.</p>
        <textarea value={text} onChange={(e) => setText(e.target.value)} maxLength={5000} placeholder="Type or paste a post…" className={`${textarea} mt-3 min-h-[8rem]`} aria-label="Sentence to test" data-testid="test-text" />
        <button type="button" disabled={!text.trim() || busy} onClick={() => void run()} className="mt-3 h-12 w-full rounded-full bg-[#111521] text-[0.95rem] font-bold text-white disabled:opacity-40" data-testid="test-run">{busy ? 'Checking…' : 'Check'}</button>
        {error && <p className="mt-2 text-[0.84rem] font-semibold text-[#b42318]" role="alert">{error}</p>}
      </section>
      <section className="rounded-[1.25rem] bg-white p-4 ring-1 ring-black/5 md:p-5" aria-live="polite">
        {!result ? (
          <p className="grid h-full min-h-[10rem] place-items-center text-center text-[0.88rem] text-[#8d93a1]">The result appears here.</p>
        ) : (
          <div className="grid gap-3" data-testid="test-result">
            <p className={`rounded-2xl p-3 text-[0.9rem] font-bold ring-1 ${tone}`}>{result.wouldHold ? '⏳ ' : result.flagged ? '⚪ ' : '✅ '}{result.verdict}</p>
            <p className="rounded-2xl bg-[#faf8f4] p-3 text-[0.92rem] leading-relaxed text-[#0b0e16]">
              <Marked text={checked} ranges={result.matches.map((m) => ({ start: m.start, end: m.end, label: m.categoryLabel }))} />
            </p>
            {result.matches.length > 0 && (
              <ul className="grid gap-1.5">
                {result.matches.map((m, i) => <li key={i} className="text-[0.82rem]"><b className="text-[#9f1d10]">“{m.found}”</b> → {m.term} · <span className="text-[#8a6630]">{m.categoryLabel}</span></li>)}
              </ul>
            )}
            {result.inactiveMatches.length > 0 && (
              <div className="rounded-2xl bg-[#f4efe6] p-3 text-[0.8rem] text-[#5d6474]">
                <p className="font-bold text-[#3d4250]">Would also match, but switched off:</p>
                {result.inactiveMatches.map((m, i) => <p key={i}>“{m.found}” → {m.term} ({m.why === 'word_off' ? 'word is off' : `${m.categoryLabel} is off`})</p>)}
              </div>
            )}
            {result.librarySize === 0 && <p className="text-[0.8rem] text-[#8d93a1]">The library is empty, so nothing can match yet.</p>}
          </div>
        )}
      </section>
    </div>
  );
}
