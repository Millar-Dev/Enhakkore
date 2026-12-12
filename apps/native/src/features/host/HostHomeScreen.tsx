import Ionicons from '@expo/vector-icons/Ionicons';
import { useQueryClient } from '@tanstack/react-query';
import { Image } from 'expo-image';
import { sized } from '@/core/images';
import { router } from 'expo-router';
import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ActivityIndicator, Alert, Pressable, RefreshControl, ScrollView, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { errorMessage } from '@/core/errors';
import { Button, Card, OfflineBanner, Text, useTheme } from '@/ui';
import { BackButton } from '@/ui/AccountButton';
import { KindPicker } from './BuilderScreen';
import { deleteDraft, hostKeys, readLocalCopy, useHostConfig, useHostDrafts, useMyListings, writeLocalCopy } from './data';
import { GROUPS, optionsIn, type Draft } from './form';
import { Sheet, tap } from './parts';

const STATUS_TONE: Record<string, 'success' | 'default' | 'muted' | 'danger'> = {
  PUBLISHED: 'success',
  PENDING_REVIEW: 'default',
  PRIVATE: 'muted',
  DRAFT: 'muted',
  REJECTED: 'danger',
  CANCELLED: 'danger',
};

/** Create & Host: start something new, pick up a draft, or see what you host. */
export function HostHomeScreen() {
  const t = useTheme();
  const { t: tr } = useTranslation();
  const qc = useQueryClient();
  const config = useHostConfig();
  const drafts = useHostDrafts();
  const mine = useMyListings();
  const [group, setGroup] = useState<string | null>(null);
  const local = useMemo(() => {
    const c = readLocalCopy();
    // A phone-only copy that never reached the account (no draft id).
    return c && !c.draftId && c.f.optionKey ? c : null;
  }, []);

  const options = config.data?.options ?? [];
  const groups = GROUPS.map((g) => ({ ...g, options: optionsIn(options, g.key) })).filter((g) => g.options.length > 0);
  const inGroup = group ? optionsIn(options, group) : [];
  const labelFor = (key: string) => options.find((o) => o.key === key);

  const start = (kind: string) => {
    setGroup(null);
    router.push({ pathname: '/host/new', params: { kind } } as never);
  };
  const remove = (d: Draft) => {
    Alert.alert(tr('host.home.deleteTitle'), tr('host.home.deleteBody', { title: d.title || tr('host.untitled') }), [
      { text: tr('common.cancel'), style: 'cancel' },
      {
        text: tr('host.home.delete'),
        style: 'destructive',
        onPress: () => {
          qc.setQueryData<Draft[]>(hostKeys.drafts, (cur) => cur?.filter((x) => x.id !== d.id));
          deleteDraft(d.id).catch((e) => {
            Alert.alert(errorMessage(e));
            void qc.invalidateQueries({ queryKey: hostKeys.drafts });
          });
        },
      },
    ]);
  };

  return (
    <SafeAreaView edges={['top']} style={{ flex: 1, backgroundColor: t.colors.background }} testID="host-home">
      <OfflineBanner />
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: t.space[2], paddingHorizontal: t.space[3], paddingVertical: t.space[2] }}>
        <BackButton />
        <Text variant="heading" accessibilityRole="header">{tr('host.title')}</Text>
      </View>
      <ScrollView
        contentContainerStyle={{ padding: t.space[4], paddingTop: t.space[1], gap: t.space[5], paddingBottom: t.space[10] }}
        refreshControl={<RefreshControl refreshing={false} onRefresh={() => void Promise.all([config.refetch(), drafts.refetch(), mine.refetch()])} />}
      >
        <View style={{ gap: 4 }}>
          <Text variant="title">{tr('host.home.headline')}</Text>
          <Text tone="muted">{tr('host.home.sub')}</Text>
        </View>

        {config.isError && !config.data ? (
          <Card>
            <Text>{tr('host.loadError')}</Text>
            <Button label={tr('common.retry')} variant="secondary" onPress={() => void config.refetch()} />
          </Card>
        ) : !config.data ? (
          <ActivityIndicator color={t.colors.primary} accessibilityLabel={tr('common.loading')} />
        ) : (
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 10 }}>
            {groups.map((g) => (
              <Pressable
                key={g.key}
                onPress={() => {
                  tap();
                  if (g.options.length === 1) start(g.options[0]!.key);
                  else setGroup(g.key);
                }}
                accessibilityRole="button"
                accessibilityLabel={tr(`host.groups.${g.key}`)}
                testID={`host-group-${g.key}`}
                style={({ pressed }) => ({ width: '31%', flexGrow: 1, minHeight: 104, padding: t.space[3], borderRadius: 20, justifyContent: 'space-between', backgroundColor: t.colors.surfaceRaised, transform: [{ scale: pressed ? 0.97 : 1 }] })}
              >
                <Text style={{ fontSize: 28 }}>{g.icon}</Text>
                <View>
                  <Text weight="bold" numberOfLines={1}>{tr(`host.groups.${g.key}`)}</Text>
                  <Text variant="caption" tone="muted">{tr('host.home.kinds', { count: g.options.length })}</Text>
                </View>
              </Pressable>
            ))}
          </View>
        )}

        {local ? (
          <Pressable onPress={() => router.push('/host/new?resume=local' as never)} accessibilityRole="button" testID="host-local" style={{ flexDirection: 'row', alignItems: 'center', gap: 12, padding: t.space[3], borderRadius: 18, borderWidth: 1, borderColor: t.colors.borderStrong }}>
            <Ionicons name="phone-portrait-outline" size={20} color={t.colors.text} />
            <View style={{ flex: 1 }}>
              <Text weight="semibold" numberOfLines={1}>{local.f.title || tr('host.untitled')}</Text>
              <Text variant="caption" tone="muted">{tr('host.home.localCopy')}</Text>
            </View>
            <Pressable onPress={() => { writeLocalCopy(null); router.replace('/host' as never); }} hitSlop={8} accessibilityRole="button" accessibilityLabel={tr('host.home.delete')}>
              <Ionicons name="close" size={18} color={t.colors.textMuted} />
            </Pressable>
          </Pressable>
        ) : null}

        {drafts.data?.length ? (
          <View style={{ gap: t.space[2] }}>
            <Text variant="heading">{tr('host.home.drafts')}</Text>
            {drafts.data.map((d) => {
              const opt = labelFor(d.optionKey);
              return (
                <Pressable key={d.id} onPress={() => router.push({ pathname: '/host/new', params: { draft: d.id } } as never)} onLongPress={() => remove(d)} accessibilityRole="button" accessibilityHint={tr('host.home.draftHint')} testID={`host-draft-${d.id}`} style={{ flexDirection: 'row', alignItems: 'center', gap: 12, padding: t.space[3], borderRadius: 18, backgroundColor: t.colors.surface, borderWidth: 1, borderColor: t.colors.border }}>
                  <View style={{ width: 44, height: 44, borderRadius: 12, overflow: 'hidden', backgroundColor: t.colors.surfaceRaised, alignItems: 'center', justifyContent: 'center' }}>
                    {d.data.coverImage ? <Image source={{ uri: sized(d.data.coverImage, 44) }} style={{ width: 44, height: 44 }} contentFit="cover" /> : <Text style={{ fontSize: 20 }}>{opt?.icon ?? '📝'}</Text>}
                  </View>
                  <View style={{ flex: 1 }}>
                    <Text weight="semibold" numberOfLines={1}>{d.title || tr('host.untitled')}</Text>
                    <Text variant="caption" tone="muted" numberOfLines={1}>{[opt?.label, tr('host.home.edited', { when: new Date(d.updatedAt).toLocaleDateString() })].filter(Boolean).join(' · ')}</Text>
                  </View>
                  <Pressable onPress={() => remove(d)} hitSlop={8} accessibilityRole="button" accessibilityLabel={tr('host.home.delete')} testID={`host-draft-delete-${d.id}`}>
                    <Ionicons name="trash-outline" size={18} color={t.colors.textMuted} />
                  </Pressable>
                </Pressable>
              );
            })}
          </View>
        ) : null}

        <View style={{ gap: t.space[2] }}>
          <Text variant="heading">{tr('host.home.mine')}</Text>
          {mine.isLoading ? (
            <ActivityIndicator color={t.colors.primary} />
          ) : mine.data?.length ? (
            mine.data.map((m) => (
              <Pressable key={`${m.type}-${m.id}`} onPress={() => router.push(m.url as never)} accessibilityRole="link" testID={`host-mine-${m.slug}`} style={{ flexDirection: 'row', alignItems: 'center', gap: 12, padding: t.space[3], borderRadius: 18, backgroundColor: t.colors.surface, borderWidth: 1, borderColor: t.colors.border }}>
                <View style={{ width: 44, height: 44, borderRadius: 12, overflow: 'hidden', backgroundColor: t.colors.surfaceRaised }}>
                  {m.image ? <Image source={{ uri: sized(m.image, 44) }} style={{ width: 44, height: 44 }} contentFit="cover" /> : null}
                </View>
                <View style={{ flex: 1 }}>
                  <Text weight="semibold" numberOfLines={1}>{m.title}</Text>
                  <Text variant="caption" tone="muted" numberOfLines={1}>{[m.type === 'EVENT' ? tr('host.home.event') : tr('host.home.activity'), m.startsAt ? new Date(m.startsAt).toLocaleDateString() : ''].filter(Boolean).join(' · ')}</Text>
                </View>
                <Text variant="caption" weight="bold" tone={STATUS_TONE[m.status] ?? 'muted'}>{tr(`host.status.${m.status}`, { defaultValue: m.status })}</Text>
              </Pressable>
            ))
          ) : (
            <Text tone="muted">{tr('host.home.none')}</Text>
          )}
        </View>
      </ScrollView>

      <Sheet visible={!!group} title={group ? tr(`host.groups.${group}`) : ''} onClose={() => setGroup(null)} testID="host-group-sheet">
        <KindPicker options={inGroup} onPick={(o) => start(o.key)} />
      </Sheet>
    </SafeAreaView>
  );
}
