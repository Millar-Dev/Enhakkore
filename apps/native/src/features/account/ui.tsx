import Ionicons from '@expo/vector-icons/Ionicons';
import { Image } from 'expo-image';
import { type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { ActivityIndicator, Pressable, RefreshControl, ScrollView, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { errorMessage } from '@/core/errors';
import { sized } from '@/core/images';
import { Button, Card, OfflineBanner, Text, useTheme } from '@/ui';
import { BackButton } from '@/ui/AccountButton';
import { usePullRefresh } from '@/ui/usePullRefresh';
import { tap } from '../host/parts';
import { absolute } from '../impact/data';

/** Small building blocks shared by the My Account screens: page shell, chip tabs, pills, tiles. */

type Query = { isError: boolean; error: unknown; data: unknown; refetch: () => Promise<unknown> };

/** Back button, title, optional right-hand action, pull to refresh. Shows the cached copy at once. */
export function AccountPage({ title, subtitle, right, testID, refresh, children, top }: { title: string; subtitle?: string; right?: ReactNode; testID: string; refresh?: () => Promise<unknown>; children: ReactNode; top?: ReactNode }) {
  const t = useTheme();
  const pull = usePullRefresh(async () => {
    await refresh?.();
  });
  return (
    <SafeAreaView edges={['top']} style={{ flex: 1, backgroundColor: t.colors.background }} testID={testID}>
      <OfflineBanner />
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: t.space[2], paddingHorizontal: t.space[3], paddingVertical: t.space[2] }}>
        <BackButton />
        <View style={{ flex: 1 }}>
          <Text variant="title" accessibilityRole="header" numberOfLines={1}>
            {title}
          </Text>
          {subtitle ? (
            <Text variant="caption" tone="muted" numberOfLines={1}>
              {subtitle}
            </Text>
          ) : null}
        </View>
        {right}
      </View>
      {top}
      <ScrollView
        keyboardShouldPersistTaps="handled"
        refreshControl={refresh ? <RefreshControl {...pull} tintColor={t.colors.primary} /> : undefined}
        contentContainerStyle={{ padding: t.space[4], gap: t.space[3], paddingBottom: t.space[10] }}
      >
        {children}
      </ScrollView>
    </SafeAreaView>
  );
}

/** First load only: a spinner, or the error with Retry. Once anything is cached, the content shows instead. */
export function Loading({ query }: { query: Query }) {
  const t = useTheme();
  const { t: tr } = useTranslation();
  if (query.isError && !query.data) {
    return (
      <Card>
        <Text>{errorMessage(query.error)}</Text>
        <Button label={tr('common.retry')} variant="secondary" onPress={() => void query.refetch()} />
      </Card>
    );
  }
  return <ActivityIndicator style={{ marginTop: t.space[6] }} color={t.colors.primary} accessibilityLabel={tr('common.loading')} />;
}

/** Horizontal chip tabs with counts; the chosen one in navy. */
export function ChipTabs<K extends string>({ items, value, onChange, testID }: { items: { key: K; label: string; count?: number | null }[]; value: K; onChange: (key: K) => void; testID: string }) {
  const t = useTheme();
  return (
    <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ flexGrow: 0 }} contentContainerStyle={{ gap: 8, paddingHorizontal: t.space[4], paddingVertical: t.space[2] }} accessibilityRole="tablist">
      {items.map((item) => {
        const on = item.key === value;
        return (
          <Pressable
            key={item.key}
            onPress={() => {
              tap();
              onChange(item.key);
            }}
            accessibilityRole="tab"
            accessibilityState={{ selected: on }}
            testID={`${testID}-${item.key}`}
            style={({ pressed }) => ({ minHeight: 40, flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 14, borderRadius: 999, borderWidth: 1, borderColor: on ? t.colors.primary : t.colors.border, backgroundColor: on ? t.colors.primary : t.colors.surface, opacity: pressed ? 0.85 : 1 })}
          >
            <Text variant="label" weight="semibold" style={{ color: on ? t.colors.onPrimary : t.colors.text }}>
              {item.label}
            </Text>
            {item.count != null ? (
              <View style={{ minWidth: 20, paddingHorizontal: 6, borderRadius: 10, backgroundColor: on ? t.colors.highlight : t.colors.surfaceRaised, alignItems: 'center' }}>
                <Text variant="caption" weight="bold" style={{ color: on ? t.colors.onHighlight : t.colors.textMuted }}>
                  {item.count}
                </Text>
              </View>
            ) : null}
          </Pressable>
        );
      })}
    </ScrollView>
  );
}

const PILL: Record<'success' | 'default' | 'muted' | 'danger', { bg: string; fg: string }> = {
  success: { bg: '#e7f6ee', fg: '#047857' },
  danger: { bg: '#fdecef', fg: '#be123c' },
  muted: { bg: '#eef0f4', fg: '#4b5563' },
  default: { bg: '#fff4e0', fg: '#92400e' },
};

export function StatusPill({ label, tone }: { label: string; tone: keyof typeof PILL }) {
  const c = PILL[tone];
  return (
    <View style={{ alignSelf: 'flex-start', borderRadius: 999, paddingHorizontal: 8, paddingVertical: 2, backgroundColor: c.bg }}>
      <Text variant="caption" weight="bold" style={{ color: c.fg }}>
        {label}
      </Text>
    </View>
  );
}

/** A picture (or an icon on navy), a title, lines of detail, and whatever goes on the right. */
export function RowCard({ image, icon, title, lines, right, onPress, testID, children }: { image?: string | null; icon?: keyof typeof Ionicons.glyphMap; title: string; lines?: (string | null | undefined | false)[]; right?: ReactNode; onPress?: () => void; testID?: string; children?: ReactNode }) {
  const t = useTheme();
  const uri = absolute(image ?? null);
  const body = (
    <View style={{ borderRadius: t.radius.card, borderWidth: 1, borderColor: t.colors.border, backgroundColor: t.colors.surface, padding: t.space[3], gap: t.space[2] }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: t.space[3] }}>
        {uri ? (
          <Image source={{ uri: sized(uri, 56) }} style={{ width: 56, height: 56, borderRadius: 12, backgroundColor: t.colors.border }} contentFit="cover" accessibilityIgnoresInvertColors />
        ) : icon ? (
          <View style={{ width: 56, height: 56, borderRadius: 12, alignItems: 'center', justifyContent: 'center', backgroundColor: t.colors.surfaceInverse }}>
            <Ionicons name={icon} size={24} color={t.colors.highlight} />
          </View>
        ) : null}
        <View style={{ flex: 1, gap: 2 }}>
          <Text weight="semibold" numberOfLines={2}>
            {title}
          </Text>
          {(lines ?? []).filter(Boolean).map((line, i) => (
            <Text key={i} variant="caption" tone="muted" numberOfLines={2}>
              {line as string}
            </Text>
          ))}
        </View>
        {right}
        {onPress ? <Ionicons name="chevron-forward" size={18} color={t.colors.textFaint} /> : null}
      </View>
      {children}
    </View>
  );
  return onPress ? (
    <Pressable onPress={onPress} accessibilityRole="button" accessibilityLabel={title} testID={testID} style={({ pressed }) => ({ opacity: pressed ? 0.85 : 1 })}>
      {body}
    </Pressable>
  ) : (
    <View testID={testID}>{body}</View>
  );
}

/** A big number with a caption, for dashboards. */
export function StatTile({ value, label, accent }: { value: number | string; label: string; accent?: boolean }) {
  const t = useTheme();
  return (
    <View style={{ flexGrow: 1, flexBasis: '45%', padding: t.space[3], borderRadius: 18, backgroundColor: accent ? t.colors.highlight : t.colors.surface, borderWidth: accent ? 0 : 1, borderColor: t.colors.border }}>
      <Text variant="title" style={{ color: accent ? t.colors.onHighlight : t.colors.text }}>
        {value}
      </Text>
      <Text variant="caption" style={{ color: accent ? t.colors.onHighlight : t.colors.textMuted }}>
        {label}
      </Text>
    </View>
  );
}

/** A square quick-action tile: icon over a short label. */
export function ActionTile({ icon, label, onPress, testID, badge }: { icon: keyof typeof Ionicons.glyphMap; label: string; onPress: () => void; testID?: string; badge?: number }) {
  const t = useTheme();
  return (
    <Pressable
      onPress={() => {
        tap();
        onPress();
      }}
      accessibilityRole="button"
      accessibilityLabel={label}
      testID={testID}
      style={({ pressed }) => ({ width: '31%', flexGrow: 1, minHeight: 80, alignItems: 'center', justifyContent: 'center', gap: 6, borderRadius: 18, backgroundColor: t.colors.surfaceRaised, borderWidth: 1, borderColor: t.colors.border, transform: [{ scale: pressed ? 0.97 : 1 }] })}
    >
      <Ionicons name={icon} size={22} color={t.colors.text} />
      <Text variant="caption" weight="semibold" numberOfLines={1}>
        {label}
      </Text>
      {badge ? (
        <View style={{ position: 'absolute', top: 8, right: 10, minWidth: 20, paddingHorizontal: 6, borderRadius: 10, backgroundColor: t.colors.highlight, alignItems: 'center' }}>
          <Text variant="caption" weight="bold" style={{ color: t.colors.onHighlight }}>
            {badge}
          </Text>
        </View>
      ) : null}
    </Pressable>
  );
}

/** Section heading inside a page. */
export function SectionTitle({ children, count }: { children: string; count?: number }) {
  return (
    <Text variant="label" tone="muted" accessibilityRole="header" style={{ marginTop: 4 }}>
      {children}
      {count != null ? ` · ${count}` : ''}
    </Text>
  );
}

/** A friendly empty state with an optional next step. */
export function Empty({ icon, text, action, onAction }: { icon: keyof typeof Ionicons.glyphMap; text: string; action?: string; onAction?: () => void }) {
  const t = useTheme();
  return (
    <View style={{ alignItems: 'center', gap: t.space[3], padding: t.space[6], borderRadius: t.radius.card, backgroundColor: t.colors.surfaceRaised }}>
      <Ionicons name={icon} size={32} color={t.colors.highlightText} />
      <Text tone="muted" center>
        {text}
      </Text>
      {action && onAction ? <Button label={action} variant="secondary" full={false} onPress={onAction} /> : null}
    </View>
  );
}
