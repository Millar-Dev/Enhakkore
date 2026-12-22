import type { MemberPass } from '@enhakkore/api-client';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Image } from 'expo-image';
import { router } from 'expo-router';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ActivityIndicator, RefreshControl, ScrollView, View, useWindowDimensions } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { api } from '@/core/api';
import { errorMessage } from '@/core/errors';
import { Button, Card, OfflineBanner, Text, useTheme, statusColours } from '@/ui';
import { BackButton } from '@/ui/AccountButton';
import { usePullRefresh } from '@/ui/usePullRefresh';
import { absolute } from '../impact/data';
import { PASS_TABS, type PassTab, passWhen, passesFor, toneFor } from './data';
import { QrCode } from './QrCode';
import { BookingCard, TabbedList } from './parts';

const PASSES_KEY = ['bookings', 'passes'] as const;

/** My Passes. The list is kept on the phone, so a pass still opens without signal at the door. */
export function PassesScreen() {
  const { t: tr, i18n } = useTranslation();
  const [tab, setTab] = useState<PassTab>('active');
  const query = useQuery({ queryKey: PASSES_KEY, queryFn: () => api.passes.mine() });
  const rows = query.data?.items ?? [];
  return (
    <TabbedList testID="passes-screen" title={tr('bookings.passes.title')} tabs={PASS_TABS} tab={tab} onTab={setTab} count={(k) => (query.data ? passesFor(rows, k).length : null)} query={query} empty={tr(`bookings.passes.empty.${tab}`)}>
      {passesFor(rows, tab).map((p) => (
        <BookingCard
          key={p.id}
          image={p.image ?? null}
          title={p.title}
          lines={[passWhen(p.startsAt, i18n.language), p.location, tr('bookings.reference', { ref: p.reference })]}
          state={tr(`bookings.state.${p.status}`, { defaultValue: p.status })}
          tone={toneFor(p.status)}
          onPress={() => router.push(`/account/passes/${encodeURIComponent(p.reference)}` as never)}
          testID={`pass-${p.reference}`}
        />
      ))}
    </TabbedList>
  );
}

/** One pass, big enough to scan. Shown from the saved list first, then refreshed. */
export function PassScreen({ reference }: { reference: string }) {
  const t = useTheme();
  const { t: tr, i18n } = useTranslation();
  const qc = useQueryClient();
  const { width } = useWindowDimensions();
  const saved = qc.getQueryData<{ items: MemberPass[] }>(PASSES_KEY)?.items.find((p) => p.reference.toUpperCase() === reference.toUpperCase());
  const query = useQuery({ queryKey: [...PASSES_KEY, reference.toUpperCase()], queryFn: () => api.passes.get(reference), placeholderData: saved });
  const pull = usePullRefresh(async () => {
    await query.refetch();
  });
  const p = query.data;
  const size = Math.min(width - 96, 320);

  return (
    <SafeAreaView edges={['top']} style={{ flex: 1, backgroundColor: t.colors.background }} testID="pass-screen">
      <OfflineBanner />
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: t.space[2], paddingHorizontal: t.space[3], paddingVertical: t.space[2] }}>
        <BackButton />
        <Text variant="title" accessibilityRole="header">{tr('bookings.passes.one')}</Text>
      </View>
      <ScrollView refreshControl={<RefreshControl {...pull} tintColor={t.colors.primary} />} contentContainerStyle={{ padding: t.space[4], gap: t.space[4], paddingBottom: t.space[8] }}>
        {!p ? (
          query.isError ? (
            <Card>
              <Text>{errorMessage(query.error)}</Text>
              <Button label={tr('common.retry')} variant="secondary" onPress={() => void query.refetch()} />
            </Card>
          ) : (
            <ActivityIndicator style={{ marginTop: t.space[6] }} color={t.colors.primary} accessibilityLabel={tr('common.loading')} />
          )
        ) : (
          <Card style={{ padding: 0, overflow: 'hidden' }}>
            {absolute(p.image) ? <Image source={{ uri: absolute(p.image)! }} style={{ width: '100%', height: 140 }} contentFit="cover" accessibilityIgnoresInvertColors /> : null}
            <View style={{ padding: t.space[4], gap: t.space[3], alignItems: 'center' }}>
              <Text variant="heading" center>{p.title}</Text>
              {passWhen(p.startsAt, i18n.language) ? <Text tone="muted" center>{passWhen(p.startsAt, i18n.language)}</Text> : null}
              {p.location ? <Text tone="muted" center>{p.location}</Text> : null}
              {p.qrValue ? (
                <View style={{ padding: t.space[3], backgroundColor: '#ffffff', borderRadius: 16 }}>
                  <QrCode value={p.qrValue} size={size} label={tr('bookings.passes.qrLabel', { title: p.title })} />
                </View>
              ) : (
                <Card style={{ alignSelf: 'stretch' }}>
                  <Text center>{p.status === 'VALID' && p.verification === 'MANUAL' ? tr('bookings.passes.manual') : tr(`bookings.passes.why.${p.status}`, { defaultValue: tr(`bookings.state.${p.status}`, { defaultValue: p.status }) })}</Text>
                </Card>
              )}
              <Text weight="bold" style={{ letterSpacing: 2, fontSize: 20 }} selectable>{p.reference}</Text>
              <Text>{p.holderName}</Text>
              <View style={{ borderRadius: 999, paddingHorizontal: 10, paddingVertical: 3, backgroundColor: statusColours(t, toneFor(p.status) === 'success' ? 'success' : 'muted').bg }}>
                <Text variant="caption" weight="bold" style={{ color: statusColours(t, toneFor(p.status) === 'success' ? 'success' : 'muted').fg }}>
                  {p.status === 'CHECKED_IN' && p.checkedInAt ? tr('bookings.passes.checkedInAt', { time: new Date(p.checkedInAt).toLocaleString(i18n.language, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) }) : tr(`bookings.state.${p.status}`, { defaultValue: p.status })}
                </Text>
              </View>
              {p.qrValue ? <Text variant="caption" tone="muted" center>{tr('bookings.passes.howTo')}</Text> : null}
            </View>
          </Card>
        )}
      </ScrollView>
    </SafeAreaView>
  );
}
