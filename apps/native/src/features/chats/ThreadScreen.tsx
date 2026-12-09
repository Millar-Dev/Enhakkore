import type { DirectThread, GroupDetails } from '@enhakkore/api-client';
import { useQueryClient } from '@tanstack/react-query';
import { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ActivityIndicator, Alert, FlatList, KeyboardAvoidingView, Platform, Pressable, TextInput, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { api } from '@/core/api';
import { errorMessage } from '@/core/errors';
import { Button, OfflineBanner, Text, useTheme } from '@/ui';
import { BackButton } from '@/ui/AccountButton';
import { Avatar } from './Avatar';
import type { ChatMessage } from './engine';
import { bubbleTime } from './format';
import { type ThreadKind, infoKey, useThread } from './useThread';

/**
 * One conversation: a private chat or a group/community/activity chat. Opens
 * from what is on the phone, catches up with what it missed, shows new
 * messages live and keeps unsent ones until they go through.
 */
export function ThreadScreen({ kind, id }: { kind: ThreadKind; id: string }) {
  const t = useTheme();
  const { t: tr, i18n } = useTranslation();
  const qc = useQueryClient();
  const chat = useThread(kind, id);
  const [draft, setDraft] = useState('');
  const [answering, setAnswering] = useState(false);

  const direct = kind === 'direct' ? (chat.info as DirectThread | null) : null;
  const group = kind === 'group' ? (chat.info as GroupDetails | null) : null;
  const title = direct?.member.name ?? group?.title ?? '';
  const image = direct?.member.avatarUrl ?? group?.image ?? null;
  const subtitle = direct ? (direct.member.username ? `@${direct.member.username}` : '') : group ? tr('chats.members', { count: group.memberCount }) : '';
  const pendingRequest = !!direct && direct.requestStatus === 'PENDING' && direct.incomingRequest;
  const canSend = direct ? direct.canSend : group ? group.canPost : true;

  // Read on the server once the newest messages are on screen; the inbox count then drops on every device.
  const newestId = chat.messages.length ? chat.messages[chat.messages.length - 1]!.id : null;
  useEffect(() => {
    if (kind !== 'direct' || !newestId || pendingRequest) return;
    void api.chats.markRead(id).then(() => qc.invalidateQueries({ queryKey: ['chats', 'direct'] })).catch(() => undefined);
  }, [kind, id, newestId, pendingRequest, qc]);

  const answer = async (accept: boolean) => {
    setAnswering(true);
    try {
      await api.chats.respond(id, accept);
      await qc.invalidateQueries({ queryKey: ['chats'] });
      await qc.invalidateQueries({ queryKey: infoKey(kind, id) });
    } catch (error) {
      Alert.alert(tr('chats.requests'), errorMessage(error));
    } finally {
      setAnswering(false);
    }
  };

  const onFailed = (m: ChatMessage) =>
    Alert.alert(tr('chats.notSent'), chat.error ? errorMessage(chat.error) : tr('chats.notSentBody'), [
      { text: tr('common.cancel'), style: 'cancel' },
      { text: tr('chats.delete'), style: 'destructive', onPress: () => chat.discard(m.clientId!) },
      { text: tr('chats.retry'), onPress: () => chat.retry(m.clientId!) },
    ]);

  const submit = () => {
    if (!draft.trim()) return;
    chat.send(draft);
    setDraft('');
  };

  // Newest at the bottom: an inverted list holds the newest first.
  const data = useMemo(() => [...chat.messages].reverse(), [chat.messages]);

  return (
    <SafeAreaView edges={['top', 'bottom']} style={{ flex: 1, backgroundColor: t.colors.background }}>
      <OfflineBanner />
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: t.space[2], paddingHorizontal: t.space[3], paddingVertical: t.space[2], borderBottomWidth: 1, borderBottomColor: t.colors.border }}>
        <BackButton />
        {title ? <Avatar name={title} uri={image} size={38} /> : null}
        <View style={{ flex: 1, minWidth: 0 }}>
          <Text weight="bold" numberOfLines={1} accessibilityRole="header">
            {title || tr('chats.title')}
          </Text>
          {subtitle ? (
            <Text variant="caption" tone="muted" numberOfLines={1}>
              {subtitle}
            </Text>
          ) : null}
        </View>
        {chat.refreshing && chat.messages.length ? <ActivityIndicator size="small" color={t.colors.primary} accessibilityLabel={tr('chats.updating')} /> : null}
      </View>

      <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        {chat.loading ? (
          <ActivityIndicator style={{ marginTop: t.space[6] }} color={t.colors.primary} accessibilityLabel={tr('common.loading')} />
        ) : (
          <FlatList
            inverted
            data={data}
            keyExtractor={(m) => m.id}
            contentContainerStyle={{ padding: t.space[3], gap: 6, flexGrow: 1 }}
            onEndReached={() => void chat.loadOlder()}
            onEndReachedThreshold={0.3}
            ListFooterComponent={chat.loadingOlder ? <ActivityIndicator color={t.colors.primary} /> : undefined}
            ListEmptyComponent={
              <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', padding: t.space[6], transform: [{ scaleY: -1 }] }}>
                <Text tone="muted" center>
                  {chat.error && !chat.messages.length ? errorMessage(chat.error) : tr('chats.noMessagesYet')}
                </Text>
              </View>
            }
            renderItem={({ item, index }) => {
              const older = data[index + 1];
              const showName = kind === 'group' && !item.mine && older?.authorId !== item.authorId;
              return <Bubble message={item} showName={showName} locale={i18n.language} onFailed={() => onFailed(item)} />;
            }}
          />
        )}

        {pendingRequest ? (
          <View style={{ padding: t.space[3], gap: t.space[2], borderTopWidth: 1, borderTopColor: t.colors.border, backgroundColor: t.colors.surfaceRaised }}>
            <Text center>{tr('chats.requestBanner', { name: title })}</Text>
            <View style={{ flexDirection: 'row', gap: t.space[2] }}>
              <View style={{ flex: 1 }}>
                <Button label={tr('chats.accept')} onPress={() => void answer(true)} loading={answering} />
              </View>
              <View style={{ flex: 1 }}>
                <Button label={tr('chats.decline')} variant="secondary" onPress={() => void answer(false)} disabled={answering} />
              </View>
            </View>
          </View>
        ) : !canSend ? (
          <View style={{ padding: t.space[4], borderTopWidth: 1, borderTopColor: t.colors.border, backgroundColor: t.colors.surfaceRaised }}>
            <Text tone="muted" center>
              {direct?.blocked ? tr('chats.blocked') : direct?.requestStatus === 'PENDING' ? tr('chats.waiting') : tr('chats.readOnly')}
            </Text>
          </View>
        ) : (
          <View style={{ flexDirection: 'row', alignItems: 'flex-end', gap: t.space[2], padding: t.space[3], borderTopWidth: 1, borderTopColor: t.colors.border, backgroundColor: t.colors.background }}>
            <TextInput
              value={draft}
              onChangeText={setDraft}
              placeholder={tr('chats.placeholder')}
              placeholderTextColor={t.colors.textFaint}
              accessibilityLabel={tr('chats.placeholder')}
              multiline
              maxLength={2000}
              testID="chat-input"
              style={{ flex: 1, minHeight: 44, maxHeight: 140, borderRadius: 22, borderWidth: 1, borderColor: t.colors.border, backgroundColor: t.colors.surface, paddingHorizontal: t.space[4], paddingTop: 11, paddingBottom: 11, color: t.colors.text, fontFamily: t.fonts.body, fontSize: 16 }}
            />
            <Pressable
              onPress={submit}
              disabled={!draft.trim()}
              accessibilityRole="button"
              accessibilityLabel={tr('chats.send')}
              testID="chat-send"
              style={({ pressed }) => ({ height: 44, paddingHorizontal: t.space[4], borderRadius: 22, alignItems: 'center', justifyContent: 'center', backgroundColor: draft.trim() ? t.colors.primary : t.colors.surfaceRaised, borderWidth: 1, borderColor: draft.trim() ? t.colors.primary : t.colors.borderStrong, opacity: pressed ? 0.8 : 1 })}
            >
              <Text weight="bold" style={{ color: draft.trim() ? t.colors.onPrimary : t.colors.textMuted }}>
                {tr('chats.send')}
              </Text>
            </Pressable>
          </View>
        )}
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

function Bubble({ message: m, showName, locale, onFailed }: { message: ChatMessage; showName: boolean; locale: string; onFailed: () => void }) {
  const t = useTheme();
  const { t: tr } = useTranslation();
  const status = m.state === 'sending' ? tr('chats.sending') : m.state === 'failed' ? tr('chats.notSentTap') : bubbleTime(m.createdAt, locale);
  const body = m.removed ? tr('chats.removed') : m.body || (m.attachments.length ? tr('chats.attachment') : '');
  const bubble = (
    <View
      style={{
        maxWidth: '82%',
        alignSelf: m.mine ? 'flex-end' : 'flex-start',
        backgroundColor: m.mine ? t.colors.primary : t.colors.surface,
        borderWidth: m.mine ? 0 : 1,
        borderColor: t.colors.border,
        borderRadius: 18,
        borderBottomRightRadius: m.mine ? 6 : 18,
        borderBottomLeftRadius: m.mine ? 18 : 6,
        paddingHorizontal: 12,
        paddingVertical: 8,
        opacity: m.state === 'sending' ? 0.75 : 1,
      }}
    >
      {showName && m.authorName ? (
        <Text variant="caption" weight="bold" style={{ color: t.colors.highlightText }}>
          {m.authorName}
        </Text>
      ) : null}
      {m.replyTo ? (
        <View style={{ borderLeftWidth: 3, borderLeftColor: t.colors.highlight, paddingLeft: 8, marginBottom: 4 }}>
          <Text variant="caption" numberOfLines={2} style={{ color: m.mine ? t.colors.onPrimary : t.colors.textMuted }}>
            {m.replyTo.author ? `${m.replyTo.author}: ` : ''}
            {m.replyTo.body}
          </Text>
        </View>
      ) : null}
      <Text selectable style={{ color: m.mine ? t.colors.onPrimary : t.colors.text, fontStyle: m.removed ? 'italic' : 'normal' }}>
        {body}
      </Text>
      <Text variant="caption" style={{ alignSelf: 'flex-end', fontSize: 11, color: m.state === 'failed' ? t.colors.danger : m.mine ? t.colors.onPrimary : t.colors.textFaint, opacity: m.state === 'failed' ? 1 : 0.8 }}>
        {status}
      </Text>
    </View>
  );
  if (m.state !== 'failed') return bubble;
  return (
    <Pressable onPress={onFailed} accessibilityRole="button" accessibilityLabel={`${body}. ${tr('chats.notSentTap')}`}>
      {bubble}
    </Pressable>
  );
}
