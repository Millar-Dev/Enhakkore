'use client';

import { askConfirm } from '@/components/ui/AskSheet';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useState } from 'react';
import { Avatar } from '@/components/ui';
import { ApiError, api } from '@/lib/api';
import { useSession } from '@/lib/session';
import { Select } from '@/components/ui/Select';

interface Detail {
  members: { id: string; name: string; username?: string | null; avatarUrl: string | null; city: string | null; role: string }[];
  viewer: { isMember: boolean; status?: string | null; role: string | null } | null;
  community?: { accessType?: string; membershipPrice?: number | null; membershipCurrency?: string | null; membershipPeriod?: string | null; membershipBenefits?: string | null; membershipTerms?: string | null };
}
const PERIOD: Record<string, string> = { MONTH: 'per month', YEAR: 'per year', ONCE: 'one-time' };

/** Join / leave, and the member list (signed-in members only). */
export function CommunityMembership({ slug, memberCount }: { slug: string; memberCount: number }) {
  const { status } = useSession();
  const router = useRouter();
  const [requests, setRequests] = useState<{ userId: string; message: string | null; member: { name: string; avatarUrl: string | null; city: string | null } }[]>([]);
  const [copied, setCopied] = useState(false);
  const [detail, setDetail] = useState<Detail | null>(null);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState('');
  const [password, setPassword] = useState('');
  const [invite, setInvite] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  useEffect(() => {
    setInvite(new URLSearchParams(window.location.search).get('invite'));
  }, []);
  const load = useCallback(() => api.get<Detail>(`/public/communities/${slug}`).then(setDetail).catch(() => undefined), [slug]);
  useEffect(() => {
    if (status === 'authenticated') void load();
  }, [status, load]);
  const canManage = detail?.viewer?.role === 'ADMIN' || detail?.viewer?.role === 'MODERATOR';
  const loadRequests = useCallback(() => api.get<{ items: typeof requests }>(`/community/groups/${slug}/requests`).then((d) => setRequests(d.items)).catch(() => setRequests([])), [slug]);
  useEffect(() => {
    if (canManage) void loadRequests();
  }, [canManage, loadRequests]);
  /** Invite: share the group's page with the phone's share sheet, or copy the link. Private groups use an invitation link. */
  async function invitePeople() {
    let link = `${window.location.origin}/experiences/communities/${slug}`;
    if (detail?.community?.accessType === 'PRIVATE') {
      try {
        link = (await api.post<{ link: string }>(`/community/groups/${slug}/invites`, { days: 7 })).link;
      } catch (caught) {
        setNotice(caught instanceof ApiError ? caught.message : 'Only group admins can create invitation links for a private group.');
        return;
      }
    }
    const text = 'Join me on Enhakkore';
    if (navigator.share) {
      await navigator.share({ title: text, text, url: link }).catch(() => undefined);
      return;
    }
    await navigator.clipboard?.writeText(link).catch(() => undefined);
    setCopied(true);
    window.setTimeout(() => setCopied(false), 2500);
  }

  if (status !== 'authenticated') {
    return (
      <div className="rounded-[1.1rem] border border-line bg-[color:var(--color-cream)] p-5">
        <p className="font-semibold text-acacia-700">{memberCount} member{memberCount === 1 ? '' : 's'}</p>
        <p className="mt-1 text-sm text-ink-soft">Join free to get announcements and see who else is in.</p>
        <Link href={`/join?next=/experiences/communities/${slug}`} className="mt-3 inline-flex h-11 items-center rounded-full bg-ds-primary px-5 text-sm font-bold text-ds-primary-ink">Join Enhakkore</Link>
      </div>
    );
  }
  const isMember = !!detail?.viewer?.isMember;
  const pending = detail?.viewer?.status === 'PENDING';
  const declined = detail?.viewer?.status === 'DECLINED';
  const access = detail?.community?.accessType ?? 'FREE';
  const c = detail?.community;
  return (
    <div className="space-y-4">
      {access !== 'FREE' && (
        <div className="rounded-[1.1rem] border border-line bg-ds-surface-raised p-5 text-sm text-ink-soft">
          <p className="font-bold text-acacia-700">{access === 'PAID' ? 'Paid membership' : access === 'APPROVAL' ? 'Admins approve new members' : 'Private community'}</p>
          {access === 'APPROVAL' && <p className="mt-1">Send a request; you are told as soon as an admin accepts, and the group chat opens for you.</p>}
          {access === 'PAID' && c?.membershipPrice != null && <p className="mt-1">{c.membershipCurrency ?? 'TZS'} {c.membershipPrice.toLocaleString()} {PERIOD[c.membershipPeriod ?? ''] ?? ''} — separate from the cost of any event.</p>}
          {access === 'PAID' && <p className="mt-1">Online payment is not switched on yet. Send a request; the community team will contact you about payment and approve your membership.</p>}
          {access === 'PRIVATE' && <p className="mt-1">Join with an invitation link or the group password from its admin. Chat, members, files and sessions are visible to members only.</p>}
          {c?.membershipBenefits && <p className="mt-2 whitespace-pre-line"><strong>Members get:</strong> {c.membershipBenefits}</p>}
          {c?.membershipTerms && <details className="mt-2"><summary className="cursor-pointer font-semibold">Membership terms</summary><p className="mt-1 whitespace-pre-line">{c.membershipTerms}</p></details>}
        </div>
      )}
      {notice && <p role="status" className="rounded-xl bg-ds-surface-sunken p-3 text-sm text-ink-soft">{notice}</p>}
      {pending ? (
        <p className="rounded-xl border border-line bg-ds-surface-raised p-4 text-sm text-ink-soft">Your request is waiting for the community team. <button type="button" className="font-semibold underline" onClick={async () => { await api.post(`/community/communities/${slug}/leave`, {}).catch(() => undefined); await load(); }}>Withdraw</button></p>
      ) : declined ? (
        <p className="rounded-xl border border-line bg-ds-surface-raised p-4 text-sm text-ink-soft">Your last request was not approved.</p>
      ) : (
        <>
          {!isMember && access === 'PRIVATE' && !invite && (
            <input type="password" value={password} onChange={(event) => setPassword(event.target.value)} maxLength={100} placeholder="Group password" aria-label="Group password" className="field w-full" autoComplete="off" />
          )}
          {!isMember && access === 'PRIVATE' && invite && <p className="rounded-xl bg-ds-surface-sunken p-3 text-sm text-ink-soft">You have an invitation link for this group.</p>}
          {!isMember && (access === 'PAID' || access === 'APPROVAL') && (
            <textarea value={note} onChange={(event) => setNote(event.target.value)} maxLength={1000} rows={3} placeholder="Tell the community team a little about yourself" aria-label="Message to the community team" className="field w-full" />
          )}
          {!isMember && <button
            disabled={busy}
            onClick={async () => {
              setBusy(true);
              setNotice(null);
              try {
                const result = isMember
                  ? await api.post<{ message?: string }>(`/community/communities/${slug}/leave`, {})
                  : access === 'PAID'
                    ? await api.post<{ message?: string }>(`/community/communities/${slug}/join`, { message: note || undefined })
                    : await api.post<{ message?: string; joined?: boolean; chatId?: string | null }>(`/community/groups/${slug}/join`, access === 'PRIVATE' ? (invite ? { invite } : { password }) : access === 'APPROVAL' ? { message: note || undefined } : {});
                // Joined: go straight into the group chat.
                if (!isMember && 'chatId' in result && result.chatId) {
                  router.push(`/account/chats/${result.chatId}`);
                  return;
                }
                if (!isMember && result.message && access !== 'FREE') setNotice(result.message);
              } catch (caught) {
                setNotice(caught instanceof ApiError ? caught.message : 'That did not work.');
              }
              await load();
              setBusy(false);
            }}
            className={isMember ? 'h-12 w-full rounded-full border border-line-strong bg-ds-surface-raised font-semibold text-ink' : 'h-12 w-full rounded-full bg-ds-primary font-bold text-ds-primary-ink'}
          >
            {access === 'FREE' ? 'Join' : access === 'PRIVATE' ? (invite ? 'Join with invitation' : 'Join with password') : 'Request to join'}
          </button>}
        </>
      )}
      {isMember && (
        <div className="grid grid-cols-2 gap-2">
          <Link href={`/account/chats/open?type=COMMUNITY&id=${(detail?.community as { id?: string } | undefined)?.id ?? ''}`} className="inline-flex h-12 items-center justify-center gap-2 rounded-full bg-ds-primary text-sm font-bold text-ds-primary-ink">💬 Open chat</Link>
          <button type="button" onClick={invitePeople} className="inline-flex h-12 items-center justify-center gap-2 rounded-full bg-ds-primary text-sm font-bold text-ds-primary-ink">{copied ? '✓ Link copied' : '＋ Invite'}</button>
        </div>
      )}
      {canManage && requests.length > 0 && (
        <div className="rounded-[1.1rem] border border-ds-primary/60 bg-ds-primary-soft p-4 text-sm">
          <p className="font-bold text-acacia-700">Join requests ({requests.length})</p>
          <ul className="mt-2 grid gap-2">
            {requests.map((r) => (
              <li key={r.userId} className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-ds-surface-raised p-2">
                <span className="flex min-w-0 items-center gap-2"><Avatar name={r.member.name} src={r.member.avatarUrl} size="xs" /><span className="min-w-0"><span className="block truncate font-semibold">{r.member.name}</span>{r.message && <span className="block truncate text-xs text-ink-muted">“{r.message}”</span>}</span></span>
                <span className="flex gap-1">
                  <button type="button" className="h-10 rounded-full bg-ds-success px-3 text-xs font-bold text-ds-surface" onClick={async () => { await api.post(`/community/groups/${slug}/requests/${r.userId}`, { accept: true }).catch(() => undefined); await Promise.all([loadRequests(), load()]); }}>Accept</button>
                  <button type="button" className="h-10 rounded-full border border-line px-3 text-xs font-semibold" onClick={async () => { await api.post(`/community/groups/${slug}/requests/${r.userId}`, { accept: false }).catch(() => undefined); await loadRequests(); }}>Decline</button>
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}
      <div className="rounded-[1.1rem] border border-line bg-ds-surface-raised p-5">
        <p className="font-bold text-acacia-700">Members ({detail?.members.length ?? memberCount})</p>
        <ul className="mt-3 grid gap-2">
          {(detail?.members ?? []).slice(0, 30).map((member) => (
            <li key={member.id}>
              <Link href={`/members/${member.id}`} className="flex items-center gap-2 text-sm">
                <Avatar name={member.name} src={member.avatarUrl} size="xs" />
                <span className="font-semibold text-ink">{member.username ? `@${member.username}` : member.name.split(' ')[0]}</span>
                {member.role === 'MODERATOR' && <span className="text-xs text-ds-primary-strong">moderator</span>}
                {member.city && <span className="text-xs text-ink-muted">{member.city}</span>}
              </Link>
            </li>
          ))}
        </ul>
        <p className="mt-3 text-xs text-ink-muted">Only names and photos members chose to share. No phone numbers or emails.</p>
        {isMember && detail?.viewer?.role !== 'ADMIN' && (
          <button type="button" className="mt-3 min-h-10 text-sm font-semibold text-danger" onClick={async () => { if (!(await askConfirm('Leave this group? You will leave its chat too.'))) return; await api.post(`/community/communities/${slug}/leave`, {}).catch(() => undefined); await load(); }}>Leave group</button>
        )}
      </div>
    </div>
  );
}

/** A member applies to start a community. Reviewed before it is published. */
export function CommunityApplyForm({ categories, countries }: { categories: { id: string; name: string }[]; countries: { id: string; name: string }[] }) {
  const { status } = useSession();
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  if (status !== 'authenticated') {
    return (
      <p className="text-sm text-ink-soft">
        <Link href="/signin?next=/experiences/communities#start" className="font-semibold text-ds-primary-strong underline">Sign in</Link> to apply to start a community.
      </p>
    );
  }
  if (message) return <p className="rounded-xl bg-ds-success-soft p-4 text-sm text-safari-700">{message}</p>;
  return (
    <form
      className="grid gap-3"
      onSubmit={async (event) => {
        event.preventDefault();
        const form = new FormData(event.currentTarget);
        const get = (name: string) => String(form.get(name) ?? '').trim();
        setError(null);
        try {
          const result = await api.post<{ message: string }>('/community/communities/apply', {
            name: get('name'),
            summary: get('summary'),
            description: get('description'),
            categoryId: get('categoryId'),
            countryId: get('countryId'),
            rules: get('rules'),
            joinMode: get('joinMode') || 'INSTANT',
          });
          setMessage(result.message);
        } catch (caught) {
          setError(caught instanceof ApiError ? Object.values(caught.fields)[0] ?? caught.message : 'Could not send.');
        }
      }}
    >
      <input name="name" required minLength={3} maxLength={120} className="field" placeholder="Community name — e.g. Dar Jogging" aria-label="Community name" />
      <input name="summary" required minLength={10} maxLength={400} className="field" placeholder="In one sentence: who is it for?" aria-label="Summary" />
      <textarea name="description" className="field" placeholder="What will members do together?" aria-label="Description" />
      <div className="grid gap-3 sm:grid-cols-2">
        <Select name="categoryId" className="field" defaultValue="" aria-label="Category">
          <option value="">Category (optional)</option>
          {categories.map((category) => <option key={category.id} value={category.id}>{category.name}</option>)}
        </Select>
        <Select name="countryId" className="field" defaultValue="" aria-label="Country">
          <option value="">Country (optional)</option>
          {countries.map((country) => <option key={country.id} value={country.id}>{country.name}</option>)}
        </Select>
      </div>
      <textarea name="rules" className="field" placeholder="Community rules (optional)" aria-label="Rules" />
      <label className="grid gap-1 text-sm font-semibold">
        When someone taps Join
        <Select name="joinMode" className="field" defaultValue="INSTANT">
          <option value="INSTANT">Accept automatically — they go straight to the community chat</option>
          <option value="APPROVAL">I approve each person first</option>
        </Select>
      </label>
      {error && <p className="text-sm text-danger">{error}</p>}
      <button className="h-12 rounded-full bg-ds-primary font-bold text-ds-primary-ink">Start this community</button>
      <p className="text-xs text-ink-muted">It goes live at once and you are its admin. The Enhakkore team can review or restrict it if needed.</p>
    </form>
  );
}
