'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Avatar } from '@/components/ds';
import { ApiError, api } from '@/lib/api';

/**
 * Bottom sheets used across Chats instead of the browser's own pop-ups:
 * reporting, confirming, a member's options, forwarding and emoji.
 */

export function Sheet({ open, onClose, title, children, label }: { open: boolean; onClose: () => void; title?: ReactNode; label?: string; children: ReactNode }) {
  const panel = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    // Focus moves into the sheet and returns to whatever opened it.
    const opener = document.activeElement as HTMLElement | null;
    window.requestAnimationFrame(() => panel.current?.focus());
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('keydown', onKey);
      if (opener?.isConnected) opener.focus({ preventScroll: true });
    };
  }, [open, onClose]);
  if (!open) return null;
  return (
    <div className="fixed inset-0 z-[80] flex items-end justify-center sm:items-center" role="dialog" aria-modal="true" aria-label={label ?? (typeof title === 'string' ? title : 'Options')}>
      <button type="button" aria-label="Close" tabIndex={-1} onClick={onClose} className="absolute inset-0 bg-ds-scrim backdrop-blur-[2px]" />
      <div ref={panel} tabIndex={-1} className="animate-rise relative max-h-[85svh] w-full max-w-md overflow-y-auto overscroll-contain rounded-t-[1.5rem] border border-ds-line bg-ds-surface-raised px-4 pb-[calc(env(safe-area-inset-bottom)+1.25rem)] pt-2.5 text-ds-ink shadow-ds-3 outline-none sm:rounded-ds-lg sm:px-5">
        <span aria-hidden className="mx-auto mb-3 block h-1 w-10 rounded-full bg-ds-line-strong/50 sm:hidden" />
        {title && <h2 className="mb-3 text-center text-[1rem] font-bold tracking-tight">{title}</h2>}
        {children}
      </div>
    </div>
  );
}

export function SheetButton({ onClick, href, children, tone, icon, disabled }: { onClick?: () => void; href?: string; children: ReactNode; tone?: 'danger' | 'brand'; icon?: string; disabled?: boolean }) {
  const cls = `flex min-h-[3.25rem] w-full items-center gap-3 rounded-ds-md px-3 text-left text-[0.9375rem] font-semibold transition-colors hover:bg-ds-surface-sunken focus-visible:bg-ds-surface-sunken disabled:opacity-50 ${tone === 'danger' ? 'text-ds-danger' : tone === 'brand' ? 'text-ds-primary-strong' : 'text-ds-ink'}`;
  const inner = <>{icon && <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden className="shrink-0"><path d={icon} /></svg>}<span className="min-w-0 flex-1">{children}</span></>;
  if (href) return <Link href={href} className={cls}>{inner}</Link>;
  return <button type="button" onClick={onClick} disabled={disabled} className={cls}>{inner}</button>;
}

export const ICONS = {
  reply: 'M9 14 4 9l5-5M4 9h10a6 6 0 0 1 6 6v5',
  copy: 'M9 9h11v11H9zM5 15H4V4h11v1',
  forward: 'm15 4 5 5-5 5M20 9H10a6 6 0 0 0-6 6v5',
  share: 'M12 3v12M7 8l5-5 5 5M5 14v6h14v-6',
  trash: 'M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3',
  flag: 'M5 21V4h11l-1.5 4L16 12H5',
  block: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18ZM5.6 5.6l12.8 12.8',
  pin: 'M12 17v5M8 3h8l-1 6 3 4H6l3-4z',
  person: 'M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8ZM4 21a8 8 0 0 1 16 0',
  addPerson: 'M10 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8ZM2 21a8 8 0 0 1 13-6.2M19 15v6M16 18h6',
  chat: 'M21 12a8 8 0 0 1-11.6 7.1L4 20l1-4.6A8 8 0 1 1 21 12Z',
  shield: 'M12 3 4 6v6c0 4.5 3.4 8.3 8 9 4.6-.7 8-4.5 8-9V6z',
  remove: 'M10 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8ZM2 21a8 8 0 0 1 13-6.2M16 18h6',
  check: 'm5 12 5 5 9-10',
};

/** "Report" with a box for the reason. */
export function ReportSheet({ open, onClose, onSubmit, what = 'message', extra }: { open: boolean; onClose: () => void; onSubmit: (reason: string) => Promise<void>; what?: string; extra?: ReactNode }) {
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => { if (open) { setReason(''); setError(''); } }, [open]);
  return (
    <Sheet open={open} onClose={onClose} title="Report">
      <p className="mb-3 text-center text-sm text-ds-ink-muted">Tell us what is wrong with this {what}. Only Enhakkore’s safety team sees your report.</p>
      <div className="mb-3 flex flex-wrap justify-center gap-2">
        {['Spam or scam', 'Harassment', 'Sexual content', 'Hate or violence', 'Fake account'].map((r) => (
          <button key={r} type="button" aria-pressed={reason === r} onClick={() => setReason(r)} className={`inline-flex h-9 items-center gap-1 rounded-full border px-3 text-[0.8125rem] font-semibold transition-colors ${reason === r ? 'border-transparent bg-ds-primary-soft text-ds-primary-strong' : 'border-ds-line bg-ds-surface-raised text-ds-ink hover:border-ds-line-strong'}`}>{reason === r && <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d="m5 12.5 4.5 4.5L19 7.5" /></svg>}{r}</button>
        ))}
      </div>
      <label className="sr-only" htmlFor="report-reason">Reason</label>
      <textarea id="report-reason" value={reason} onChange={(e) => setReason(e.target.value)} rows={3} maxLength={500} placeholder="Type the reason…" className="w-full resize-none rounded-ds-md border border-ds-line-strong bg-ds-surface-raised p-3 text-[0.9375rem] text-ds-ink outline-none placeholder:text-ds-ink-muted focus:border-ds-primary focus:ring-2 focus:ring-ds-primary/25" />
      {extra}
      {error && <p role="alert" className="mt-2 text-sm font-semibold text-ds-danger">{error}</p>}
      <div className="mt-4 grid grid-cols-2 gap-2">
        <button type="button" onClick={onClose} className="h-12 rounded-full border border-ds-line-strong bg-ds-surface-raised font-semibold text-ds-ink transition-colors hover:border-ds-ink">Cancel</button>
        <button
          type="button"
          disabled={reason.trim().length < 3 || busy}
          onClick={async () => {
            setBusy(true);
            try { await onSubmit(reason.trim()); onClose(); } catch (e) { setError(e instanceof ApiError ? e.message : 'Could not send the report.'); } finally { setBusy(false); }
          }}
          className="h-12 rounded-full bg-ds-primary font-semibold text-ds-primary-ink transition-colors hover:bg-ds-primary-hover disabled:opacity-40"
        >{busy ? 'Sending…' : 'Report'}</button>
      </div>
    </Sheet>
  );
}

/** A yes/no question in a sheet. */
export function ConfirmSheet({ open, onClose, title, body, confirm, danger, onConfirm }: { open: boolean; onClose: () => void; title: string; body?: string; confirm: string; danger?: boolean; onConfirm: () => void | Promise<void> }) {
  const [busy, setBusy] = useState(false);
  return (
    <Sheet open={open} onClose={onClose} title={title}>
      {body && <p className="mb-4 text-center text-sm text-ds-ink-muted">{body}</p>}
      <div className="grid grid-cols-2 gap-2">
        <button type="button" onClick={onClose} className="h-12 rounded-full border border-ds-line-strong bg-ds-surface-raised font-semibold text-ds-ink transition-colors hover:border-ds-ink">Cancel</button>
        <button type="button" disabled={busy} onClick={async () => { setBusy(true); try { await onConfirm(); } finally { setBusy(false); onClose(); } }} className={`h-12 rounded-full font-semibold transition-colors ${danger ? 'bg-ds-danger text-ds-surface-raised' : 'bg-ds-primary text-ds-primary-ink hover:bg-ds-primary-hover'}`}>{busy ? '…' : confirm}</button>
      </div>
    </Sheet>
  );
}

export interface SheetMember { id: string; name: string; username?: string | null; avatarUrl?: string | null; role?: string | null; official?: boolean }
interface Relationship { username?: string | null; friend: boolean; friendRequest: { id: string; incoming: boolean } | null; blocked: boolean; canMessage: boolean; conversation: { id: string } | null }

/**
 * Tapping a member: their name, Add friend / Message, Block and Report; for
 * the community's owner and admins also Remove, Make moderator and (owner or
 * Enhakkore's team only) Make admin — like a WhatsApp group.
 */
export function MemberSheet({
  member, onClose, meId, community, listing, onChanged,
}: {
  member: SheetMember | null;
  onClose: () => void;
  meId?: string | null;
  /** The community or group the member was tapped in, with the viewer's powers there. */
  community?: { slug: string; name: string; myRole?: string | null; isStaff?: boolean } | null;
  /** An activity or event chat the viewer moderates: mute, remove and (organiser only) moderators. */
  listing?: { chatId: string; title: string; runs: boolean; organiserId?: string | null; moderatorIds: string[]; silenced: Record<string, string | null | undefined> } | null;
  onChanged?: () => void;
}) {
  const router = useRouter();
  const [rel, setRel] = useState<Relationship | null>(null);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [confirm, setConfirm] = useState<null | { title: string; body: string; label: string; run: () => Promise<void> }>(null);
  const [reporting, setReporting] = useState(false);

  useEffect(() => {
    setRel(null); setNote('');
    if (!member || member.official || member.id === meId) return;
    api.get<Relationship>(`/social/relationship/${member.id}`).then(setRel).catch(() => setRel(null));
  }, [member, meId]);

  if (!member) return null;
  const self = member.id === meId;
  const myRole = community?.myRole ?? null;
  const staff = !!community?.isStaff;
  const theirRole = (member.role ?? 'MEMBER').toUpperCase();
  const isOwnerish = myRole === 'OWNER' || staff;
  const canRemove = !!community && !self && theirRole !== 'OWNER' && (isOwnerish || (myRole === 'ADMIN' && theirRole !== 'ADMIN') || (myRole === 'MODERATOR' && theirRole === 'MEMBER'));
  const canModerator = !!community && !self && theirRole !== 'OWNER' && (isOwnerish || (myRole === 'ADMIN' && theirRole !== 'ADMIN'));
  const canAdmin = !!community && !self && theirRole !== 'OWNER' && isOwnerish;

  async function run(fn: () => Promise<unknown>, done: string) {
    setBusy(true);
    try { await fn(); setNote(done); onChanged?.(); } catch (e) { setNote(e instanceof ApiError ? e.message : 'That did not work.'); } finally { setBusy(false); }
  }
  const listingTarget = !!listing && !self && member.id !== listing.organiserId && (listing.runs || !listing.moderatorIds.includes(member.id));
  const silencedNow = !!listing?.silenced[member.id];
  const chatAct = (path: string, body: unknown, done: string) => run(() => api.post(`/experience-chats/${listing!.chatId}/members/${member.id}/${path}`, body), done);
  const setRole = (role: 'ADMIN' | 'MODERATOR' | 'MEMBER' | 'REMOVE', done: string) => run(() => api.post(`/community/xp/communities/${community!.slug}/roles`, { userId: member.id, role }), done);
  const handle = member.username ? `@${member.username}` : null;
  const profileName = member.username ?? rel?.username ?? null;
  const roleLabel = theirRole === 'OWNER' ? 'Owner' : theirRole === 'ADMIN' ? 'Admin' : theirRole === 'MODERATOR' ? 'Moderator' : null;

  return (
    <>
      <Sheet open={!!member && !confirm && !reporting} onClose={onClose} label={member.name}>
        <div className="mb-4 flex flex-col items-center text-center">
          <Avatar name={member.name.replace('@', '')} src={member.avatarUrl} size="lg" />
          <p className="mt-2.5 text-[1.125rem] font-bold tracking-tight">{member.name}</p>
          {handle && handle !== member.name && <p className="text-sm text-ds-ink-muted">{handle}</p>}
          {roleLabel && <span className="mt-1.5 inline-flex h-6 items-center rounded-full bg-ds-primary-soft px-2.5 text-[0.6875rem] font-semibold text-ds-primary-strong">{roleLabel}</span>}
        </div>
        {member.official ? (
          <p className="pb-2 text-center text-sm text-ds-ink-muted">This message is from the Enhakkore team.</p>
        ) : self ? (
          <SheetButton href="/account/profile" icon={ICONS.person}>Edit my profile</SheetButton>
        ) : (
          <div className="grid gap-0.5">
            {rel?.blocked ? (
              <p className="px-3 py-2 text-sm text-ds-ink-muted">You blocked this member.</p>
            ) : rel?.friend ? (
              <SheetButton tone="brand" icon={ICONS.chat} disabled={busy} onClick={() => void run(async () => { const r = await api.post<{ id: string }>('/messages/start', { userId: member.id }); router.push(`/account/messages/${r.id}`); }, 'Opening chat…')}>Message</SheetButton>
            ) : rel?.friendRequest ? (
              rel.friendRequest.incoming ? (
                <SheetButton tone="brand" icon={ICONS.check} disabled={busy} onClick={() => void run(async () => { const r = await api.post<{ conversationId?: string | null }>(`/social/friends/${rel.friendRequest!.id}/respond`, { accept: true }); setRel({ ...rel, friend: true, friendRequest: null, canMessage: true }); if (r.conversationId) router.push(`/account/messages/${r.conversationId}`); }, 'You are now friends. They are in your Chats.')}>Accept friend request</SheetButton>
              ) : <p className="flex min-h-[3.25rem] items-center gap-3 px-3 text-[0.9375rem] font-semibold text-ds-ink-muted">Friend request sent</p>
            ) : (
              <SheetButton tone="brand" icon={ICONS.addPerson} disabled={busy || !rel} onClick={() => void run(async () => { const r = await api.post<{ status: string }>('/social/friends', { userId: member.id, context: community?.name }); setRel((v) => v && (r.status === 'ACCEPTED' ? { ...v, friend: true, canMessage: true } : { ...v, friendRequest: { id: '', incoming: false } })); }, 'Friend request sent. Once accepted, they appear in your Chats.')}>Add friend</SheetButton>
            )}
            {canModerator && theirRole !== 'MODERATOR' && theirRole !== 'ADMIN' && <SheetButton icon={ICONS.shield} disabled={busy} onClick={() => void setRole('MODERATOR', `${member.name} is now a moderator.`)}>Make moderator</SheetButton>}
            {canModerator && theirRole === 'MODERATOR' && <SheetButton icon={ICONS.shield} disabled={busy} onClick={() => void setRole('MEMBER', `${member.name} is no longer a moderator.`)}>Dismiss as moderator</SheetButton>}
            {canAdmin && theirRole !== 'ADMIN' && <SheetButton icon={ICONS.shield} disabled={busy} onClick={() => void setRole('ADMIN', `${member.name} is now an admin.`)}>Make admin</SheetButton>}
            {canAdmin && theirRole === 'ADMIN' && <SheetButton icon={ICONS.shield} disabled={busy} onClick={() => void setRole('MEMBER', `${member.name} is no longer an admin.`)}>Dismiss as admin</SheetButton>}
            {canRemove && <SheetButton tone="danger" icon={ICONS.remove} disabled={busy} onClick={() => setConfirm({ title: `Remove ${member.name}?`, body: `They will be removed from ${community!.name} and its chat. They are told, and can ask to join again.`, label: 'Remove', run: () => setRole('REMOVE', `${member.name} was removed.`) })}>Remove (kick out) from {community!.name}</SheetButton>}
            {listingTarget && <SheetButton icon={ICONS.shield} disabled={busy} onClick={() => void chatAct('silence', { minutes: silencedNow ? 0 : 24 * 60 }, silencedNow ? `${member.name} can post again.` : `${member.name} is muted for 24 hours.`)}>{silencedNow ? 'Unmute in this chat' : 'Mute for 24 hours'}</SheetButton>}
            {listingTarget && listing!.runs && <SheetButton icon={ICONS.shield} disabled={busy} onClick={() => void chatAct('role', { role: listing!.moderatorIds.includes(member.id) ? 'MEMBER' : 'MODERATOR' }, listing!.moderatorIds.includes(member.id) ? `${member.name} is no longer a moderator.` : `${member.name} is now a moderator.`)}>{listing!.moderatorIds.includes(member.id) ? 'Stand down as moderator' : 'Make moderator'}</SheetButton>}
            {listingTarget && <SheetButton tone="danger" icon={ICONS.remove} disabled={busy} onClick={() => setConfirm({ title: `Remove ${member.name} from the chat?`, body: `They lose access to the ${listing!.title} chat at once and keep only what was said before. Their place is not affected.`, label: 'Remove', run: () => chatAct('remove', {}, `${member.name} was removed from the chat.`) })}>Remove from chat</SheetButton>}
            {profileName && <SheetButton href={`/u/${profileName}`} icon={ICONS.person}>View profile</SheetButton>}
            <SheetButton icon={ICONS.flag} onClick={() => setReporting(true)}>Report</SheetButton>
            {!rel?.blocked && <SheetButton tone="danger" icon={ICONS.block} disabled={busy} onClick={() => setConfirm({ title: `Block ${member.name}?`, body: 'You will no longer see their messages, and they cannot message you.', label: 'Block', run: () => run(async () => { await api.post('/community/blocks', { userId: member.id }); setRel((v) => v && { ...v, blocked: true }); }, 'Blocked.') })}>Block</SheetButton>}
          </div>
        )}
        {note && <p role="status" className="mt-3 rounded-ds-md bg-ds-success-soft px-3 py-2 text-center text-sm font-semibold text-ds-success">{note}</p>}
      </Sheet>
      <ConfirmSheet open={!!confirm} onClose={() => setConfirm(null)} title={confirm?.title ?? ''} body={confirm?.body} confirm={confirm?.label ?? 'OK'} danger onConfirm={async () => { await confirm?.run(); }} />
      <ReportSheet open={reporting} onClose={() => setReporting(false)} what="member" onSubmit={async (reason) => { await api.post('/community/reports', { targetType: 'USER', targetId: member.id, reason }); setNote('Reported. The safety team will review it.'); }} />
    </>
  );
}

interface ForwardTarget { key: string; id: string; kind: 'direct' | 'group'; title: string; image: string | null }

/** Forward a message to one of my chats. */
export function ForwardSheet({ message, onClose }: { message: { body: string; kind: string; attachments?: string[] } | null; onClose: () => void }) {
  const [targets, setTargets] = useState<ForwardTarget[] | null>(null);
  const [q, setQ] = useState('');
  const [sent, setSent] = useState<Record<string, 'sending' | 'sent' | string>>({});
  useEffect(() => {
    if (!message) return;
    setSent({}); setQ('');
    Promise.all([
      api.get<{ items: { id: string; member: { name: string; avatarUrl: string | null }; incomingRequest: boolean }[] }>('/messages?box=all').catch(() => ({ items: [] })),
      api.get<{ items: { id: string | null; title: string; image: string | null; archived: boolean }[] }>('/experience-chats').catch(() => ({ items: [] })),
    ]).then(([d, g]) => setTargets([
      ...d.items.filter((x) => !x.incomingRequest).map((x) => ({ key: `d${x.id}`, id: x.id, kind: 'direct' as const, title: x.member.name, image: x.member.avatarUrl })),
      ...g.items.filter((x) => x.id && !x.archived).map((x) => ({ key: `g${x.id}`, id: x.id!, kind: 'group' as const, title: x.title, image: x.image })),
    ]));
  }, [message]);
  if (!message) return null;
  const needle = q.trim().toLowerCase();
  const list = (targets ?? []).filter((t) => !needle || t.title.toLowerCase().includes(needle));
  async function forward(t: ForwardTarget) {
    setSent((s) => ({ ...s, [t.key]: 'sending' }));
    const files = message!.attachments ?? [];
    const kind = files.length && ['IMAGE', 'VIDEO', 'DOCUMENT', 'VOICE'].includes(message!.kind) ? message!.kind : 'TEXT';
    const body = { body: message!.body || (kind === 'IMAGE' ? 'Photo' : 'File'), kind: t.kind === 'direct' && kind === 'VOICE' ? 'DOCUMENT' : kind, attachments: kind === 'TEXT' ? [] : files };
    try {
      await api.post(t.kind === 'direct' ? `/messages/${t.id}/messages` : `/experience-chats/${t.id}/messages`, body);
      setSent((s) => ({ ...s, [t.key]: 'sent' }));
    } catch (e) { setSent((s) => ({ ...s, [t.key]: e instanceof ApiError ? e.message : 'Not sent' })); }
  }
  return (
    <Sheet open onClose={onClose} title="Forward to…">
      <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search chats" aria-label="Search chats" className="mb-2 h-11 w-full rounded-full border border-ds-line bg-ds-surface-sunken px-4 text-sm text-ds-ink outline-none placeholder:text-ds-ink-muted focus:border-ds-primary" />
      {targets === null ? <p className="py-6 text-center text-sm text-ds-ink-muted">Loading your chats…</p> : !list.length ? <p className="py-6 text-center text-sm text-ds-ink-muted">No chats to forward to yet.</p> : (
        <ul>
          {list.slice(0, 60).map((t) => {
            const state = sent[t.key];
            return (
              <li key={t.key} className="flex min-h-[3.5rem] items-center gap-3 border-b border-ds-line py-2 last:border-0">
                <Avatar name={t.title.replace('@', '')} src={t.image} size="sm" />
                <span className="min-w-0 flex-1"><span className="block truncate font-semibold">{t.title}</span>{state && state !== 'sending' && state !== 'sent' && <span className="block truncate text-xs text-ds-primary-strong">{state}</span>}</span>
                <button type="button" disabled={state === 'sending' || state === 'sent'} onClick={() => void forward(t)} className={`h-9 shrink-0 rounded-full px-4 text-xs font-bold ${state === 'sent' ? 'bg-ds-success-soft text-ds-success' : 'bg-ds-primary text-ds-primary-ink'}`}>{state === 'sent' ? 'Sent' : state === 'sending' ? '…' : 'Send'}</button>
              </li>
            );
          })}
        </ul>
      )}
    </Sheet>
  );
}

const EMOJI = ['😀', '😂', '🤣', '😊', '😍', '🥰', '😘', '😎', '🤩', '🥳', '😅', '😉', '🙂', '🤔', '😮', '😢', '😭', '😡', '🙏', '👍', '👎', '👏', '🙌', '💪', '🤝', '👋', '✌️', '🤞', '👌', '🫶', '❤️', '🧡', '💛', '💚', '💙', '💜', '🖤', '💯', '🔥', '✨', '⭐', '🎉', '🎊', '🎁', '⚽', '🏀', '🏃', '🎮', '🎬', '🎵', '📚', '☕', '🍕', '🍔', '🌍', '🇹🇿', '🌞', '🌙', '✅', '❌'];

/** A simple emoji tray for the composer. */
export function EmojiTray({ open, onPick }: { open: boolean; onPick: (emoji: string) => void }) {
  if (!open) return null;
  return (
    <div role="listbox" aria-label="Emoji" className="mb-2 grid max-h-44 grid-cols-8 gap-1 overflow-y-auto rounded-ds-lg border border-ds-line bg-ds-surface-raised p-2 shadow-ds-2 sm:grid-cols-10">
      {EMOJI.map((e) => <button key={e} type="button" role="option" aria-selected={false} onClick={() => onPick(e)} className="h-10 rounded-xl text-[1.4rem] hover:bg-ds-surface-sunken" aria-label={e}>{e}</button>)}
    </div>
  );
}

export function EmojiButton({ open, onToggle }: { open: boolean; onToggle: () => void }) {
  return (
    <button type="button" onClick={onToggle} aria-label={open ? 'Close emoji' : 'Emoji'} aria-expanded={open} className={`inline-flex h-12 w-10 shrink-0 items-center justify-center ${open ? 'text-ds-primary-strong' : 'text-ds-ink'}`}>
      <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden><circle cx="12" cy="12" r="9" /><path d="M8.5 14.5a4.5 4.5 0 0 0 7 0M9 9.5h.01M15 9.5h.01" /></svg>
    </button>
  );
}
