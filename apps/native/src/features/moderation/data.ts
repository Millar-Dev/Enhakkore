import type { MyHeldPost } from '@enhakkore/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '@/core/api';

/**
 * The member's own posts held for a moderator (abusive-word moderation), the
 * same list as the website's "Posts in review" page. Only the member's own
 * text and the status: never the matched word or a moderator's note.
 */

export const heldPostsKey = ['me', 'held-posts'] as const;

export const HELD_TABS = ['all', 'PENDING', 'APPROVED', 'REJECTED'] as const;
export type HeldTab = (typeof HELD_TABS)[number];

export function useHeldPosts() {
  return useQuery({ queryKey: heldPostsKey, queryFn: () => api.me.heldPosts() });
}

/** Withdraw a post that is still waiting: the list shows it as withdrawn at once, then refreshes. */
export function useWithdrawHeldPost() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api.me.withdrawHeldPost(id),
    onSuccess: (updated) => {
      qc.setQueryData<{ items: MyHeldPost[]; pending: number }>(heldPostsKey, (cur) =>
        cur ? { items: cur.items.map((i) => (i.id === updated.id ? updated : i)), pending: Math.max(0, cur.pending - 1) } : cur,
      );
      void qc.invalidateQueries({ queryKey: heldPostsKey });
    },
  });
}

/** The posts on one tab ("All" leaves out nothing; withdrawn ones show only there). */
export function postsOn(items: MyHeldPost[], tab: HeldTab): MyHeldPost[] {
  return tab === 'all' ? items : items.filter((i) => i.status === tab);
}

/** How many posts each tab holds, for the chip counts. */
export function tabCounts(items: MyHeldPost[]): Record<HeldTab, number> {
  return {
    all: items.length,
    PENDING: items.filter((i) => i.status === 'PENDING').length,
    APPROVED: items.filter((i) => i.status === 'APPROVED').length,
    REJECTED: items.filter((i) => i.status === 'REJECTED').length,
  };
}

/** The pill colour for a status (the account screens' pill tones). */
export function pillTone(tone: MyHeldPost['tone']): 'default' | 'success' | 'danger' | 'muted' {
  return tone === 'waiting' ? 'default' : tone === 'success' ? 'success' : tone === 'declined' ? 'danger' : 'muted';
}

/** The post's main text for the card: its title or caption, else the start of its body. */
export function headline(post: MyHeldPost): string {
  const fields = post.content.fields;
  const first = fields.find((f) => f.key === 'title' || f.key === 'caption')?.text || fields.find((f) => f.key === 'body')?.text || '';
  return first.length > 120 ? `${first.slice(0, 117)}…` : first;
}

/** The body under the headline, when the headline was a title. */
export function bodyText(post: MyHeldPost): string | null {
  const fields = post.content.fields;
  if (!fields.some((f) => f.key === 'title' || f.key === 'caption')) return null;
  return fields.find((f) => f.key === 'body')?.text ?? null;
}
