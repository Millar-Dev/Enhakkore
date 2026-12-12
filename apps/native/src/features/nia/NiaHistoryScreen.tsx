import Ionicons from '@expo/vector-icons/Ionicons';
import type { NiaConversationSummary } from '@enhakkore/api-client';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { router } from 'expo-router';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ActivityIndicator, Alert, Modal, Pressable, RefreshControl, ScrollView, Switch, TextInput, View } from 'react-native';
import { KeyboardAvoidingView } from 'react-native-keyboard-controller';
import { SafeAreaView } from 'react-native-safe-area-context';
import { api } from '@/core/api';
import { errorMessage } from '@/core/errors';
import { Button, Card, OfflineBanner, Text, useTheme } from '@/ui';
import { BackButton } from '@/ui/AccountButton';
import { usePullRefresh } from '@/ui/usePullRefresh';
import { niaConfigKey, niaListKey } from './data';

/**
 * Nia's saved conversations: reopen, rename, delete one or all, and switch
 * history off (then nothing new is stored; existing chats can be deleted too).
 */
export function NiaHistoryScreen() {
  const t = useTheme();
  const { t: tr, i18n } = useTranslation();
  const qc = useQueryClient();
  const locale = i18n.language === 'sw' ? 'sw-TZ' : 'en-GB';
  const config = useQuery({ queryKey: niaConfigKey, queryFn: () => api.nia.config() });
  const list = useQuery({ queryKey: niaListKey, queryFn: () => api.nia.conversations() });
  const pull = usePullRefresh(async () => {
    await Promise.all([config.refetch(), list.refetch()]);
  });
  const [note, setNote] = useState<string | null>(null);
  const [renaming, setRenaming] = useState<NiaConversationSummary | null>(null);

  const run = async (work: () => Promise<unknown>, done?: string) => {
    setNote(null);
    try {
      await work();
      if (done) setNote(done);
      await qc.invalidateQueries({ queryKey: ['nia'] });
    } catch (error) {
      setNote(errorMessage(error));
    }
  };

  const remove = (c: NiaConversationSummary) =>
    Alert.alert(tr('nia.deleteOne'), c.title, [
      { text: tr('common.cancel'), style: 'cancel' },
      { text: tr('nia.delete'), style: 'destructive', onPress: () => void run(() => api.nia.remove(c.id)) },
    ]);

  const clearAll = () =>
    Alert.alert(tr('nia.clearTitle'), tr('nia.clearBody'), [
      { text: tr('common.cancel'), style: 'cancel' },
      { text: tr('nia.clear'), style: 'destructive', onPress: () => void run(() => api.nia.clear(), tr('nia.cleared')) },
    ]);

  const toggleHistory = (on: boolean) => {
    if (on) return void run(() => api.nia.setHistory(true), tr('nia.historyOn'));
    const count = list.data?.items.length ?? 0;
    if (count === 0) return void run(() => api.nia.setHistory(false), tr('nia.historyOff'));
    Alert.alert(tr('nia.historyOffTitle'), tr('nia.historyOffBody'), [
      { text: tr('common.cancel'), style: 'cancel' },
      { text: tr('nia.keepChats'), onPress: () => void run(() => api.nia.setHistory(false, false), tr('nia.historyOff')) },
      { text: tr('nia.deleteChats'), style: 'destructive', onPress: () => void run(() => api.nia.setHistory(false, true), tr('nia.historyOff')) },
    ]);
  };

  const items = list.data?.items ?? [];

  return (
    <SafeAreaView edges={['top']} style={{ flex: 1, backgroundColor: t.colors.background }} testID="nia-history-screen">
      <OfflineBanner />
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: t.space[2], paddingHorizontal: t.space[3], paddingVertical: t.space[2] }}>
        <BackButton />
        <Text variant="title" accessibilityRole="header">{tr('nia.historyTitle')}</Text>
      </View>
      <ScrollView contentContainerStyle={{ padding: t.space[3], gap: t.space[2] }} refreshControl={<RefreshControl refreshing={pull.refreshing} onRefresh={pull.onRefresh} tintColor={t.colors.primary} />}>
        {config.data ? (
          <Card style={{ flexDirection: 'row', alignItems: 'center', gap: t.space[3] }}>
            <View style={{ flex: 1, gap: 2 }}>
              <Text weight="semibold">{tr('nia.keepHistory')}</Text>
              <Text variant="caption" tone="muted">{tr('nia.keepHistoryHelp')}</Text>
            </View>
            <Switch value={config.data.history} onValueChange={toggleHistory} accessibilityLabel={tr('nia.keepHistory')} />
          </Card>
        ) : null}
        {note ? <Text accessibilityLiveRegion="polite">{note}</Text> : null}

        {list.isError ? (
          <Card>
            <Text>{errorMessage(list.error)}</Text>
            <Button label={tr('common.retry')} variant="secondary" onPress={() => void list.refetch()} />
          </Card>
        ) : !list.data ? (
          <ActivityIndicator style={{ marginTop: t.space[6] }} color={t.colors.primary} accessibilityLabel={tr('common.loading')} />
        ) : items.length === 0 ? (
          <Card><Text tone="muted">{tr('nia.noHistory')}</Text></Card>
        ) : (
          items.map((c) => (
            <View key={c.id} style={{ flexDirection: 'row', alignItems: 'center', gap: t.space[2], padding: t.space[3], borderRadius: 14, borderWidth: 1, borderColor: t.colors.border, backgroundColor: t.colors.surface }}>
              <Pressable onPress={() => router.push(`/nia?c=${encodeURIComponent(c.id)}`)} accessibilityRole="button" accessibilityLabel={c.title} style={{ flex: 1, gap: 2 }}>
                <Text weight="semibold" numberOfLines={1}>{c.title}</Text>
                <Text variant="caption" tone="muted">{new Date(c.updatedAt).toLocaleDateString(locale, { day: 'numeric', month: 'short', year: 'numeric' })}</Text>
              </Pressable>
              <Pressable onPress={() => setRenaming(c)} accessibilityRole="button" accessibilityLabel={tr('nia.rename')} hitSlop={8} style={{ padding: 4 }}>
                <Ionicons name="pencil-outline" size={18} color={t.colors.textMuted} />
              </Pressable>
              <Pressable onPress={() => remove(c)} accessibilityRole="button" accessibilityLabel={tr('nia.deleteOne')} hitSlop={8} style={{ padding: 4 }}>
                <Ionicons name="trash-outline" size={18} color={t.colors.danger} />
              </Pressable>
            </View>
          ))
        )}
        {items.length > 0 ? <Button label={tr('nia.clear')} variant="danger" onPress={clearAll} /> : null}
      </ScrollView>
      <RenameModal
        conversation={renaming}
        onClose={() => setRenaming(null)}
        onSave={(title) => {
          const c = renaming!;
          setRenaming(null);
          void run(() => api.nia.rename(c.id, title));
        }}
      />
    </SafeAreaView>
  );
}

function RenameModal({ conversation, onClose, onSave }: { conversation: NiaConversationSummary | null; onClose: () => void; onSave: (title: string) => void }) {
  const t = useTheme();
  const { t: tr } = useTranslation();
  const [title, setTitle] = useState('');
  const clean = title.trim();
  return (
    <Modal visible={!!conversation} transparent animationType="fade" onRequestClose={onClose} onShow={() => setTitle(conversation?.title ?? '')}>
      <KeyboardAvoidingView behavior="padding" style={{ flex: 1, justifyContent: 'center', padding: t.space[4], backgroundColor: 'rgba(0,0,0,0.5)' }}>
        <Card style={{ gap: t.space[3] }}>
          <Text variant="heading">{tr('nia.rename')}</Text>
          <TextInput
            value={title}
            onChangeText={setTitle}
            maxLength={80}
            autoFocus
            accessibilityLabel={tr('nia.rename')}
            style={{ borderWidth: 1, borderColor: t.colors.border, borderRadius: 12, padding: t.space[3], color: t.colors.text, backgroundColor: t.colors.background }}
          />
          <Button label={tr('common.save')} onPress={() => onSave(clean)} disabled={!clean} full />
          <Button label={tr('common.cancel')} variant="ghost" onPress={onClose} full />
        </Card>
      </KeyboardAvoidingView>
    </Modal>
  );
}
