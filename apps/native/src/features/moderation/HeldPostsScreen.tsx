import type { MyHeldPost } from '@enhakkore/shared';
import { router } from 'expo-router';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { View } from 'react-native';
import { errorMessage } from '@/core/errors';
import { Button, Text, useConfirm, useTheme, useToast } from '@/ui';
import { notificationTarget } from '../account/records';
import { AccountPage, ChipTabs, Empty, Loading, StatusPill } from '../account/ui';
import { HELD_TABS, bodyText, headline, pillTone, postsOn, tabCounts, useHeldPosts, useWithdrawHeldPost, type HeldTab } from './data';

/**
 * Posts in review: the member's own posts that a moderator is checking
 * (abusive-word moderation), and what was decided. The member sees their own
 * text and the status, never the matched word or a moderator's note. The
 * cached list shows at once and refreshes behind it.
 */
export function HeldPostsScreen() {
  const t = useTheme();
  const { t: tr, i18n } = useTranslation();
  const query = useHeldPosts();
  const withdraw = useWithdrawHeldPost();
  const confirm = useConfirm();
  const toast = useToast();
  const [tab, setTab] = useState<HeldTab>('all');
  const items = query.data?.items ?? [];
  const counts = tabCounts(items);
  const shown = postsOn(items, tab);
  const day = (iso: string) => new Date(iso).toLocaleDateString(i18n.language, { day: 'numeric', month: 'short', year: 'numeric' });

  const open = (link: string | null) => {
    const target = notificationTarget(link);
    if (target?.kind === 'app') router.push(target.route as never);
  };
  const askWithdraw = async (post: MyHeldPost) => {
    const yes = await confirm({ title: tr('heldPosts.withdrawTitle'), body: tr('heldPosts.withdrawBody'), confirmLabel: tr('heldPosts.withdraw'), destructive: true });
    if (!yes) return;
    withdraw.mutate(post.id, {
      onSuccess: () => toast.show({ message: tr('heldPosts.withdrawn'), tone: 'success' }),
      onError: (error) => toast.show({ message: errorMessage(error), tone: 'danger' }),
    });
  };

  return (
    <AccountPage
      title={tr('me.items.heldPosts.label')}
      testID="held-posts-screen"
      refresh={query.refetch}
      top={<ChipTabs testID="held-tab" value={tab} onChange={setTab} items={HELD_TABS.map((key) => ({ key, label: tr(`heldPosts.tab.${key}`), count: query.data ? counts[key] : null }))} />}
    >
      <View style={{ padding: t.space[3], borderRadius: 14, backgroundColor: t.colors.accent }}>
        <Text variant="caption" style={{ color: t.colors.onAccent }}>{tr('heldPosts.note')}</Text>
      </View>
      {!query.data ? (
        <Loading query={query} />
      ) : shown.length === 0 ? (
        <Empty icon="hourglass-outline" text={tr(items.length ? 'heldPosts.noneHere' : 'heldPosts.none')} />
      ) : (
        shown.map((post) => {
          const body = bodyText(post);
          return (
            <View key={post.id} testID={`held-post-${post.id}`} style={{ borderRadius: t.radius.card, borderWidth: 1, borderColor: t.colors.border, backgroundColor: t.colors.surface, padding: t.space[3], gap: t.space[2] }}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: t.space[2], flexWrap: 'wrap' }}>
                <StatusPill label={tr(`heldPosts.status.${post.status}`, { defaultValue: post.statusTitle })} tone={pillTone(post.tone)} />
                <Text variant="caption" tone="muted">
                  {post.surfaceLabel} · {post.context.label} · {day(post.createdAt)}
                </Text>
              </View>
              <Text weight="semibold" numberOfLines={3}>{headline(post)}</Text>
              {body ? <Text variant="caption" tone="muted" numberOfLines={4}>{body}</Text> : null}
              <View style={{ borderRadius: 12, padding: t.space[2], backgroundColor: t.colors.surfaceRaised }}>
                <Text variant="caption">{i18n.language === 'sw' ? tr(`heldPosts.line.${post.status}`, { defaultValue: post.message }) : post.message}</Text>
                {post.categories.length ? (
                  <Text variant="caption" tone="muted" style={{ marginTop: 4 }}>
                    {tr('heldPosts.about', { list: post.categories.join(', ') })}
                  </Text>
                ) : null}
              </View>
              <View style={{ flexDirection: 'row', gap: t.space[2], flexWrap: 'wrap' }}>
                {post.publishedLink && notificationTarget(post.publishedLink)?.kind === 'app' ? (
                  <Button label={tr('heldPosts.view')} size="sm" full={false} onPress={() => open(post.publishedLink)} testID={`held-view-${post.id}`} />
                ) : null}
                {post.canWithdraw ? (
                  <Button label={tr('heldPosts.withdraw')} size="sm" variant="secondary" full={false} loading={withdraw.isPending && withdraw.variables === post.id} onPress={() => void askWithdraw(post)} testID={`held-withdraw-${post.id}`} />
                ) : null}
              </View>
            </View>
          );
        })
      )}
    </AccountPage>
  );
}
