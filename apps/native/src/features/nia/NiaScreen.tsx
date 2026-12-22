import Ionicons from '@expo/vector-icons/Ionicons';
import type { NiaResult, SaveType } from '@enhakkore/api-client';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Image } from 'expo-image';
import { router } from 'expo-router';
import { type ComponentRef, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ActivityIndicator, Alert, Pressable, ScrollView, TextInput, View } from 'react-native';
import { KeyboardAvoidingView } from 'react-native-keyboard-controller';
import { SafeAreaView } from 'react-native-safe-area-context';
import { api } from '@/core/api';
import { errorMessage } from '@/core/errors';
import { openLink } from '@/core/links';
import { Button, Card, OfflineBanner, Text, useTheme } from '@/ui';
import { BackButton } from '@/ui/AccountButton';
import { absoluteLink } from '../account/data';
import { enhakkorePath, openAppPath } from '../explore/appPath';
import { absolute } from '../impact/data';
import { NIA_SUGGESTIONS, type NiaBubble, bubblesFrom, niaAvailable, niaConfigKey, niaListKey, questionsLeft, recentTurns, resultTypeKey } from './data';

let seq = 0;
const nextKey = () => `b${Date.now()}-${seq++}`;

/**
 * Nia, Enhakkore's assistant, as on the website: ask in your own words and she
 * searches Enhakkore, points to the right page in your account, and offers
 * actions (save, join a group) that you confirm. Conversations are kept only
 * if history is on; the daily limit is the one set by the team.
 */
export function NiaScreen({ conversationId: openId }: { conversationId?: string }) {
  const t = useTheme();
  const { t: tr } = useTranslation();
  const qc = useQueryClient();
  const config = useQuery({ queryKey: niaConfigKey, queryFn: () => api.nia.config() });
  const [conversationId, setConversationId] = useState<string | null>(openId ?? null);
  const [bubbles, setBubbles] = useState<NiaBubble[]>([]);
  const [text, setText] = useState('');
  const [sending, setSending] = useState(false);
  const [loadingOld, setLoadingOld] = useState(!!openId);
  const [note, setNote] = useState<string | null>(null);
  const scroll = useRef<ComponentRef<typeof ScrollView>>(null);

  // Reopen a conversation from history.
  useEffect(() => {
    if (!openId) return;
    let live = true;
    api.nia
      .conversation(openId)
      .then((c) => live && setBubbles(bubblesFrom(c)))
      .catch((e) => live && setNote(errorMessage(e)))
      .finally(() => live && setLoadingOld(false));
    return () => {
      live = false;
    };
  }, [openId]);

  const cfg = config.data;
  const left = questionsLeft(cfg);
  const available = niaAvailable(cfg);

  const ask = async (raw: string, retryOf?: string) => {
    const question = raw.trim().slice(0, 1000);
    if (!question || sending) return;
    setNote(null);
    setText('');
    const before = bubbles.filter((b) => b.key !== retryOf && !(retryOf && b.failed));
    const mine: NiaBubble = { key: nextKey(), role: 'USER', content: question };
    setBubbles([...before, mine]);
    setSending(true);
    try {
      const answer = await api.nia.ask(question, conversationId, conversationId ? [] : recentTurns(before));
      if (answer.conversationId) setConversationId(answer.conversationId);
      setBubbles((list) => [...list, { key: nextKey(), role: 'NIA', content: answer.reply, results: answer.results, guide: answer.guide }]);
      if (answer.usedToday != null) qc.setQueryData(niaConfigKey, (old: typeof cfg) => (old ? { ...old, usedToday: answer.usedToday! } : old));
      if (answer.conversationId) void qc.invalidateQueries({ queryKey: niaListKey });
    } catch (error) {
      setBubbles((list) => list.map((b) => (b.key === mine.key ? { ...b, failed: true } : b)));
      setNote(errorMessage(error));
    } finally {
      setSending(false);
    }
  };

  const newChat = () => {
    setConversationId(null);
    setBubbles([]);
    setNote(null);
    if (openId) router.setParams({ c: '' });
  };

  // Enhakkore pages open on their app screen; other sites (and the few website-only pages) open outside.
  const open = (link: string) => {
    if (openAppPath(enhakkorePath(link), router)) return;
    const url = absoluteLink(link);
    if (url) void openLink(url, router);
  };

  const runAction = (r: NiaResult) => {
    const action = r.action;
    if (!action) return;
    Alert.alert(tr('nia.confirmTitle'), `${action.label}: ${r.title}?`, [
      { text: tr('common.cancel'), style: 'cancel' },
      {
        text: tr('nia.confirm'),
        onPress: async () => {
          try {
            if (action.kind === 'SAVE' && action.itemType && action.itemId) {
              const res = await api.saved.toggle(action.itemType as SaveType, action.itemId);
              await qc.invalidateQueries({ queryKey: ['saved-ids'] });
              setNote(res.saved ? tr('nia.saved', { title: r.title }) : tr('nia.unsaved', { title: r.title }));
            } else if (action.kind === 'JOIN_GROUP' && action.slug) {
              const res = await api.studyGroups.join(action.slug);
              await qc.invalidateQueries({ queryKey: ['chats'] });
              if (res.joined && res.chatId) router.push(`/chats/group/${res.chatId}`);
              else setNote(res.message ?? tr('studyGroups.requestSent'));
            }
          } catch (error) {
            setNote(errorMessage(error));
          }
        },
      },
    ]);
  };

  return (
    <SafeAreaView edges={['top', 'bottom']} style={{ flex: 1, backgroundColor: t.colors.background }} testID="nia-screen">
      <OfflineBanner />
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: t.space[2], paddingHorizontal: t.space[3], paddingVertical: t.space[2], borderBottomWidth: 1, borderBottomColor: t.colors.border }}>
        <BackButton />
        <View style={{ width: 36, height: 36, borderRadius: 18, backgroundColor: t.colors.primary, alignItems: 'center', justifyContent: 'center' }}>
          <Ionicons name="sparkles" size={18} color={t.colors.onPrimary} />
        </View>
        <View style={{ flex: 1 }}>
          <Text variant="heading" accessibilityRole="header">Nia</Text>
          <Text variant="caption" tone="muted" numberOfLines={1}>{tr('nia.subtitle')}</Text>
        </View>
        <Pressable onPress={newChat} accessibilityRole="button" accessibilityLabel={tr('nia.newChat')} hitSlop={8} style={{ padding: 4 }}>
          <Ionicons name="create-outline" size={22} color={t.colors.text} />
        </Pressable>
        <Pressable onPress={() => router.push('/nia/history')} accessibilityRole="button" accessibilityLabel={tr('nia.history')} hitSlop={8} style={{ padding: 4 }}>
          <Ionicons name="time-outline" size={22} color={t.colors.text} />
        </Pressable>
      </View>

      <KeyboardAvoidingView style={{ flex: 1 }} behavior="padding">
        <ScrollView ref={scroll} contentContainerStyle={{ padding: t.space[3], gap: t.space[3] }} onContentSizeChange={() => scroll.current?.scrollToEnd({ animated: true })} keyboardShouldPersistTaps="handled">
          {config.isError ? (
            <Card>
              <Text>{errorMessage(config.error)}</Text>
              <Button label={tr('common.retry')} variant="secondary" onPress={() => void config.refetch()} />
            </Card>
          ) : !cfg || loadingOld ? (
            <ActivityIndicator style={{ marginTop: t.space[6] }} color={t.colors.primary} accessibilityLabel={tr('common.loading')} />
          ) : !available ? (
            <Card><Text>{tr('nia.off')}</Text></Card>
          ) : bubbles.length === 0 ? (
            <View style={{ gap: t.space[3] }}>
              <Card style={{ gap: t.space[2] }}>
                <Text>{tr('nia.hello')}</Text>
                {!cfg.aiConnected ? <Text tone="muted" variant="caption">{tr('nia.searchOnly')}</Text> : null}
                {!cfg.history ? <Text tone="muted" variant="caption">{tr('nia.historyOffNote')}</Text> : null}
              </Card>
              <Text tone="muted" variant="label">{tr('nia.tryAsking')}</Text>
              {NIA_SUGGESTIONS.map((key) => (
                <Pressable key={key} onPress={() => void ask(tr(`nia.${key}`))} accessibilityRole="button" style={{ padding: t.space[3], borderRadius: 14, borderWidth: 1, borderColor: t.colors.border, backgroundColor: t.colors.surface }}>
                  <Text>{tr(`nia.${key}`)}</Text>
                </Pressable>
              ))}
            </View>
          ) : (
            bubbles.map((b) => (
              <View key={b.key} style={{ gap: t.space[2], alignItems: b.role === 'USER' ? 'flex-end' : 'flex-start' }}>
                <View style={{ maxWidth: '88%', padding: t.space[3], borderRadius: 16, backgroundColor: b.role === 'USER' ? t.colors.primary : t.colors.surface, borderWidth: b.role === 'USER' ? 0 : 1, borderColor: t.colors.border }}>
                  <Text tone={b.role === 'USER' ? 'onPrimary' : 'default'} selectable>{b.content}</Text>
                </View>
                {b.failed ? (
                  <Pressable onPress={() => void ask(b.content, b.key)} accessibilityRole="button" hitSlop={6}>
                    <Text tone="danger" variant="caption">{tr('nia.failedRetry')}</Text>
                  </Pressable>
                ) : null}
                {b.guide?.length ? (
                  <View style={{ gap: 4 }}>
                    {b.guide.map((g) => (
                      <Pressable key={g.link} onPress={() => open(g.link)} accessibilityRole="link">
                        <Text weight="semibold" style={{ color: t.colors.primary, textDecorationLine: 'underline' }}>{g.title} ›</Text>
                      </Pressable>
                    ))}
                  </View>
                ) : null}
                {b.results?.length ? (
                  <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: t.space[2] }} style={{ alignSelf: 'stretch' }}>
                    {b.results.map((r) => {
                      const img = absolute(r.image);
                      const typeKey = resultTypeKey(r.type);
                      return (
                        <View key={`${r.type}:${r.id}`} style={{ width: 200, borderRadius: 14, overflow: 'hidden', borderWidth: 1, borderColor: t.colors.border, backgroundColor: t.colors.surface }}>
                          <Pressable onPress={() => open(r.link)} accessibilityRole="link" accessibilityLabel={r.title}>
                            {img ? <Image source={{ uri: img }} style={{ width: '100%', height: 100 }} contentFit="cover" accessibilityIgnoresInvertColors /> : <View style={{ height: 8 }} />}
                            <View style={{ padding: t.space[2], gap: 2 }}>
                              <Text variant="caption" tone="muted">{typeKey ? tr(typeKey) : r.type}</Text>
                              <Text weight="semibold" numberOfLines={2}>{r.title}</Text>
                              {r.subtitle ? <Text variant="caption" tone="muted" numberOfLines={2}>{r.subtitle}</Text> : null}
                            </View>
                          </Pressable>
                          {r.action ? (
                            <Pressable onPress={() => runAction(r)} accessibilityRole="button" style={{ borderTopWidth: 1, borderTopColor: t.colors.border, paddingVertical: t.space[2], alignItems: 'center' }}>
                              <Text weight="semibold" style={{ color: t.colors.primary }}>{r.action.label}</Text>
                            </Pressable>
                          ) : null}
                        </View>
                      );
                    })}
                  </ScrollView>
                ) : null}
              </View>
            ))
          )}
          {sending ? (
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: t.space[2] }}>
              <ActivityIndicator color={t.colors.primary} />
              <Text tone="muted">{tr('nia.thinking')}</Text>
            </View>
          ) : null}
          {note ? <Text accessibilityLiveRegion="polite" tone="muted">{note}</Text> : null}
        </ScrollView>

        {available ? (
          <View style={{ borderTopWidth: 1, borderTopColor: t.colors.border, padding: t.space[2], gap: 4 }}>
            <View style={{ flexDirection: 'row', alignItems: 'flex-end', gap: t.space[2] }}>
              <TextInput
                value={text}
                onChangeText={setText}
                placeholder={tr('nia.placeholder')}
                placeholderTextColor={t.colors.textFaint}
                accessibilityLabel={tr('nia.placeholder')}
                maxLength={1000}
                multiline
                editable={left !== 0}
                style={{ flex: 1, maxHeight: 120, minHeight: 44, borderRadius: 22, borderWidth: 1, borderColor: t.colors.border, paddingHorizontal: t.space[3], paddingTop: 11, paddingBottom: 11, color: t.colors.text, backgroundColor: t.colors.surface }}
              />
              <Pressable
                onPress={() => void ask(text)}
                disabled={!text.trim() || sending || left === 0}
                accessibilityRole="button"
                accessibilityLabel={tr('nia.send')}
                style={{ width: 44, height: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center', backgroundColor: text.trim() && !sending && left !== 0 ? t.colors.primary : t.colors.border }}
              >
                <Ionicons name="arrow-up" size={22} color={text.trim() && !sending && left !== 0 ? t.colors.onPrimary : t.colors.textMuted} />
              </Pressable>
            </View>
            {left != null ? (
              <Text variant="caption" tone="faint" center>
                {left === 0 ? tr('nia.limitReached') : tr('nia.left', { count: left })}
              </Text>
            ) : null}
          </View>
        ) : null}
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}
