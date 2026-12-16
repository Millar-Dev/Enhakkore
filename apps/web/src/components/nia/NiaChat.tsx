'use client';

import { askConfirm, askText } from '@/components/ui/AskSheet';
import Link from 'next/link';
import { useCallback, useEffect, useRef, useState } from 'react';
import { ApiError, api } from '@/lib/api';
import { useSession } from '@/lib/session';
import { NiaOrb } from './NiaOrb';

interface Result { type: string; id: string; title: string; subtitle: string | null; link: string; image: string | null; action?: { kind: 'SAVE' | 'JOIN_GROUP'; itemType?: string; itemId?: string; slug?: string; label: string } | null }
interface Turn { role: 'USER' | 'NIA'; content: string; results?: Result[]; guide?: { title: string; link: string; help: string }[] }
interface Config { enabled: boolean; text: boolean; voice: boolean; aiConnected: boolean; history: boolean; dailyLimit: number; usedToday: number; categories: { key: string; label: string }[] }
interface ConversationRow { id: string; title: string; updatedAt: string }

type SpeechRecognitionLike = { lang: string; interimResults: boolean; onresult: (event: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void; onend: () => void; onerror: (event?: { error?: string }) => void; start: () => void; stop: () => void };

const SUGGESTIONS = ['Find a study group for anatomy', 'Football communities in Dar es Salaam', 'Upcoming gaming tournaments', 'Where do I see my trip payments?', 'Places to eat near the beach'];

/**
 * Nia — the member assistant. Answers come from real Enhakkore records. Any
 * action (save, join) is offered as a button the member presses; Nia never
 * acts on her own. Voice uses the browser's own speech features when the
 * team has voice switched on and the browser supports it.
 */
export function NiaChat({ variant = 'page', onClose, onMove }: { variant?: 'page' | 'panel'; onClose?: () => void; onMove?: (side: 'left' | 'right' | 'reset') => void } = {}) {
  const { status } = useSession();
  const panel = variant === 'panel';
  const [heard, setHeard] = useState<string | null>(null);
  const [showMenu, setShowMenu] = useState(false);
  const [config, setConfig] = useState<Config | null>(null);
  const [conversations, setConversations] = useState<ConversationRow[]>([]);
  const [current, setCurrent] = useState<string | null>(null);
  const [turns, setTurns] = useState<Turn[]>([]);
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [speaking, setSpeaking] = useState(false);
  const [listening, setListening] = useState(false);
  const [speakReplies, setSpeakReplies] = useState(false);
  const [showHistory, setShowHistory] = useState(false);
  const end = useRef<HTMLDivElement>(null);
  const recognition = useRef<SpeechRecognitionLike | null>(null);

  const loadConfig = useCallback(() => api.get<Config>('/nia/config').then(setConfig).catch(() => setConfig(null)), []);
  const loadConversations = useCallback(() => api.get<{ items: ConversationRow[] }>('/nia/conversations').then((d) => setConversations(d.items)).catch(() => setConversations([])), []);
  useEffect(() => {
    void loadConfig();
    if (status === 'authenticated') void loadConversations();
  }, [status, loadConfig, loadConversations]);
  useEffect(() => {
    end.current?.scrollIntoView({ block: 'end' });
  }, [turns.length, busy]);

  const voiceSupported = typeof window !== 'undefined' && 'speechSynthesis' in window;
  const listenSupported = typeof window !== 'undefined' && !!((window as unknown as { SpeechRecognition?: unknown; webkitSpeechRecognition?: unknown }).SpeechRecognition || (window as unknown as { webkitSpeechRecognition?: unknown }).webkitSpeechRecognition);

  function speak(content: string) {
    if (!voiceSupported || !config?.voice) return;
    window.speechSynthesis.cancel();
    const utterance = new SpeechSynthesisUtterance(content.replace(/[*_#>`]/g, ''));
    // Prefer an English female voice where the device offers one.
    const voices = window.speechSynthesis.getVoices();
    const preferred = voices.find((v) => /en/i.test(v.lang) && /female|samantha|victoria|zira|susan|karen|moira|tessa|serena|google uk english female/i.test(v.name)) ?? voices.find((v) => /en/i.test(v.lang));
    if (preferred) utterance.voice = preferred;
    utterance.rate = 1;
    utterance.onstart = () => setSpeaking(true);
    utterance.onend = () => setSpeaking(false);
    window.speechSynthesis.speak(utterance);
  }

  function listen() {
    const Ctor = (window as unknown as { SpeechRecognition?: new () => SpeechRecognitionLike; webkitSpeechRecognition?: new () => SpeechRecognitionLike }).SpeechRecognition ?? (window as unknown as { webkitSpeechRecognition?: new () => SpeechRecognitionLike }).webkitSpeechRecognition;
    if (!Ctor) return;
    if (listening) {
      recognition.current?.stop();
      return;
    }
    const rec = new Ctor();
    rec.lang = 'en-GB';
    rec.interimResults = false;
    rec.onresult = (event) => {
      const words = event.results[0]?.[0]?.transcript ?? '';
      // The member reviews what was heard and sends it themselves.
      if (words) {
        setText(words);
        setHeard(words);
      }
    };
    rec.onend = () => setListening(false);
    rec.onerror = (event?: { error?: string }) => {
      setListening(false);
      const code = event?.error ?? '';
      setError(code === 'not-allowed' || code === 'service-not-allowed' ? 'Microphone permission was not given. Allow the microphone for this site in your browser settings, or type instead.' : code === 'no-speech' ? 'I did not hear anything. Tap the microphone and speak again.' : 'Voice input stopped. You can type your question instead.');
    };
    recognition.current = rec;
    setError(null);
    setHeard(null);
    try {
      rec.start();
      setListening(true);
    } catch {
      setError('Voice input could not start on this browser. Please type instead.');
    }
  }

  async function ask(message: string) {
    const question = message.trim();
    if (!question || busy) return;
    setBusy(true);
    setError(null);
    setTurns((list) => [...list, { role: 'USER', content: question }]);
    setText('');
    try {
      const recent = turns.slice(-8).map((turn) => ({ role: turn.role, content: turn.content.slice(0, 4000) }));
      const answer = await api.post<{ conversationId: string | null; reply: string; results: Result[]; guide: Turn['guide']; usedToday: number | null }>('/nia/ask', { message: question, conversationId: current, history: recent });
      setTurns((list) => [...list, { role: 'NIA', content: answer.reply, results: answer.results, guide: answer.guide }]);
      if (answer.conversationId && answer.conversationId !== current) {
        setCurrent(answer.conversationId);
        void loadConversations();
      }
      if (answer.usedToday !== null) setConfig((c) => (c ? { ...c, usedToday: answer.usedToday ?? c.usedToday } : c));
      setHeard(null);
      if (speakReplies) speak(answer.reply);
    } catch (caught) {
      setError(caught instanceof ApiError ? caught.message : 'Nia could not answer just now.');
      setTurns((list) => list.slice(0, -1));
      setText(question);
    } finally {
      setBusy(false);
    }
  }

  async function openConversation(id: string) {
    const data = await api.get<{ id: string; messages: { role: 'USER' | 'NIA'; content: string; results: Result[] }[] }>(`/nia/conversations/${id}`).catch(() => null);
    if (!data) return;
    setCurrent(id);
    setTurns(data.messages.map((m) => ({ role: m.role, content: m.content, results: m.results })));
    setShowHistory(false);
  }
  async function rename(id: string) {
    const title = (await askText('Name this conversation'));
    if (!title) return;
    await api.patch(`/nia/conversations/${id}`, { title }).catch(() => undefined);
    void loadConversations();
  }
  async function remove(id: string) {
    if (!(await askConfirm('Delete this conversation?'))) return;
    await api.delete(`/nia/conversations/${id}`).catch(() => undefined);
    if (current === id) {
      setCurrent(null);
      setTurns([]);
    }
    void loadConversations();
  }
  async function clearAll() {
    if (!(await askConfirm('Delete all your Nia history?'))) return;
    await api.delete('/nia/conversations').catch(() => undefined);
    setCurrent(null);
    setTurns([]);
    void loadConversations();
  }
  async function toggleHistory() {
    if (!config) return;
    const enabling = !config.history;
    const deleteExisting = !enabling && conversations.length > 0 && (await askConfirm('History will stop being saved. Also delete what is saved now?'));
    await api.put('/nia/history', { enabled: enabling, deleteExisting }).catch(() => undefined);
    void loadConfig();
    void loadConversations();
  }
  async function runAction(result: Result) {
    const action = result.action;
    if (!action) return;
    // Every action is the member's own choice, confirmed here, and done by the normal API with its own checks.
    if (status !== 'authenticated') {
      setError('Sign in to save or join — your choices are kept in your account.');
      return;
    }
    if (!(await askConfirm(`${action.label}: ${result.title}?`))) return;
    try {
      if (action.kind === 'SAVE') await api.post('/community/saved', { itemType: action.itemType, itemId: action.itemId });
      if (action.kind === 'JOIN_GROUP') {
        const joined = await api.post<{ joined?: boolean; chatId?: string | null; message?: string }>(`/community/groups/${action.slug}/join`, {});
        if (joined.joined && joined.chatId) return void (window.location.href = `/account/chats/${joined.chatId}`);
        setError(joined.joined ? 'You joined the group.' : joined.message ?? 'Request sent to the group admins.');
        return;
      }
      setError('Saved to your wishlist (press again on the item to remove it).');
    } catch (caught) {
      setError(caught instanceof ApiError ? caught.message : 'That did not work.');
    }
  }

  if (config && (!config.enabled || !config.text)) {
    return <div className={panel ? 'p-6 text-center' : 'shell max-w-xl py-12 text-center'}>{panel && onClose && <button type="button" onClick={onClose} className="float-right h-10 w-10 rounded-full text-white" aria-label="Close Nia">✕</button>}<NiaOrb size={80} className="mx-auto" /><h1 className={`mt-4 ${panel ? 'text-lg font-bold text-white' : 'text-h2'}`}>Nia is switched off at the moment.</h1><p className={`mt-2 ${panel ? 'text-white/70' : 'text-ink-muted'}`}>Use the search at the top of the site in the meantime.</p></div>;
  }

  const signedIn = status === 'authenticated';
  const left = config && signedIn ? Math.max(0, config.dailyLimit - config.usedToday) : null;
  const dark = panel;

  const messages = (
    <div className={`flex-1 space-y-4 overflow-y-auto overscroll-contain ${panel ? 'p-3' : 'p-4'}`} aria-live="polite">
      {turns.length === 0 && (
        <div className={panel ? 'py-2 text-center' : 'py-6 text-center'}>
          <NiaOrb size={panel ? 64 : 88} className="mx-auto" />
          <p className={`mt-3 font-semibold ${dark ? 'text-white' : ''}`}>Hello, I’m Nia. What are you looking for?</p>
          {!signedIn && <p className={`mt-1 text-xs ${dark ? 'text-white/60' : 'text-ink-muted'}`}>You can ask without signing in. Sign in to keep your history and ask about your own bookings.</p>}
          <div className="mt-3 flex flex-wrap justify-center gap-2">
            {SUGGESTIONS.slice(0, panel ? 3 : 5).map((s) => <button key={s} type="button" onClick={() => ask(s)} className={`min-h-10 max-w-full whitespace-normal rounded-full px-3 py-2 text-left text-sm ${dark ? 'border border-ds-primary/40 text-white hover:bg-white/10' : 'chip h-auto'}`}>{s}</button>)}
          </div>
        </div>
      )}
      {turns.map((turn, index) => (
        <div key={index} className={turn.role === 'USER' ? 'flex justify-end' : ''}>
          {turn.role === 'USER' ? (
            <p className={`max-w-[85%] break-words rounded-2xl px-4 py-2 ${dark ? 'bg-ds-primary text-ds-primary-ink' : 'bg-ds-ground text-white'}`}>{turn.content}</p>
          ) : (
            <div className="max-w-full">
              <div className="flex gap-2">
                <NiaOrb size={28} />
                <p className={`min-w-0 whitespace-pre-line break-words rounded-2xl px-4 py-2 ${dark ? 'bg-white/10 text-white' : 'bg-ds-surface-sunken text-ink'}`}>{turn.content}</p>
              </div>
              {turn.guide && turn.guide.length > 0 && (
                <ul className="ml-9 mt-2 grid gap-1">{turn.guide.map((g) => <li key={g.link}><Link href={g.link} onClick={onClose} className={`text-sm font-semibold underline ${dark ? 'text-ds-primary-strong' : 'text-acacia-700'}`}>{g.title} ›</Link></li>)}</ul>
              )}
              {turn.results && turn.results.length > 0 && (
                <ul className={`ml-9 mt-2 grid gap-2 ${panel ? '' : 'sm:grid-cols-2'}`}>
                  {turn.results.map((r) => (
                    <li key={`${r.type}-${r.id}`} className="overflow-hidden rounded-xl border border-line bg-ds-surface-raised">
                      <Link href={r.link} onClick={onClose} className="flex gap-3 p-2.5">
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        {r.image ? <img src={r.image} alt="" className="h-12 w-12 shrink-0 rounded-lg object-cover" loading="lazy" /> : <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-lg bg-ds-ground text-ds-primary-strong">★</span>}
                        <span className="min-w-0">
                          <span className="block text-[0.6875rem] font-bold uppercase tracking-wider text-ds-primary-strong">{r.type}</span>
                          <span className="block truncate text-sm font-semibold text-ink">{r.title}</span>
                          {r.subtitle && <span className="line-clamp-2 block text-xs text-ink-muted">{r.subtitle}</span>}
                        </span>
                      </Link>
                      {r.action && <button type="button" onClick={() => runAction(r)} className="min-h-10 w-full border-t border-line py-2 text-sm font-semibold text-acacia-700">{r.action.label}</button>}
                    </li>
                  ))}
                </ul>
              )}
              {config?.voice && voiceSupported && <button type="button" onClick={() => (speaking ? (window.speechSynthesis.cancel(), setSpeaking(false)) : speak(turn.content))} className={`ml-9 mt-1 min-h-8 text-xs underline ${dark ? 'text-white/60' : 'text-ink-muted'}`}>{speaking ? '■ Stop' : '🔊 Listen'}</button>}
            </div>
          )}
        </div>
      ))}
      {busy && <div className={`flex items-center gap-2 text-sm ${dark ? 'text-white/70' : 'text-ink-muted'}`}><NiaOrb size={28} state="thinking" /> Nia is looking…</div>}
      <div ref={end} />
    </div>
  );

  const composer = (
    <>
      {listening && <p role="status" className={`mx-3 mb-1 flex items-center gap-2 text-sm ${dark ? 'text-ds-primary-strong' : 'text-acacia-700'}`}><span className="inline-block h-2.5 w-2.5 animate-pulse rounded-full bg-[#b42318]" /> Listening… speak now, then review and send.</p>}
      {heard && !listening && <p className={`mx-3 mb-1 text-xs ${dark ? 'text-white/70' : 'text-ink-muted'}`}>I heard this — edit it if needed, then send.</p>}
      {error && <p role="status" className={`mx-3 mb-2 rounded-xl p-2.5 text-sm ${dark ? 'bg-white/10 text-white' : 'bg-ds-surface-sunken text-ink-soft'}`}>{error}</p>}
      <form onSubmit={(event) => { event.preventDefault(); void ask(text); }} className={`flex gap-2 border-t p-2.5 ${dark ? 'border-white/10' : 'border-line'}`}>
        <input value={text} onChange={(e) => setText(e.target.value)} maxLength={1000} placeholder="Ask Nia…" aria-label="Ask Nia" className={`h-11 min-w-0 flex-1 rounded-full border px-4 outline-none ${dark ? 'border-white/20 bg-white/10 text-white placeholder:text-white/50 focus:border-ds-primary' : 'border-line focus:border-ds-primary'}`} />
        {config?.voice && (listenSupported ? (
          <button type="button" onClick={listen} aria-pressed={listening} aria-label={listening ? 'Stop listening' : 'Speak to Nia'} className={`h-11 w-11 shrink-0 rounded-full border text-lg ${listening ? 'border-ds-danger bg-[#b42318]/20' : dark ? 'border-white/20' : 'border-line'}`}>🎙️</button>
        ) : (
          <button type="button" onClick={() => setError('Voice input is not available in this browser. Chrome, Edge and Safari support it; you can type instead.')} aria-label="Voice input unavailable" className={`h-11 w-11 shrink-0 rounded-full border text-lg opacity-50 ${dark ? 'border-white/20' : 'border-line'}`}>🎙️</button>
        ))}
        <button disabled={busy || !text.trim()} className="h-11 shrink-0 rounded-full bg-ds-primary px-4 text-sm font-bold text-ds-primary-ink disabled:opacity-50">Send</button>
      </form>
    </>
  );

  if (panel) {
    return (
      <div className="flex h-full flex-col text-sm">
        <header className="flex items-center gap-2 border-b border-white/10 p-2.5 pl-3">
          <NiaOrb size={34} state={busy ? 'thinking' : speaking ? 'speaking' : listening ? 'speaking' : 'idle'} />
          <div className="min-w-0 flex-1">
            <p className="font-bold text-ds-primary-ink">Nia</p>
            <p className="truncate text-[0.6875rem] text-white/60">{config && !config.aiConnected ? 'Search mode · real Enhakkore listings' : 'Enhakkore assistant'}{left !== null ? ` · ${left} left today` : ''}</p>
          </div>
          <div className="relative">
            <button type="button" onClick={() => setShowMenu((v) => !v)} aria-expanded={showMenu} aria-label="Nia options" className="h-10 w-10 rounded-full text-lg text-white hover:bg-white/10">⋯</button>
            {showMenu && (
              <div className="absolute right-0 top-11 z-10 w-56 rounded-xl bg-ds-surface-raised p-1.5 text-sm text-ink shadow-xl">
                <button type="button" className="block min-h-10 w-full rounded-lg px-3 text-left hover:bg-ds-line" onClick={() => { setCurrent(null); setTurns([]); setShowMenu(false); setShowHistory(false); }}>New conversation</button>
                {signedIn && <button type="button" className="block min-h-10 w-full rounded-lg px-3 text-left hover:bg-ds-line" onClick={() => { setShowHistory((v) => !v); setShowMenu(false); }}>History</button>}
                {config?.voice && voiceSupported && <label className="flex min-h-10 items-center justify-between rounded-lg px-3 hover:bg-ds-line">Read replies aloud<input type="checkbox" checked={speakReplies} onChange={(e) => setSpeakReplies(e.target.checked)} className="h-4 w-4" /></label>}
                {onMove && <>
                  <button type="button" className="block min-h-10 w-full rounded-lg px-3 text-left hover:bg-ds-line" onClick={() => { onMove('left'); setShowMenu(false); }}>Move Nia to the left</button>
                  <button type="button" className="block min-h-10 w-full rounded-lg px-3 text-left hover:bg-ds-line" onClick={() => { onMove('reset'); setShowMenu(false); }}>Move Nia back to the right</button>
                </>}
                <Link href="/nia" onClick={onClose} className="block min-h-10 rounded-lg px-3 py-2.5 hover:bg-ds-line">Open full page</Link>
              </div>
            )}
          </div>
          {onClose && <button type="button" onClick={onClose} aria-label="Close Nia" className="h-10 w-10 rounded-full text-lg text-white hover:bg-white/10">✕</button>}
        </header>
        {showHistory && signedIn ? (
          <div className="flex-1 overflow-y-auto p-3 text-white">
            <div className="flex items-center justify-between"><p className="text-xs font-bold uppercase tracking-wider text-white/60">History</p><button type="button" onClick={() => setShowHistory(false)} className="min-h-9 text-sm text-ds-primary-strong underline">Back to chat</button></div>
            {!config?.history ? <p className="mt-2 text-white/70">History saving is off.</p> : conversations.length === 0 ? <p className="mt-2 text-white/70">No saved conversations.</p> : (
              <ul className="mt-2 grid gap-1">
                {conversations.map((c) => (
                  <li key={c.id} className={`flex items-center gap-1 rounded-lg ${current === c.id ? 'bg-white/10' : ''}`}>
                    <button type="button" onClick={() => openConversation(c.id)} className="min-h-10 min-w-0 flex-1 truncate px-2 text-left">{c.title}</button>
                    <button type="button" onClick={() => rename(c.id)} className="h-10 w-9 text-white/70" aria-label={`Rename ${c.title}`}>✎</button>
                    <button type="button" onClick={() => remove(c.id)} className="h-10 w-9 text-[#f6aea9]" aria-label={`Delete ${c.title}`}>✕</button>
                  </li>
                ))}
              </ul>
            )}
            <label className="mt-4 flex min-h-10 items-center justify-between gap-2"><span>Save history</span><input type="checkbox" checked={!!config?.history} onChange={toggleHistory} className="h-5 w-5" /></label>
            {conversations.length > 0 && <button type="button" onClick={clearAll} className="min-h-10 text-left text-[#f6aea9] underline">Clear all history</button>}
          </div>
        ) : (
          <>
            {messages}
            {composer}
          </>
        )}
        <p className="px-3 pb-2 text-[0.625rem] leading-tight text-white/45">Nia can make mistakes. Prices, availability and bookings are confirmed by Enhakkore, not Nia.</p>
      </div>
    );
  }

  return (
    <div className={`shell grid max-w-5xl gap-6 py-6 md:py-10 ${signedIn ? 'md:grid-cols-[16rem_1fr]' : ''}`}>
      {signedIn && (
      <aside className={`${showHistory ? 'block' : 'hidden'} md:block`}>
        <button type="button" onClick={() => { setCurrent(null); setTurns([]); setShowHistory(false); }} className="h-11 w-full rounded-full bg-ds-primary text-sm font-bold text-ds-primary-ink">+ New conversation</button>
        <p className="mt-4 text-xs font-bold uppercase tracking-wider text-ink-muted">History</p>
        {!config?.history ? <p className="mt-2 text-sm text-ink-muted">History saving is off.</p> : conversations.length === 0 ? <p className="mt-2 text-sm text-ink-muted">No saved conversations.</p> : (
          <ul className="mt-2 grid gap-1">
            {conversations.map((c) => (
              <li key={c.id} className={`group flex items-center gap-1 rounded-lg ${current === c.id ? 'bg-ds-surface-sunken' : ''}`}>
                <button type="button" onClick={() => openConversation(c.id)} className="min-h-10 min-w-0 flex-1 truncate px-2 text-left text-sm">{c.title}</button>
                <button type="button" onClick={() => rename(c.id)} className="h-9 px-1 text-xs text-ink-muted" aria-label={`Rename ${c.title}`}>✎</button>
                <button type="button" onClick={() => remove(c.id)} className="h-9 px-1 text-xs text-danger" aria-label={`Delete ${c.title}`}>✕</button>
              </li>
            ))}
          </ul>
        )}
        <div className="mt-4 grid gap-2 text-sm">
          <label className="flex items-center justify-between gap-2"><span>Save history</span><input type="checkbox" checked={!!config?.history} onChange={toggleHistory} className="h-5 w-5" /></label>
          {conversations.length > 0 && <button type="button" onClick={clearAll} className="text-left text-danger underline">Clear all history</button>}
          {config?.voice && voiceSupported && <label className="flex items-center justify-between gap-2"><span>Read replies aloud</span><input type="checkbox" checked={speakReplies} onChange={(e) => setSpeakReplies(e.target.checked)} className="h-5 w-5" /></label>}
        </div>
      </aside>
      )}

      <section className="flex min-h-[70svh] flex-col rounded-2xl border border-line bg-ds-surface-raised">
        <header className="flex items-center gap-3 border-b border-line p-4">
          <NiaOrb size={44} state={busy ? 'thinking' : speaking ? 'speaking' : 'idle'} />
          <div className="min-w-0 flex-1">
            <h1 className="text-lg font-bold">Nia</h1>
            <p className="text-xs text-ink-muted">Enhakkore’s assistant · answers from real Enhakkore listings{left !== null ? ` · ${left} questions left today` : ''}</p>
          </div>
          {signedIn && <button type="button" onClick={() => setShowHistory((v) => !v)} className="h-10 rounded-full border border-line px-3 text-sm font-semibold md:hidden">History</button>}
        </header>
        {config && !config.aiConnected && <p className="m-4 rounded-xl bg-ds-primary-soft p-3 text-xs text-ink-soft">Nia is in search mode: she finds real Enhakkore listings and your own records, and answers simple questions. Full conversation needs the AI service to be connected by the Enhakkore team.</p>}
        {messages}
        {composer}
        <p className="px-4 pb-3 text-[0.6875rem] text-ink-faint">Nia can make mistakes. Prices, availability and bookings are confirmed by Enhakkore, not by Nia. She cannot see other members’ private information.</p>
      </section>
    </div>
  );
}
