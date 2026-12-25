import Ionicons from '@expo/vector-icons/Ionicons';
import { RECAP_REACTIONS, type Recap, type RecapReaction } from '@enhakkore/api-client';
import { useQueryClient } from '@tanstack/react-query';
import { Image } from 'expo-image';
import { router } from 'expo-router';
import * as WebBrowser from 'expo-web-browser';
import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Alert, FlatList, Pressable, Share, View } from 'react-native';
import { api } from '@/core/api';
import { WEBSITE_URL } from '@/core/config/env';
import { errorMessage } from '@/core/errors';
import { Avatar } from '@/features/chats/Avatar';
import { Text, useTheme } from '@/ui';
import { ReportSheet } from '@/ui/ReportSheet';
import { CHAT_REPORT_REASONS } from '../chats/safety';
import { absolute } from '../impact/data';
import { memberPath } from '../members/data';
import { agoParts, recapPath, toggleReaction, videoPoster } from './data';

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
 * One recap, as on the website: author (with ✓ Attended only when verified),
 * photos and videos to swipe through, the activity it belongs to, caption,
 * reactions, comments and share. Tapping 💬 opens the recap with its comments.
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
  const [reporting, setReporting] = useState(false);
  // A moderator opening a recap they hid sees that it is hidden and can put it back (Repair 6 follow-up).
  const [hidden, setHidden] = useState(recap.status === 'HIDDEN');
  const [canRestore, setCanRestore] = useState(!!recap.canRestore);
  const reasons = useReportReasons();
  const webUrl = `${WEBSITE_URL}${recap.href ?? `/recaps/${recap.id}`}`;
  const who = recap.author.username ? `@${recap.author.username}` : recap.author.name;

  const react = async (emoji: RecapReaction) => {
    const before = state;
    setState(toggleReaction(state.reactions, state.mine, emoji));
    try {
      setState(await api.recaps.react(recap.id, emoji, recap.activity.slug));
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
  const restore = () =>
    Alert.alert(tr('recaps.restoreTitle'), tr('recaps.restoreBody'), [
      { text: tr('common.cancel'), style: 'cancel' },
      {
        text: tr('recaps.restore'),
        onPress: async () => {
          try {
            await api.recaps.restore(recap.id);
            setHidden(false);
            setCanRestore(false);
            setNote(tr('recaps.restored'));
            await qc.invalidateQueries({ queryKey: ['recaps'] });
          } catch (error) {
            setNote(errorMessage(error));
          }
        },
      },
    ]);
  // Someone else's recap: Report (and Remove, for a moderator) in one menu. One's own: Remove, as before.
  // A hidden recap a moderator may put back: Put back only.
  const menu = () =>
    canRestore
      ? restore()
      : recap.canReport
        ? Alert.alert(tr('report.menu'), undefined, [
            { text: tr('happening.report'), onPress: () => setReporting(true) },
            ...(recap.canDelete ? [{ text: tr('recaps.remove'), style: 'destructive' as const, onPress: remove }] : []),
            { text: tr('common.cancel'), style: 'cancel' as const },
          ])
        : remove();
  const hasMenu = canRestore || (!hidden && (recap.canDelete || !!recap.canReport));
  const profile = memberPath(recap.author.username);

  return (
    <View style={{ borderRadius: 18, borderWidth: 1, borderColor: t.colors.border, backgroundColor: t.colors.surface, overflow: 'hidden' }} testID="recap-card">
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: t.space[2], padding: t.space[3] }}>
        <Pressable disabled={!profile} onPress={() => profile && router.push(profile)} accessibilityRole={profile ? 'link' : undefined} style={{ flex: 1, minWidth: 0, flexDirection: 'row', alignItems: 'center', gap: t.space[2] }}>
          <Avatar name={recap.author.username ?? recap.author.name} uri={absolute(recap.author.avatarUrl)} size={36} />
          <View style={{ flex: 1, minWidth: 0 }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
              <Text weight="bold" numberOfLines={1} style={{ flexShrink: 1 }}>{who}</Text>
              {recap.attended ? (
                <View style={{ borderRadius: 999, paddingHorizontal: 6, paddingVertical: 1, backgroundColor: t.colors.successSurface }} accessibilityLabel={tr('recaps.attendedHint')}>
                  <Text variant="caption" weight="bold" style={{ color: t.colors.success }} testID="recap-attended">{`✓ ${tr('recaps.attended')}`}</Text>
                </View>
              ) : null}
            </View>
            <Text variant="caption" tone="muted" numberOfLines={1}>{[ago(recap.createdAt), recap.community?.name].filter(Boolean).join(' · ')}</Text>
          </View>
        </Pressable>
        {hasMenu ? (
          <Pressable onPress={menu} accessibilityRole="button" accessibilityLabel={canRestore ? tr('recaps.restore') : recap.canReport ? tr('report.menu') : tr('recaps.removeTitle')} hitSlop={8} testID="recap-menu" style={{ width: 40, height: 40, alignItems: 'center', justifyContent: 'center' }}>
            <Ionicons name="ellipsis-horizontal" size={20} color={t.colors.textMuted} />
          </Pressable>
        ) : null}
      </View>

      {hidden ? (
        <View style={{ marginHorizontal: t.space[3], marginBottom: t.space[2], borderRadius: 12, paddingHorizontal: t.space[3], paddingVertical: t.space[2], backgroundColor: t.colors.background }} testID="recap-hidden">
          <Text variant="caption" weight="bold" tone="muted">{tr('recaps.hiddenByModerator')}</Text>
        </View>
      ) : null}

      {recap.media.length ? (
        <View onLayout={(e) => setWidth(e.nativeEvent.layout.width)} style={{ backgroundColor: '#000' }}>
          {width ? (
            <FlatList
              data={recap.media}
              keyExtractor={(m) => m.url}
              horizontal
              pagingEnabled
              showsHorizontalScrollIndicator={false}
              onMomentumScrollEnd={(e) => setIndex(Math.round(e.nativeEvent.contentOffset.x / Math.max(1, width)))}
              renderItem={({ item }) => {
                const uri = absolute(item.url)!;
                if (item.kind === 'VIDEO') {
                  const poster = videoPoster(uri);
                  return (
                    <Pressable onPress={() => void WebBrowser.openBrowserAsync(uri)} accessibilityRole="button" accessibilityLabel={tr('recaps.playVideo')} style={{ width, height: width * 1.25, alignItems: 'center', justifyContent: 'center' }}>
                      {poster ? <Image source={{ uri: poster }} style={{ position: 'absolute', width, height: width * 1.25 }} contentFit="cover" /> : null}
                      <View style={{ width: 64, height: 64, borderRadius: 32, backgroundColor: 'rgba(0,0,0,0.55)', alignItems: 'center', justifyContent: 'center' }}>
                        <Ionicons name="play" size={32} color="#fff" />
                      </View>
                    </Pressable>
                  );
                }
                return <Image source={{ uri }} style={{ width, height: width * 1.25 }} contentFit="cover" accessibilityIgnoresInvertColors />;
              }}
            />
          ) : (
            <View style={{ aspectRatio: 0.8 }} />
          )}
          {recap.media.length > 1 ? (
            <View style={{ position: 'absolute', right: 8, top: 8, borderRadius: 999, paddingHorizontal: 8, paddingVertical: 2, backgroundColor: 'rgba(0,0,0,0.55)' }}>
              <Text variant="caption" weight="semibold" style={{ color: '#fff' }}>{`${index + 1}/${recap.media.length}`}</Text>
            </View>
          ) : null}
        </View>
      ) : null}

      <View style={{ padding: t.space[3], gap: t.space[2] }}>
        {showActivity ? (
          <Pressable onPress={() => router.push(`/activities/${encodeURIComponent(recap.activity.slug)}`)} accessibilityRole="link" testID="recap-activity" style={{ alignSelf: 'flex-start', maxWidth: '100%', flexDirection: 'row', alignItems: 'center', gap: 4, borderRadius: 999, paddingHorizontal: 10, paddingVertical: 4, backgroundColor: t.colors.background }}>
            <Text variant="caption">📍</Text>
            <Text variant="caption" weight="bold" numberOfLines={1} style={{ flexShrink: 1 }}>{recap.activity.title}</Text>
          </Pressable>
        ) : null}
        {recap.caption ? <Text style={{ lineHeight: 21 }}>{recap.caption}</Text> : null}
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 6 }}>
          {RECAP_REACTIONS.map((e) => {
            const on = state.mine.includes(e);
            return (
              <Pressable key={e} onPress={() => void react(e)} accessibilityRole="button" accessibilityState={{ selected: on }} accessibilityLabel={tr('recaps.react', { emoji: e })} style={{ minHeight: 36, flexDirection: 'row', alignItems: 'center', gap: 4, borderRadius: 999, paddingHorizontal: 10, borderWidth: 1, borderColor: on ? t.colors.primary : t.colors.border, backgroundColor: on ? t.colors.background : 'transparent' }}>
                <Text>{e}</Text>
                {state.reactions[e] ? <Text variant="caption" weight={on ? 'bold' : 'regular'}>{state.reactions[e]}</Text> : null}
              </Pressable>
            );
          })}
          <View style={{ flex: 1 }} />
          <Pressable onPress={onOpen ?? (() => router.push(recapPath(recap) as never))} accessibilityRole="button" accessibilityLabel={tr('recaps.commentsCount', { count: recap.comments })} hitSlop={6} style={{ minHeight: 36, justifyContent: 'center', paddingHorizontal: 6 }} testID="recap-comments">
            <Text weight="semibold">{`💬 ${recap.comments}`}</Text>
          </Pressable>
          <Pressable onPress={share} accessibilityRole="button" accessibilityLabel={tr('common.share')} hitSlop={6} style={{ minHeight: 36, justifyContent: 'center', paddingHorizontal: 6 }}>
            <Ionicons name="share-outline" size={20} color={t.colors.text} />
          </Pressable>
        </View>
        {note ? <Text variant="caption" tone="muted" accessibilityLiveRegion="polite">{note}</Text> : null}
      </View>
      <ReportSheet
        visible={reporting}
        title={tr('happening.report')}
        body={tr('report.body')}
        reasons={reasons}
        onClose={() => setReporting(false)}
        onSubmit={async (reason) => {
          await api.report('RECAP', recap.id, reason, recap.activity.slug);
          Alert.alert(tr('report.thanksTitle'), tr('report.thanksBody'));
        }}
      />
    </View>
  );
}

/** The same five reasons as reporting a chat message: shown in the member's language, sent in English. */
export function useReportReasons() {
  const { t: tr } = useTranslation();
  return useMemo(() => CHAT_REPORT_REASONS.map((key) => ({ key, label: tr(`report.reason.${key}`), sendAs: tr(`report.reason.${key}`, { lng: 'en' }) })), [tr]);
}
