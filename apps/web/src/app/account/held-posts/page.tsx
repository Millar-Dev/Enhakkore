'use client';

import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import type { MyHeldPost, MyHeldPostsPage } from '@enhakkore/shared';
import { DashboardShell, MEMBER_ROLES, TRAVELLER_NAV } from '@/components/layout/DashboardShell';
import { EmptyNote, FilterTabs, Loading, shortDate } from '@/components/account/RecordCards';
import { askConfirm } from '@/components/ui/AskSheet';
import { ApiError, api } from '@/lib/api';

/**
 * Posts in review: the member's own posts that a moderator is checking
 * (abusive-word moderation), and what was decided. Their own text and the
 * status — never the matched word or a moderator's note.
 *
 * The last copy shows at once on a return visit (kept in memory for this tab
 * only, as it is personal) while the fresh list loads behind it.
 */

let lastCopy: MyHeldPostsPage | null = null;

const TABS = [
  { key: 'ALL', label: 'All' },
  { key: 'PENDING', label: 'Waiting' },
  { key: 'APPROVED', label: 'Published' },
  { key: 'REJECTED', label: 'Not published' },
] as const;
type Tab = (typeof TABS)[number]['key'];

const TONE: Record<MyHeldPost['tone'], { pill: string; ring: string; icon: string }> = {
  waiting: { pill: 'bg-[#fff4e0] text-[#92400e]', ring: 'ring-[#f3d9a6]', icon: '⏳' },
  success: { pill: 'bg-[#e7f6ee] text-[#047857]', ring: 'ring-[#bfe8d2]', icon: '✓' },
  declined: { pill: 'bg-[#fdecef] text-[#be123c]', ring: 'ring-[#f6c5cf]', icon: '✕' },
  neutral: { pill: 'bg-[#eef0f4] text-[#4b5563]', ring: 'ring-line', icon: '↩' },
};

export default function HeldPostsPage() {
  const [data, setData] = useState<MyHeldPostsPage | null>(lastCopy);
  const [error, setError] = useState<string | null>(null);
  const [tab, setTab] = useState<Tab>('ALL');
  const [busy, setBusy] = useState<string | null>(null);
  const [flash, setFlash] = useState<string | null>(null);

  const keep = (next: MyHeldPostsPage) => {
    lastCopy = next;
    setData(next);
  };
  const load = useCallback(async () => {
    try {
      keep(await api.get<MyHeldPostsPage>('/me/held-posts'));
      setError(null);
    } catch (caught) {
      setError(caught instanceof ApiError ? caught.message : 'Could not load your posts in review.');
    }
  }, []);
  useEffect(() => {
    void load();
  }, [load]);
  useEffect(() => {
    if (!flash) return;
    const id = window.setTimeout(() => setFlash(null), 3500);
    return () => window.clearTimeout(id);
  }, [flash]);

  const withdraw = async (post: MyHeldPost) => {
    if (!(await askConfirm('Withdraw this post? It will not be published, and a moderator will no longer review it.'))) return;
    setBusy(post.id);
    try {
      const updated = await api.post<MyHeldPost>(`/me/held-posts/${post.id}/withdraw`);
      if (data) keep({ items: data.items.map((i) => (i.id === updated.id ? updated : i)), pending: Math.max(0, data.pending - 1) });
      setFlash('Withdrawn. It will not be published.');
      void load();
    } catch (caught) {
      setFlash(caught instanceof ApiError ? caught.message : 'Could not withdraw it. Try again.');
      void load();
    } finally {
      setBusy(null);
    }
  };

  const items = data?.items ?? [];
  const shown = tab === 'ALL' ? items : items.filter((i) => i.status === tab);
  const count = (key: Tab) => (key === 'ALL' ? items.length : items.filter((i) => i.status === key).length);

  return (
    <DashboardShell nav={TRAVELLER_NAV} allow={MEMBER_ROLES} title="Posts in review">
      <div className="relative mb-4 max-w-2xl overflow-hidden rounded-2xl bg-gradient-to-br from-[#111521] to-[#232838] p-4 text-white">
        <span aria-hidden className="absolute -right-8 -top-10 h-32 w-32 rounded-full bg-[#d4b07a]/25 blur-2xl" />
        <p className="relative text-sm leading-relaxed text-white/85">
          Some posts are checked by a moderator before they appear. You can follow them here — only you can see this list.
          {data && data.pending > 0 ? <span className="mt-1 block font-bold text-[#f0d6a4]">{data.pending === 1 ? '1 post is waiting for review.' : `${data.pending} posts are waiting for review.`}</span> : null}
        </p>
      </div>
      <FilterTabs value={tab} onChange={setTab} tabs={TABS.map((t) => ({ key: t.key, label: t.label, count: data ? count(t.key) : undefined }))} />
      {!data ? (
        <Loading error={error} />
      ) : shown.length === 0 ? (
        <EmptyNote text={items.length ? 'No posts here.' : 'Nothing in review. Posts a moderator needs to check will appear here.'} />
      ) : (
        <ul className="mt-4 grid gap-3 lg:grid-cols-2" data-testid="held-posts">
          {shown.map((post) => {
            const tone = TONE[post.tone];
            const fields = post.content.fields;
            const head = fields.find((f) => f.key === 'title' || f.key === 'caption');
            const body = fields.find((f) => f.key === 'body');
            return (
              <li key={post.id} className={`rounded-2xl bg-white p-4 shadow-[0_8px_24px_-18px_rgba(17,21,33,0.5)] ring-1 ${tone.ring} transition hover:-translate-y-0.5`} data-testid={`held-post-${post.id}`}>
                <div className="flex flex-wrap items-center gap-2">
                  <span className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[0.7rem] font-bold ${tone.pill}`}>
                    <span aria-hidden>{tone.icon}</span>
                    {post.statusTitle}
                  </span>
                  <span className="text-xs text-ink-muted">
                    {post.surfaceLabel} · {post.context.link ? <Link href={post.context.link} className="underline-offset-2 hover:underline">{post.context.label}</Link> : post.context.label} · {shortDate(post.createdAt)}
                  </span>
                </div>
                {head ? <p className="mt-2 font-bold text-ink">{head.text}</p> : null}
                {body ? <p className="mt-1 line-clamp-4 whitespace-pre-line text-sm text-ink-soft">{body.text}</p> : null}
                <div className="mt-3 rounded-xl bg-[#f7f4ee] p-3 text-sm text-[#232838]">
                  <p>{post.message}</p>
                  {post.categories.length ? <p className="mt-1 text-xs text-ink-muted">About: {post.categories.join(', ')}</p> : null}
                </div>
                {(post.publishedLink || post.canWithdraw) && (
                  <div className="mt-3 flex flex-wrap gap-2">
                    {post.publishedLink ? (
                      <Link href={post.publishedLink} className="inline-flex h-9 items-center rounded-full bg-[#111521] px-4 text-sm font-bold text-white">
                        View post
                      </Link>
                    ) : null}
                    {post.canWithdraw ? (
                      <button type="button" disabled={busy === post.id} onClick={() => void withdraw(post)} className="h-9 rounded-full border border-line px-4 text-sm font-semibold text-ink disabled:opacity-50" data-testid={`held-withdraw-${post.id}`}>
                        {busy === post.id ? 'Withdrawing…' : 'Withdraw'}
                      </button>
                    ) : null}
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}
      {flash ? (
        <p role="status" className="fixed inset-x-4 bottom-[calc(env(safe-area-inset-bottom)+5.5rem)] z-50 mx-auto max-w-sm rounded-full bg-[#111521] px-5 py-3 text-center text-sm font-semibold text-white shadow-xl md:bottom-8">
          {flash}
        </p>
      ) : null}
    </DashboardShell>
  );
}
