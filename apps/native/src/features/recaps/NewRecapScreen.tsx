import Ionicons from '@expo/vector-icons/Ionicons';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Image } from 'expo-image';
import { router } from 'expo-router';
import { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ActivityIndicator, Pressable, ScrollView, TextInput, View } from 'react-native';
import { KeyboardAvoidingView } from 'react-native-keyboard-controller';
import { SafeAreaView } from 'react-native-safe-area-context';
import { api } from '@/core/api';
import { errorMessage } from '@/core/errors';
import { uploadFile } from '@/core/upload';
import { Button, Card, OfflineBanner, Switch, Text, useTheme } from '@/ui';
import { BackButton } from '@/ui/AccountButton';
import { MAX_ITEMS, MAX_VIDEOS, type Planned, type Problem, newClientKey, planSelection, resizeFor } from './compose';
import { heldForReview } from '@/features/moderation/HeldPostSheet';

type Item = { local: string; kind: 'IMAGE' | 'VIDEO'; url: string | null; progress: number; error: string | null; plan: Planned };

/** Photos become JPEG, at most 2048 px on the long side: HEIC is accepted and the upload stays light. */
async function prepare(plan: Planned): Promise<{ uri: string; size: number }> {
  if (plan.kind === 'VIDEO') return { uri: plan.uri, size: plan.size };
  const { manipulateAsync, SaveFormat } = await import('expo-image-manipulator');
  const resize = resizeFor(plan.width, plan.height);
  const out = await manipulateAsync(plan.uri, resize ? [{ resize }] : [], { compress: 0.85, format: SaveFormat.JPEG });
  return { uri: out.uri, size: 0 };
}

/**
 * Posting a recap from the phone: pick photos and short videos, add a
 * caption, choose whether it also shows in the activity's community, post.
 * Files upload as soon as they are picked; posting retries safely.
 */
export function NewRecapScreen({ activityId, title }: { activityId: string; title?: string }) {
  const t = useTheme();
  const { t: tr } = useTranslation();
  const qc = useQueryClient();
  const can = useQuery({ queryKey: ['recaps', 'eligibility', activityId], queryFn: () => api.recaps.eligibility(activityId) });
  const [items, setItems] = useState<Item[]>([]);
  const [caption, setCaption] = useState('');
  const [share, setShare] = useState(true);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const key = useRef(newClientKey());

  const update = (local: string, change: Partial<Item>) => setItems((list) => list.map((i) => (i.local === local ? { ...i, ...change } : i)));

  const upload = async (item: Item) => {
    update(item.local, { error: null, progress: 0 });
    try {
      const ready = await prepare(item.plan);
      const done = await uploadFile('RECAP_MEDIA', { uri: ready.uri, type: item.plan.mimeType, name: item.plan.name, size: ready.size || item.plan.size }, (p) => update(item.local, { progress: p }));
      update(item.local, { url: done.url, progress: 1 });
    } catch (error) {
      update(item.local, { error: errorMessage(error) });
    }
  };

  const describe = (problems: Problem[]) =>
    problems.length ? problems.map((p) => tr(`recaps.compose.problem.${p.key}`, { name: p.name, max: p.key === 'tooManyVideos' ? MAX_VIDEOS : MAX_ITEMS })).join('\n') : null;

  const pick = async () => {
    setNote(null);
    const ImagePicker = await import('expo-image-picker');
    const result = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ['images', 'videos'],
      allowsMultipleSelection: true,
      selectionLimit: Math.max(1, MAX_ITEMS - items.length),
      quality: 1,
      videoMaxDuration: 120,
    });
    if (result.canceled || !result.assets?.length) return;
    const { add, problems } = planSelection(result.assets, items.length, items.filter((i) => i.kind === 'VIDEO').length);
    setNote(describe(problems));
    const fresh: Item[] = add.map((plan, n) => ({ local: `${Date.now()}-${n}-${plan.uri}`, kind: plan.kind, url: null, progress: 0, error: null, plan }));
    setItems((list) => [...list, ...fresh]);
    // One at a time, so a slow connection is not shared between several files.
    for (const item of fresh) await upload(item);
  };

  const uploading = items.some((i) => !i.url && !i.error);
  const ready = items.filter((i) => i.url);
  const failed = items.some((i) => i.error);

  const post = async () => {
    setBusy(true);
    setNote(null);
    try {
      const recap = await api.recaps.create({
        activityId,
        caption: caption.trim(),
        media: ready.map((i) => ({ url: i.url!, kind: i.kind })),
        shareToCommunity: share,
        clientKey: key.current,
      });
      // Held for a moderator: nothing is added to the feed until it is approved.
      if (heldForReview(recap)) {
        router.back();
        return;
      }
      await qc.invalidateQueries({ queryKey: ['recaps'] });
      router.replace(`/recaps/${encodeURIComponent(recap.id)}` as never);
    } catch (error) {
      setNote(`${errorMessage(error)} ${tr('recaps.compose.kept')}`);
    } finally {
      setBusy(false);
    }
  };

  const field = { borderWidth: 1, borderColor: t.colors.border, borderRadius: 12, padding: t.space[3], color: t.colors.text, backgroundColor: t.colors.surface } as const;

  return (
    <SafeAreaView edges={['top', 'bottom']} style={{ flex: 1, backgroundColor: t.colors.background }} testID="new-recap-screen">
      <OfflineBanner />
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: t.space[2], paddingHorizontal: t.space[3], paddingVertical: t.space[2] }}>
        <BackButton />
        <View style={{ flex: 1 }}>
          <Text variant="heading" accessibilityRole="header">{tr('recaps.share')}</Text>
          {title ? <Text variant="caption" tone="muted" numberOfLines={1}>{title}</Text> : null}
        </View>
      </View>
      {can.isLoading ? (
        <ActivityIndicator style={{ marginTop: t.space[8] }} color={t.colors.primary} />
      ) : !can.data?.canPost ? (
        <Card style={{ margin: t.space[4] }}><Text>{can.data?.reason ?? (can.error ? errorMessage(can.error) : tr('recaps.compose.notAllowed'))}</Text></Card>
      ) : (
        <KeyboardAvoidingView style={{ flex: 1 }} behavior="padding">
          <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={{ padding: t.space[4], gap: t.space[4] }}>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: t.space[2] }}>
              {items.map((i) => (
                <View key={i.local} style={{ width: 96, height: 96, borderRadius: 12, overflow: 'hidden', backgroundColor: '#000' }}>
                  <Image source={{ uri: i.plan.uri }} style={{ width: '100%', height: '100%', opacity: i.url ? 1 : 0.5 }} contentFit="cover" accessibilityIgnoresInvertColors />
                  {i.kind === 'VIDEO' ? <Ionicons name="videocam" size={16} color="#fff" style={{ position: 'absolute', left: 6, bottom: 6 }} /> : null}
                  {!i.url && !i.error ? (
                    <View style={{ position: 'absolute', inset: 0, alignItems: 'center', justifyContent: 'center' }}>
                      <Text variant="caption" weight="bold" style={{ color: '#fff' }}>{`${Math.round(i.progress * 100)}%`}</Text>
                    </View>
                  ) : null}
                  {i.error ? (
                    <Pressable onPress={() => void upload(i)} accessibilityRole="button" accessibilityLabel={tr('recaps.compose.retryOne')} style={{ position: 'absolute', inset: 0, alignItems: 'center', justifyContent: 'center', backgroundColor: 'rgba(190,18,60,0.6)' }}>
                      <Ionicons name="refresh" size={22} color="#fff" />
                    </Pressable>
                  ) : null}
                  <Pressable onPress={() => setItems((list) => list.filter((x) => x.local !== i.local))} accessibilityRole="button" accessibilityLabel={tr('recaps.compose.removeOne')} hitSlop={6} style={{ position: 'absolute', right: 4, top: 4, width: 24, height: 24, borderRadius: 12, backgroundColor: 'rgba(0,0,0,0.6)', alignItems: 'center', justifyContent: 'center' }}>
                    <Ionicons name="close" size={14} color="#fff" />
                  </Pressable>
                </View>
              ))}
              {items.length < MAX_ITEMS ? (
                <Pressable onPress={() => void pick()} accessibilityRole="button" accessibilityLabel={tr('recaps.compose.add')} testID="recap-pick" style={{ width: 96, height: 96, borderRadius: 12, borderWidth: 1, borderStyle: 'dashed', borderColor: t.colors.border, alignItems: 'center', justifyContent: 'center', gap: 4 }}>
                  <Ionicons name="images-outline" size={24} color={t.colors.textMuted} />
                  <Text variant="caption" tone="muted">{tr('recaps.compose.add')}</Text>
                </Pressable>
              ) : null}
            </View>
            <Text variant="caption" tone="muted">{tr('recaps.compose.limits', { items: MAX_ITEMS, videos: MAX_VIDEOS })}</Text>
            {failed ? <Text variant="caption" tone="danger">{tr('recaps.compose.someFailed')}</Text> : null}

            <TextInput value={caption} onChangeText={setCaption} maxLength={1000} multiline placeholder={tr('recaps.compose.caption')} placeholderTextColor={t.colors.textFaint} accessibilityLabel={tr('recaps.compose.caption')} style={[field, { minHeight: 96, textAlignVertical: 'top' }]} />

            <View style={{ flexDirection: 'row', alignItems: 'center', gap: t.space[3] }}>
              <Text style={{ flex: 1 }}>{tr('recaps.compose.shareToCommunity')}</Text>
              <Switch value={share} onValueChange={setShare} accessibilityLabel={tr('recaps.compose.shareToCommunity')} />
            </View>

            {note ? <Card><Text accessibilityLiveRegion="polite">{note}</Text></Card> : null}

            <Button label={uploading ? tr('recaps.compose.uploading') : tr('recaps.compose.post')} onPress={() => void post()} loading={busy} disabled={uploading || !ready.length} testID="recap-post" />
            {!can.data.attended ? <Text variant="caption" tone="muted">{tr('recaps.attendedLater')}</Text> : null}
            <Text variant="caption" tone="muted">{tr('recaps.compose.rules')}</Text>
          </ScrollView>
        </KeyboardAvoidingView>
      )}
    </SafeAreaView>
  );
}
