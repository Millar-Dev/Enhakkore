import type { DirectSummary, DirectThread, GroupDetails, GroupSummary } from '@enhakkore/api-client';
import { type QueryClient, useQueryClient } from '@tanstack/react-query';
import Ionicons from '@expo/vector-icons/Ionicons';
import { Image } from 'expo-image';
import { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { router } from 'expo-router';
import { ActivityIndicator, Alert, FlatList, Modal, Pressable, TextInput, View, useWindowDimensions } from 'react-native';
import { KeyboardAvoidingView } from 'react-native-keyboard-controller';
import { SafeAreaView } from 'react-native-safe-area-context';
import { api } from '@/core/api';
import { errorMessage } from '@/core/errors';
import { sized } from '@/core/images';
import { openLink } from '@/core/links';
import { uploadFile } from '@/core/upload';
import { Button, OfflineBanner, ReportSheet, Text, useTheme } from '@/ui';
import { BackButton } from '@/ui/AccountButton';
import { Avatar } from './Avatar';
import { type ChatMessage, photoCaption, photoOf } from './engine';
import { bubbleTime } from './format';
import { CHAT_REPORT_REASONS, canBlockAuthor, canReport } from './safety';
import { type ThreadKind, infoKey, useThread } from './useThread';
import { memberPath } from '../members/data';
import { resizeFor } from '../recaps/compose';

/** Photos leave the phone as JPEG, at most 2048 px on the long side: HEIC is accepted and the upload stays light. */
async function preparePhoto(asset: { uri: string; width: number; height: number }): Promise<string> {
  const { manipulateAsync, SaveFormat } = await import('expo-image-manipulator');
  const resize = resizeFor(asset.width, asset.height);
  const out = await manipulateAsync(asset.uri, resize ? [{ resize }] : [], { compress: 0.85, format: SaveFormat.JPEG });
  return out.uri;
}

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
  /** What is being reported: one message, or (private chats) the whole conversation. */
  const [reporting, setReporting] = useState<{ message: ChatMessage | null } | null>(null);
  const [uploading, setUploading] = useState(false);
  /** The photo open full screen. */
  const [viewing, setViewing] = useState<string | null>(null);

  const direct = kind === 'direct' ? (chat.info as DirectThread | null) : null;
  const group = kind === 'group' ? (chat.info as GroupDetails | null) : null;
  // Until the chat's details arrive, the header shows what the inbox already knows.
  const known = useMemo(() => inboxKnows(qc, kind, id), [qc, kind, id]);
  const title = direct?.member.name ?? group?.title ?? known?.title ?? '';
  const image = direct?.member.avatarUrl ?? group?.image ?? known?.image ?? null;
  const profilePath = memberPath(direct?.member.username);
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

  const reasons = useMemo(() => CHAT_REPORT_REASONS.map((key) => ({ key, label: tr(`report.reason.${key}`), sendAs: tr(`report.reason.${key}`, { lng: 'en' }) })), [tr]);

  const blockMember = (userId: string, name: string) =>
    Alert.alert(tr('report.blockTitle', { name }), tr('report.blockBody'), [
      { text: tr('common.cancel'), style: 'cancel' },
      {
        text: tr('report.block'),
        style: 'destructive',
        onPress: () =>
          void api.chats
            .block(userId)
            .then(async () => {
              await qc.invalidateQueries({ queryKey: infoKey(kind, id) });
              await qc.invalidateQueries({ queryKey: ['settings', 'blocked'] });
              Alert.alert(tr('report.blockedTitle', { name }), tr('report.blockedBody'));
            })
            .catch((error) => Alert.alert(tr('report.block'), errorMessage(error))),
      },
    ]);

  // Long-press on someone else's message: report it, or (group chats) block its author.
  const onMessageActions = (m: ChatMessage) => {
    const name = m.authorName ?? direct?.member.name ?? '';
    Alert.alert(name || tr('report.message'), undefined, [
      { text: tr('report.reportMessage'), onPress: () => setReporting({ message: m }) },
      ...(kind === 'group' && name && canBlockAuthor(m) ? [{ text: tr('report.blockName', { name }), style: 'destructive' as const, onPress: () => blockMember(m.authorId, name) }] : []),
      { text: tr('common.cancel'), style: 'cancel' as const },
    ]);
  };

  // Header menu in a private chat: report or block the other member.
  const onThreadMenu = () => {
    if (!direct) return;
    const name = direct.member.name;
    Alert.alert(name, undefined, [
      { text: tr('report.reportName', { name }), onPress: () => setReporting({ message: null }) },
      ...(direct.blocked ? [] : [{ text: tr('report.blockName', { name }), style: 'destructive' as const, onPress: () => blockMember(direct.member.id, name) }]),
      { text: tr('common.cancel'), style: 'cancel' as const },
    ]);
  };

  const sendReport = async (reason: string, alsoBlock: boolean) => {
    const message = reporting?.message ?? null;
    if (kind === 'direct') {
      await api.chats.reportDirect(id, { ...(message ? { messageId: message.id } : {}), reason, block: alsoBlock });
      if (alsoBlock) {
        await qc.invalidateQueries({ queryKey: infoKey(kind, id) });
        await qc.invalidateQueries({ queryKey: ['settings', 'blocked'] });
      }
    } else if (message) {
      await api.chats.reportGroup(id, message.id, reason);
    }
    Alert.alert(tr('report.thanksTitle'), tr('report.thanksBody'));
  };

  const submit = () => {
    if (!draft.trim()) return;
    chat.send(draft);
    setDraft('');
  };

  // A photo from the gallery: uploaded first (as on the website), then sent with whatever is typed as its caption.
  const pickPhoto = async () => {
    if (uploading) return;
    const ImagePicker = await import('expo-image-picker');
    const result = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['images'], allowsMultipleSelection: false, quality: 1 });
    const asset = result.canceled ? null : result.assets?.[0];
    if (!asset) return;
    setUploading(true);
    try {
      const uri = await preparePhoto(asset);
      const stored = await uploadFile('CHAT_MEDIA', { uri, type: 'image/jpeg', name: 'photo.jpg', size: 0 });
      chat.sendPhoto(stored.url, draft.trim() || tr('chats.photo'));
      setDraft('');
    } catch (error) {
      Alert.alert(tr('chats.photoFailed'), errorMessage(error));
    } finally {
      setUploading(false);
    }
  };

  const openAttachment = (url: string) => void openLink(url, router);

  // Newest at the bottom: an inverted list holds the newest first.
  const data = useMemo(() => [...chat.messages].reverse(), [chat.messages]);

  return (
    <SafeAreaView edges={['top', 'bottom']} style={{ flex: 1, backgroundColor: t.colors.background }}>
      <OfflineBanner />
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: t.space[2], paddingHorizontal: t.space[3], paddingVertical: t.space[2], borderBottomWidth: 1, borderBottomColor: t.colors.border }}>
        <BackButton />
        <Pressable
          disabled={!profilePath}
          onPress={() => profilePath && router.push(profilePath)}
          accessibilityRole={profilePath ? 'link' : undefined}
          style={{ flex: 1, minWidth: 0, flexDirection: 'row', alignItems: 'center', gap: t.space[2] }}
        >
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
        </Pressable>
        {chat.refreshing && chat.messages.length ? <ActivityIndicator size="small" color={t.colors.primary} accessibilityLabel={tr('chats.updating')} /> : null}
        {direct ? (
          <Pressable onPress={onThreadMenu} accessibilityRole="button" accessibilityLabel={tr('report.menu')} hitSlop={8} testID="chat-menu" style={{ width: 44, height: 44, alignItems: 'center', justifyContent: 'center' }}>
            <Ionicons name="ellipsis-vertical" size={20} color={t.colors.text} />
          </Pressable>
        ) : null}
      </View>

      <KeyboardAvoidingView style={{ flex: 1 }} behavior="padding">
        {chat.loading ? (
          // Fills the space so the type bar stays at the bottom while the chat loads.
          <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center' }}>
            <ActivityIndicator color={t.colors.primary} accessibilityLabel={tr('common.loading')} />
          </View>
        ) : data.length === 0 ? (
          // Outside the list: an inverted list flips (and on Android mirrors) what it shows when empty.
          <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', padding: t.space[6], gap: t.space[3] }}>
            <Text tone="muted" center>
              {chat.error ? errorMessage(chat.error) : tr('chats.noMessagesYet')}
            </Text>
            {chat.error ? <Button label={tr('common.retry')} variant="secondary" full={false} onPress={() => void chat.refresh()} /> : null}
          </View>
        ) : (
          <FlatList
            inverted
            style={{ flex: 1 }}
            keyboardShouldPersistTaps="handled"
            keyboardDismissMode="interactive"
            data={data}
            keyExtractor={(m) => m.id}
            contentContainerStyle={{ padding: t.space[3], gap: 6, flexGrow: 1 }}
            onEndReached={() => void chat.loadOlder()}
            onEndReachedThreshold={0.3}
            ListFooterComponent={chat.loadingOlder ? <ActivityIndicator color={t.colors.primary} /> : undefined}
            renderItem={({ item, index }) => {
              const older = data[index + 1];
              const showName = kind === 'group' && !item.mine && older?.authorId !== item.authorId;
              return (
                <Bubble
                  message={item}
                  showName={showName}
                  locale={i18n.language}
                  onFailed={() => onFailed(item)}
                  onActions={canReport(item) ? () => onMessageActions(item) : undefined}
                  onOpenPhoto={setViewing}
                  onOpenAttachment={openAttachment}
                />
              );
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
              {direct?.blocked ? tr('chats.blocked') : direct?.ageRestricted ? tr('chats.ageRestricted') : direct?.requestStatus === 'PENDING' ? tr('chats.waiting') : tr('chats.readOnly')}
            </Text>
          </View>
        ) : (
          <View style={{ flexDirection: 'row', alignItems: 'flex-end', gap: t.space[2], padding: t.space[3], borderTopWidth: 1, borderTopColor: t.colors.border, backgroundColor: t.colors.background }}>
            <Pressable
              onPress={() => void pickPhoto()}
              disabled={uploading}
              accessibilityRole="button"
              accessibilityLabel={uploading ? tr('chats.uploadingPhoto') : tr('chats.addPhoto')}
              accessibilityState={{ busy: uploading, disabled: uploading }}
              testID="chat-photo"
              style={({ pressed }) => ({ width: 44, height: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center', borderWidth: 1, borderColor: t.colors.borderStrong, backgroundColor: t.colors.surface, opacity: pressed ? 0.8 : 1 })}
            >
              {uploading ? <ActivityIndicator size="small" color={t.colors.primary} /> : <Ionicons name="image-outline" size={22} color={t.colors.text} />}
            </Pressable>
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

      <PhotoViewer uri={viewing} onClose={() => setViewing(null)} />

      <ReportSheet
        visible={!!reporting}
        title={reporting?.message ? tr('report.reportMessage') : tr('report.reportName', { name: title })}
        body={tr('report.body')}
        reasons={reasons}
        blockName={kind === 'direct' && !direct?.blocked ? title : null}
        onSubmit={sendReport}
        onClose={() => setReporting(null)}
      />
    </SafeAreaView>
  );
}

export function Bubble({
  message: m,
  showName,
  locale,
  onFailed,
  onActions,
  onOpenPhoto,
  onOpenAttachment,
}: {
  message: ChatMessage;
  showName: boolean;
  locale: string;
  onFailed: () => void;
  onActions?: () => void;
  onOpenPhoto: (uri: string) => void;
  onOpenAttachment: (url: string) => void;
}) {
  const t = useTheme();
  const { t: tr } = useTranslation();
  const status = m.state === 'sending' ? tr('chats.sending') : m.state === 'failed' ? tr('chats.notSentTap') : bubbleTime(m.createdAt, locale);
  const photo = photoOf(m);
  // Video, voice notes and documents open in the in-app browser.
  const file = !photo && !m.removed ? (m.attachments[0] ?? null) : null;
  const body = m.removed ? tr('chats.removed') : photo ? photoCaption(m.body, tr('chats.photo')) : m.body || (file ? tr('chats.attachment') : '');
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
        <View style={{ borderLeftWidth: 3, borderLeftColor: m.mine ? t.colors.onPrimary : t.colors.highlight, paddingLeft: 8, marginBottom: 4 }}>
          <Text variant="caption" numberOfLines={2} style={{ color: m.mine ? t.colors.onPrimary : t.colors.textMuted }}>
            {m.replyTo.author ? `${m.replyTo.author}: ` : ''}
            {m.replyTo.body}
          </Text>
        </View>
      ) : null}
      {photo ? (
        <Pressable
          onPress={() => onOpenPhoto(photo)}
          onLongPress={onActions}
          delayLongPress={350}
          accessibilityRole="imagebutton"
          accessibilityLabel={body || tr('chats.photo')}
          accessibilityHint={tr('chats.viewPhoto')}
          testID="chat-bubble-photo"
          style={{ marginTop: showName && m.authorName ? 4 : 0, marginBottom: 4, marginHorizontal: -6 }}
        >
          <Image testID="chat-photo-image" source={{ uri: sized(photo, 240) }} style={{ width: 240, height: 240, borderRadius: 12, backgroundColor: t.colors.surfaceRaised }} contentFit="cover" transition={150} recyclingKey={photo} />
        </Pressable>
      ) : null}
      {file ? (
        <Pressable onPress={() => onOpenAttachment(file)} accessibilityRole="link" hitSlop={6} style={{ flexDirection: 'row', alignItems: 'center', gap: 6, minHeight: 32 }}>
          <Ionicons name="document-attach-outline" size={18} color={m.mine ? t.colors.onPrimary : t.colors.primary} />
          <Text weight="bold" style={{ color: m.mine ? t.colors.onPrimary : t.colors.primary, flexShrink: 1 }}>
            {m.body || tr('chats.attachment')}
          </Text>
        </Pressable>
      ) : body ? (
        <Text selectable style={{ color: m.mine ? t.colors.onPrimary : t.colors.text, fontStyle: m.removed ? 'italic' : 'normal' }}>
          {body}
        </Text>
      ) : null}
      <Text variant="caption" style={{ alignSelf: 'flex-end', fontSize: 11, color: m.state === 'failed' ? t.colors.danger : m.mine ? t.colors.onPrimary : t.colors.textFaint, opacity: m.state === 'failed' ? 1 : 0.8 }}>
        {status}
      </Text>
    </View>
  );
  if (m.state !== 'failed') {
    if (!onActions) return bubble;
    return (
      <Pressable onLongPress={onActions} delayLongPress={350} accessibilityHint={tr('report.hint')} accessibilityActions={[{ name: 'longpress', label: tr('report.reportMessage') }]} onAccessibilityAction={onActions}>
        {bubble}
      </Pressable>
    );
  }
  return (
    <Pressable onPress={onFailed} accessibilityRole="button" accessibilityLabel={`${body || tr('chats.photo')}. ${tr('chats.notSentTap')}`}>
      {bubble}
    </Pressable>
  );
}

/** A chat photo full screen, on black; tap anywhere or the close button to go back. */
export function PhotoViewer({ uri, onClose }: { uri: string | null; onClose: () => void }) {
  const t = useTheme();
  const { t: tr } = useTranslation();
  const { width, height } = useWindowDimensions();
  return (
    <Modal visible={!!uri} transparent animationType="fade" onRequestClose={onClose} statusBarTranslucent>
      <Pressable onPress={onClose} accessibilityRole="button" accessibilityLabel={tr('chats.closePhoto')} style={{ flex: 1, backgroundColor: t.colors.scrim, alignItems: 'center', justifyContent: 'center' }}>
        {uri ? <Image testID="chat-photo-full" source={{ uri: sized(uri, Math.max(width, height)) }} style={{ width, height: height * 0.86 }} contentFit="contain" transition={150} accessibilityIgnoresInvertColors /> : null}
        <View pointerEvents="none" style={{ position: 'absolute', top: 48, right: 16, width: 44, height: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center', backgroundColor: t.colors.scrimSoft }}>
          <Ionicons name="close" size={24} color={t.colors.onImage} />
        </View>
      </Pressable>
    </Modal>
  );
}

/** Name and picture of a chat from the inbox lists already on the phone. */
function inboxKnows(qc: QueryClient, kind: ThreadKind, id: string): { title: string; image: string | null } | null {
  if (kind === 'direct') {
    const d = qc.getQueryData<{ items: DirectSummary[] }>(['chats', 'direct'])?.items.find((x) => x.id === id);
    return d ? { title: d.member.name, image: d.member.avatarUrl } : null;
  }
  const g = qc.getQueryData<{ items: GroupSummary[] }>(['chats', 'groups'])?.items.find((x) => x.id === id);
  return g ? { title: g.title, image: g.image } : null;
}
