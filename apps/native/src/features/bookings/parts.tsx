import { Image } from 'expo-image';
import { sized } from '@/core/images';
import { router } from 'expo-router';
import { type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { ActivityIndicator, Pressable, RefreshControl, ScrollView, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { errorMessage } from '@/core/errors';
import { openLink } from '@/core/links';
import { Button, Card, OfflineBanner, Text, useTheme } from '@/ui';
import { BackButton } from '@/ui/AccountButton';
import { usePullRefresh } from '@/ui/usePullRefresh';
import { absoluteLink } from '../account/data';
import { absolute } from '../impact/data';
import type { Tone } from './data';

/** Opens a website path from a booking row: in the app when it has that screen, otherwise in the in-app browser. */
export function openPath(path: string | null | undefined) {
  const url = absoluteLink(path ?? null);
  if (url) void openLink(url, router);
}

/** A screen with a back button, a title, tabs with counts, pull to refresh, and loading and error states. */
export function TabbedList<T extends string>({
  testID,
  title,
  tabs,
  tab,
  onTab,
  count,
  query,
  empty,
  children,
}: {
  testID: string;
  title: string;
  tabs: readonly T[];
  tab: T;
  onTab: (tab: T) => void;
  count: (tab: T) => number | null;
  query: { isError: boolean; error: unknown; data: unknown; refetch: () => Promise<unknown> };
  empty: string;
  children: ReactNode[];
}) {
  const t = useTheme();
  const { t: tr } = useTranslation();
  const pull = usePullRefresh(async () => {
    await query.refetch();
  });
  return (
    <SafeAreaView edges={['top']} style={{ flex: 1, backgroundColor: t.colors.background }} testID={testID}>
      <OfflineBanner />
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: t.space[2], paddingHorizontal: t.space[3], paddingVertical: t.space[2] }}>
        <BackButton />
        <Text variant="title" accessibilityRole="header">{title}</Text>
      </View>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ paddingHorizontal: t.space[3] }} style={{ flexGrow: 0, borderBottomWidth: 1, borderBottomColor: t.colors.border }} accessibilityRole="tablist">
        {tabs.map((key) => {
          const on = key === tab;
          const n = count(key);
          return (
            <Pressable key={key} onPress={() => onTab(key)} accessibilityRole="tab" accessibilityState={{ selected: on }} testID={`${testID}-tab-${key}`} style={{ minHeight: 48, flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: t.space[3], borderBottomWidth: 2, borderBottomColor: on ? t.colors.primary : 'transparent' }}>
              <Text weight={on ? 'bold' : 'regular'} tone={on ? 'default' : 'muted'}>{tr(`bookings.tab.${key as string}`)}</Text>
              {n !== null ? <Text variant="caption" tone="faint">{n}</Text> : null}
            </Pressable>
          );
        })}
      </ScrollView>
      <ScrollView refreshControl={<RefreshControl {...pull} tintColor={t.colors.primary} />} contentContainerStyle={{ padding: t.space[4], gap: t.space[3], paddingBottom: t.space[8] }}>
        {query.isError && !query.data ? (
          <Card>
            <Text>{errorMessage(query.error)}</Text>
            <Button label={tr('common.retry')} variant="secondary" onPress={() => void query.refetch()} />
          </Card>
        ) : !query.data ? (
          <ActivityIndicator style={{ marginTop: t.space[6] }} color={t.colors.primary} accessibilityLabel={tr('common.loading')} />
        ) : children.length ? (
          children
        ) : (
          <Card>
            <Text tone="muted">{empty}</Text>
          </Card>
        )}
      </ScrollView>
    </SafeAreaView>
  );
}

const TONE_COLOURS: Record<Tone, { bg: string; fg: string }> = {
  success: { bg: '#e7f6ee', fg: '#047857' },
  danger: { bg: '#fdecef', fg: '#be123c' },
  muted: { bg: '#eef0f4', fg: '#4b5563' },
  default: { bg: '#fff4e0', fg: '#92400e' },
};

/** One booking: picture, title, a few lines of detail, and its state as a coloured label. */
export function BookingCard({ image, title, lines, state, tone, note, onPress, testID, children }: { image: string | null; title: string; lines: (string | null | undefined)[]; state: string; tone: Tone; note?: string | null; onPress?: () => void; testID?: string; children?: ReactNode }) {
  const t = useTheme();
  const colours = TONE_COLOURS[tone];
  const uri = absolute(image);
  const body = (
    <Card style={{ padding: 0, overflow: 'hidden' }}>
      <View style={{ flexDirection: 'row', gap: t.space[3], padding: t.space[3] }}>
        {uri ? <Image source={{ uri: sized(uri, 72) }} style={{ width: 72, height: 72, borderRadius: 10, backgroundColor: t.colors.border }} contentFit="cover" accessibilityIgnoresInvertColors /> : null}
        <View style={{ flex: 1, gap: 3 }}>
          <Text weight="semibold" numberOfLines={2}>{title}</Text>
          {lines.filter(Boolean).map((line, i) => (
            <Text key={i} variant="caption" tone="muted" numberOfLines={2}>{line}</Text>
          ))}
          <View style={{ alignSelf: 'flex-start', marginTop: 2, borderRadius: 999, paddingHorizontal: 8, paddingVertical: 2, backgroundColor: colours.bg }}>
            <Text variant="caption" weight="bold" style={{ color: colours.fg }}>{state}</Text>
          </View>
          {note ? <Text variant="caption" tone="muted">{note}</Text> : null}
        </View>
      </View>
      {children ? <View style={{ paddingHorizontal: t.space[3], paddingBottom: t.space[3], gap: t.space[2] }}>{children}</View> : null}
    </Card>
  );
  return onPress ? (
    <Pressable onPress={onPress} accessibilityRole="button" accessibilityLabel={`${title}, ${state}`} testID={testID}>
      {body}
    </Pressable>
  ) : (
    body
  );
}
