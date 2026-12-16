import { RECAP_REACTIONS, type Recap, type RecapReaction } from '@enhakkore/api-client';
import { useQueryClient } from '@tanstack/react-query';
import { router } from 'expo-router';
import * as WebBrowser from 'expo-web-browser';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Alert, FlatList, Share, View } from 'react-native';
import { api } from '@/core/api';
import { WEBSITE_URL } from '@/core/config/env';
import { errorMessage } from '@/core/errors';
import { resolveImage } from '@/core/images';
import { Avatar, Badge, Icon, IconButton, ImageWithFallback, PressableScale, Skeleton, Text, useTheme } from '@/ui';
import { memberPath } from '../members/data';
import { agoParts, toggleReaction, videoPoster } from './data';

/** A recap's photos and videos are shown 4:5, the shape phones take them in. */
const MEDIA_RATIO = 4 / 5;
/** The reaction buttons and the comment count: 36 high, 48 to the finger. */
const PILL = 36;

/** How long ago, in the member's language. */
export function useAgo() {
  const { t: tr, i18n } = useTranslation();
  return (iso: string) => {
    const p = agoParts(iso);
    if ('date' in p) return p.date.toLocaleDateString(i18n.language === 'sw' ? 'sw-TZ' : 'en-GB', { day: 'numeric', month: 'short' });
    return tr(`recaps.ago.${p.key}`, { count: p.count });
  };
}

/**
 * One recap, as on the website: author (with "Attended" only when verified),
 * photos and videos to swipe through, the activity it belongs to, caption,
 * reactions, comments and share. The comment count opens the recap with its comments.
 * Drawn like Explore's cards: a midnight card with the photo edge to edge.
 */
export function RecapCard({ recap, showActivity = true, onOpen, onRemoved }: { recap: Recap; showActivity?: boolean; onOpen?: () => void; onRemoved?: () => void }) {
  const t = useTheme();
  const { t: tr } = useTranslation();
  const ago = useAgo();
  const qc = useQueryClient();
  const [state, setState] = useState({ reactions: recap.reactions, mine: recap.mine });
  const [index, setIndex] = useState(0);
  const [width, setWidth] = useState(0);
  const [note, setNote] = useState<string | null>(null);
  const webUrl = `${WEBSITE_URL}/recaps/${recap.id}`;
  const who = recap.author.username ? `@${recap.author.username}` : recap.author.name;
  const slop = (t.touchTarget - PILL) / 2;

  const react = async (emoji: RecapReaction) => {
    const before = state;
    setState(toggleReaction(state.reactions, state.mine, emoji));
    try {
      setState(await api.recaps.react(recap.id, emoji));
    } catch {
      setState(before);
      setNote(tr('recaps.reactError'));
    }
  };
  const share = () => void Share.share({ message: `${tr('recaps.shareText', { name: who, title: recap.activity.title })}\n${webUrl}`, url: webUrl, title: recap.activity.title });
  const remove = () =>
    Alert.alert(tr('recaps.removeTitle'), tr('recaps.removeBody'), [
      { text: tr('common.cancel'), style: 'cancel' },
      {
        text: tr('recaps.remove'),
        style: 'destructive',
        onPress: async () => {
          try {
            await api.recaps.remove(recap.id);
            await qc.invalidateQueries({ queryKey: ['recaps'] });
            onRemoved?.();
          } catch (error) {
            setNote(errorMessage(error));
          }
        },
      },
    ]);
  const profile = memberPath(recap.author.username);
  const height = width / MEDIA_RATIO;

  return (
    <View style={{ borderRadius: t.radius.card, borderWidth: 1, borderColor: t.colors.border, backgroundColor: t.colors.surface, overflow: 'hidden' }} testID="recap-card">
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: t.space[2], paddingVertical: t.space[2], paddingLeft: t.space[3], paddingRight: t.space[1] }}>
        <PressableScale
          disabled={!profile}
          onPress={() => profile && router.push(profile)}
          accessibilityRole={profile ? 'link' : 'none'}
          scaleTo={t.motion.scale.press}
          containerStyle={{ flex: 1, minWidth: 0 }}
          style={{ minHeight: t.touchTarget, flexDirection: 'row', alignItems: 'center', gap: t.space[3] }}
        >
          <Avatar name={recap.author.username ?? recap.author.name} uri={recap.author.avatarUrl} size={40} backdrop={t.colors.surface} />
          <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', columnGap: t.space[2], rowGap: 2 }}>
              <Text variant="label" weight="semibold" numberOfLines={1} style={{ flexShrink: 1 }}>
                {who}
              </Text>
              {recap.attended ? (
                <View accessible accessibilityLabel={tr('recaps.attendedHint')}>
                  <Badge label={tr('recaps.attended')} tone="success" icon="badge-check" size="sm" testID="recap-attended" />
                </View>
              ) : null}
            </View>
            <Text variant="caption" tone="muted" numberOfLines={1}>
              {[ago(recap.createdAt), recap.community?.name].filter(Boolean).join(' · ')}
            </Text>
          </View>
        </PressableScale>
        {recap.canDelete ? <IconButton icon="ellipsis" label={tr('recaps.removeTitle')} onPress={remove} testID="recap-remove" /> : null}
      </View>

      {recap.media.length ? (
        <View onLayout={(e) => setWidth(e.nativeEvent.layout.width)} style={{ backgroundColor: t.colors.skeleton }}>
          {width ? (
            <FlatList
              data={recap.media}
              keyExtractor={(m) => m.url}
              horizontal
              pagingEnabled
              showsHorizontalScrollIndicator={false}
              onMomentumScrollEnd={(e) => setIndex(Math.round(e.nativeEvent.contentOffset.x / Math.max(1, width)))}
              renderItem={({ item }) => {
                if (item.kind === 'VIDEO') {
                  const uri = resolveImage(item.url) ?? item.url;
                  const poster = videoPoster(uri);
                  return (
                    <PressableScale
                      onPress={() => void WebBrowser.openBrowserAsync(uri)}
                      accessibilityRole="button"
                      accessibilityLabel={tr('recaps.playVideo')}
                      scaleTo={t.motion.scale.card}
                      style={{ width, height, alignItems: 'center', justifyContent: 'center' }}
                    >
                      <ImageWithFallback uri={poster} width={width} ratio={MEDIA_RATIO} radius={0} fallback="gradient" recyclingKey={item.url} style={{ position: 'absolute', left: 0, top: 0 }} />
                      <View style={{ width: 64, height: 64, borderRadius: 32, backgroundColor: t.colors.scrim, alignItems: 'center', justifyContent: 'center' }}>
                        <Icon name="play" size={t.layout.icon.xl} color={t.colors.onImage} filled />
                      </View>
                    </PressableScale>
                  );
                }
                return <ImageWithFallback uri={item.url} width={width} ratio={MEDIA_RATIO} radius={0} recyclingKey={item.url} testID="recap-photo" />;
              }}
            />
          ) : (
            <View style={{ aspectRatio: MEDIA_RATIO }} />
          )}
          {recap.media.length > 1 ? (
            <View style={{ position: 'absolute', right: t.space[2], top: t.space[2], borderRadius: t.radius.pill, paddingHorizontal: t.space[2], paddingVertical: 2, backgroundColor: t.colors.scrim }}>
              <Text variant="micro" weight="semibold" tabular tone="onImage">{`${index + 1}/${recap.media.length}`}</Text>
            </View>
          ) : null}
        </View>
      ) : null}

      <View style={{ padding: t.space[3], gap: t.space[2] }}>
        {showActivity ? (
          <PressableScale
            onPress={() => router.push(`/activities/${encodeURIComponent(recap.activity.slug)}`)}
            accessibilityRole="link"
            testID="recap-activity"
            hitSlop={{ top: (t.touchTarget - 32) / 2, bottom: (t.touchTarget - 32) / 2 }}
            scaleTo={t.motion.scale.tab}
            containerStyle={{ alignSelf: 'flex-start', maxWidth: '100%' }}
            style={{ minHeight: 32, flexDirection: 'row', alignItems: 'center', gap: t.space[1], borderRadius: t.radius.pill, paddingHorizontal: t.space[3], backgroundColor: t.colors.surfaceRaised }}
          >
            <Icon name="map-pin" size={t.layout.icon.sm} color={t.colors.gold} />
            <Text variant="caption" weight="semibold" numberOfLines={1} style={{ flexShrink: 1 }}>
              {recap.activity.title}
            </Text>
          </PressableScale>
        ) : null}
        {recap.caption ? <Text>{recap.caption}</Text> : null}
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: t.space[2] }}>
          {RECAP_REACTIONS.map((e) => {
            const on = state.mine.includes(e);
            return (
              <PressableScale
                key={e}
                onPress={() => void react(e)}
                accessibilityRole="button"
                accessibilityState={{ selected: on }}
                accessibilityLabel={tr('recaps.react', { emoji: e })}
                hitSlop={{ top: slop, bottom: slop }}
                scaleTo={t.motion.scale.tab}
                style={{
                  minHeight: PILL,
                  minWidth: PILL + t.space[2],
                  flexDirection: 'row',
                  alignItems: 'center',
                  justifyContent: 'center',
                  gap: t.space[1],
                  borderRadius: t.radius.pill,
                  paddingHorizontal: t.space[3],
                  borderWidth: 1,
                  borderColor: on ? t.colors.gold : t.colors.border,
                  backgroundColor: on ? t.colors.goldSoft : t.colors.surface,
                }}
              >
                {/* The reactions are emoji by design (the website's set), not icons. */}
                <Text accessible={false}>{e}</Text>
                {state.reactions[e] ? (
                  <Text variant="caption" weight={on ? 'bold' : 'regular'} tabular style={{ color: on ? t.colors.gold : t.colors.text }}>
                    {state.reactions[e]}
                  </Text>
                ) : null}
              </PressableScale>
            );
          })}
        </View>
        {/* Comments on the left, share on the right: on their own row, so a phone never wraps them under the reactions by chance. */}
        <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
          <PressableScale
            onPress={onOpen ?? (() => router.push(`/recaps/${recap.id}`))}
            accessibilityRole="button"
            accessibilityLabel={tr('recaps.commentsCount', { count: recap.comments })}
            hitSlop={{ top: slop, bottom: slop }}
            scaleTo={t.motion.scale.tab}
            testID="recap-comments"
            style={{ minHeight: PILL, flexDirection: 'row', alignItems: 'center', gap: t.space[1], paddingHorizontal: t.space[2] }}
          >
            <Icon name="message-circle" size={t.layout.icon.md} color={t.colors.text} />
            <Text variant="label" weight="semibold" tabular>
              {recap.comments}
            </Text>
          </PressableScale>
          <IconButton icon="share-2" label={tr('common.share')} onPress={share} testID="recap-share" />
        </View>
        {note ? (
          <Text variant="caption" tone="muted" accessibilityLiveRegion="polite">
            {note}
          </Text>
        ) : null}
      </View>
    </View>
  );
}

/** Stand-ins for the recap feed's first load: the author line and a 4:5 photo. */
export function RecapCardSkeleton({ count = 2, testID }: { count?: number; testID?: string }) {
  const t = useTheme();
  const { t: tr } = useTranslation();
  return (
    <View testID={testID} accessible accessibilityRole="progressbar" accessibilityLabel={tr('common.loading')} accessibilityState={{ busy: true }} style={{ gap: t.layout.cardGap }}>
      {Array.from({ length: count }, (_, i) => (
        <View key={i} style={{ overflow: 'hidden', borderRadius: t.radius.card, borderWidth: 1, borderColor: t.colors.border, backgroundColor: t.colors.surface }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: t.space[3], padding: t.space[3] }}>
            <Skeleton circle height={40} />
            <View style={{ flex: 1, gap: t.space[2] }}>
              <Skeleton width="40%" height={12} />
              <Skeleton width="25%" height={12} />
            </View>
          </View>
          <Skeleton.Media ratio={MEDIA_RATIO} radius={0} accessibilityLabel={null} />
        </View>
      ))}
    </View>
  );
}
