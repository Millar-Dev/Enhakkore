import { useTranslation } from 'react-i18next';
import { ActivityIndicator, View } from 'react-native';
import { Avatar, Badge, Button, CountBadge, Icon, PressableScale, Text, useTheme } from '@/ui';
import { inboxTime, startDay } from './format';
import type { InboxRow } from './inbox';
import { PREVIEW_ICON, chatType, previewParts, type ChatType } from './preview';

/** The avatar's size on a conversation card. */
const AVATAR = 48;
/** The type glyph on a group's photo: a small slate disc on the photo's corner. */
const GLYPH = 22;
/** The last-message line is as tall as the unread count, so a count never makes the card jump. */
const UNREAD_ROW = 20;

export interface ConversationCardProps {
  row: InboxRow;
  /** The signed-in member: their own last message in a group shows as "You". */
  meId: string | null;
  locale: string;
  /** Opening this chat is under way (a group chat nobody has opened yet is created first). */
  busy: boolean;
  onPress: () => void;
  /** Message requests: Accept and Decline under the card. */
  request?: { accept: () => void; decline: () => void };
}

/**
 * One conversation in the Chats list: the person's or group's picture (groups carry their
 * type's icon), the name, when the last message came, that message in one line (with an
 * icon for a photo, video, voice note, file or announcement, and "You:" for your own), and
 * a gold count of unread messages. A muted chat shows a bell with a line through it and a
 * quiet count. Everything comes from the inbox the server sends; nothing is made up.
 */
export function ConversationCard({ row, meId, locale, busy, onPress, request }: ConversationCardProps) {
  const t = useTheme();
  const { t: tr } = useTranslation();
  const type = chatType(row);
  const parts = previewParts(row, meId);
  const unread = row.unread > 0;
  const loud = unread && !row.muted;

  const who = parts?.who ? (parts.who === 'you' ? tr('chats.you') : parts.who) : null;
  const kindWords = parts?.kind ? (parts.kind === 'removed' ? tr('chats.removed') : tr(`chats.media.${parts.kind}`)) : null;
  const words = parts
    ? (parts.text ?? kindWords ?? '')
    : request
      ? tr('chats.wantsToMessage')
      : row.kind === 'group'
        ? tr('chats.noMessages')
        : tr('chats.sayHello');
  // What a screen reader hears for the preview: "You: Photo", "@ana: Announcement, Meet at six".
  const spoken = `${who ? `${who}: ` : ''}${parts?.kind && parts.text ? `${kindWords}, ` : ''}${words}`;
  const badge = type?.badgeKey ? tr(type.badgeKey, { defaultValue: tr('chats.kind.GROUP') }) : null;
  const lifecycle = row.lifecycle ? tr(`chats.lifecycle.${row.lifecycle}`, { defaultValue: '' }) : '';
  const day = row.archived ? '' : startDay(row.startsAt, locale);
  const label = [row.title, badge, spoken, unread ? tr('chats.unread', { count: row.unread }) : '', row.muted ? tr('chats.muted') : ''].filter(Boolean).join(', ');

  const body = (
    <>
      <ChatAvatar row={row} type={type} />
      <View style={{ flex: 1, minWidth: 0, gap: t.space[1] }}>
        {/* The name, with the time on its right. */}
        <View style={{ flexDirection: 'row', alignItems: 'baseline', gap: t.space[2] }}>
          <Text weight={unread ? 'bold' : 'semibold'} numberOfLines={2} style={{ flex: 1, minWidth: 0 }}>
            {row.title}
          </Text>
          <Text variant="caption" tone={loud ? 'gold' : 'muted'} weight={loud ? 'semibold' : undefined} numberOfLines={1} style={{ flexShrink: 0 }}>
            {inboxTime(row.at, locale)}
          </Text>
        </View>
        {badge || row.archived || day || lifecycle ? (
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', columnGap: t.space[2], rowGap: t.space[1] }}>
            {badge ? <Badge label={badge} tone={type!.tone} size="sm" /> : null}
            {row.archived ? (
              <Text variant="caption" tone="muted" numberOfLines={1}>
                {tr('chats.leftReadOnly')}
              </Text>
            ) : day || lifecycle ? (
              <Text variant="caption" tone="muted" numberOfLines={1}>
                {day}
                {day && lifecycle ? ' · ' : ''}
                {lifecycle ? <Text variant="caption" tone={row.lifecycle === 'ONGOING' ? 'gold' : row.lifecycle === 'CANCELLED' ? 'danger' : 'muted'}>{lifecycle}</Text> : null}
              </Text>
            ) : null}
          </View>
        ) : null}
        {/* The last message, with the mute bell and the unread count on its right. */}
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: t.space[1], minWidth: 0, minHeight: UNREAD_ROW }}>
          {who ? (
            // The sender keeps their whole name (up to most of the line); the words give way.
            <Text variant="caption" tone="muted" numberOfLines={1} style={{ flexShrink: 0, maxWidth: '60%' }}>
              {`${who}:`}
            </Text>
          ) : null}
          {parts?.kind ? (
            <Icon name={PREVIEW_ICON[parts.kind]} size={t.layout.icon.sm} color={parts.kind === 'announcement' ? t.colors.gold : t.colors.textMuted} testID={`chat-row-${row.key}-kind-${parts.kind}`} />
          ) : null}
          <Text
            variant="caption"
            tone={unread ? 'default' : 'muted'}
            weight={unread ? 'medium' : undefined}
            numberOfLines={1}
            style={{ flex: 1, minWidth: 0 }}
          >
            {words}
          </Text>
          {row.muted ? <Icon name="bell-off" size={t.layout.icon.sm} color={t.colors.textMuted} testID={`chat-row-${row.key}-muted`} /> : null}
          {busy ? (
            <ActivityIndicator size="small" color={t.colors.gold} />
          ) : (
            <CountBadge
              badge={row.unread}
              fill={row.muted ? t.colors.surfaceRaised : undefined}
              ink={row.muted ? t.colors.textMuted : undefined}
              testID={unread ? `chat-row-${row.key}-unread` : undefined}
            />
          )}
        </View>
      </View>
    </>
  );

  const rowStyle = { flexDirection: 'row' as const, alignItems: 'center' as const, gap: t.space[3], padding: t.space[3] };
  const card = { borderRadius: t.radius.card, backgroundColor: t.colors.surface, borderWidth: 1, borderColor: loud ? t.colors.borderStrong : t.colors.border };
  const press = (
    <PressableScale
      onPress={onPress}
      disabled={busy}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ busy, disabled: busy }}
      scaleTo={t.motion.scale.card}
      testID={`chat-row-${row.key}`}
      style={request ? rowStyle : [rowStyle, card]}
    >
      {body}
    </PressableScale>
  );
  if (!request) return press;
  // A request keeps its two answers inside the same card, under the conversation.
  return (
    <View style={card}>
      {press}
      <View style={{ flexDirection: 'row', gap: t.space[2], paddingHorizontal: t.space[3], paddingBottom: t.space[3] }}>
        <View style={{ flex: 1 }}>
          <Button label={tr('chats.accept')} size="sm" onPress={request.accept} disabled={busy} testID={`chat-row-${row.key}-accept`} />
        </View>
        <View style={{ flex: 1 }}>
          <Button label={tr('chats.decline')} size="sm" variant="secondary" onPress={request.decline} disabled={busy} testID={`chat-row-${row.key}-decline`} />
        </View>
      </View>
    </View>
  );
}

/**
 * A person's photo or initials. A group with a photo carries its type's icon on the corner;
 * a group without one is its type's icon in a gold ring (as the design's group chats).
 */
function ChatAvatar({ row, type }: { row: InboxRow; type: ChatType | null }) {
  const t = useTheme();
  if (!type) return <Avatar name={row.title} uri={row.image} size={AVATAR} />;
  if (!row.image) {
    return (
      <View
        testID={`chat-row-${row.key}-group-icon`}
        style={{ width: AVATAR, height: AVATAR, borderRadius: AVATAR / 2, borderWidth: 1.5, borderColor: t.colors.gold, backgroundColor: t.colors.goldSoft, alignItems: 'center', justifyContent: 'center' }}
      >
        <Icon name={type.icon} size={t.layout.icon.lg} color={t.colors.gold} />
      </View>
    );
  }
  return (
    <View style={{ width: AVATAR, height: AVATAR }}>
      <Avatar name={row.title} uri={row.image} size={AVATAR} />
      <View
        testID={`chat-row-${row.key}-group-glyph`}
        style={{
          position: 'absolute',
          right: -3,
          bottom: -3,
          width: GLYPH,
          height: GLYPH,
          borderRadius: GLYPH / 2,
          borderWidth: 2,
          borderColor: t.colors.surface,
          backgroundColor: t.colors.surfaceRaised,
          alignItems: 'center',
          justifyContent: 'center',
        }}
      >
        <Icon name={type.icon} size={12} color={t.colors.gold} />
      </View>
    </View>
  );
}
