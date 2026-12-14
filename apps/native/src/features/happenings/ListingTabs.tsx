import { useQueryClient } from '@tanstack/react-query';
import { Image } from 'expo-image';
import { router } from 'expo-router';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ActivityIndicator, Alert, View } from 'react-native';
import { errorMessage } from '@/core/errors';
import { Avatar } from '@/features/chats/Avatar';
import { Button, Text, useTheme } from '@/ui';
import { absolute } from '../impact/data';
import { ChoiceChips, Note } from './kit';
import {
  actOnPerson,
  chatStatusKey,
  listingKey,
  openListingChat,
  personActions,
  saveChatSettings,
  useChatAccess,
  usePeople,
  useRecentMessages,
  useUpdates,
  type ChatAccess,
  type ListingKind,
  type ListingPerson,
  type PersonAction,
} from './listing';

/**
 * The panels behind the section tabs on activity and event pages, as on the
 * website: who is going (with the organiser's chat controls), the one group
 * chat (the same conversation as in Chats, never a second one) and, for
 * events, the organiser's updates.
 */

/** Participants (activities) or attendees (events). */
export function PeoplePanel({ kind, subjectId, access }: { kind: ListingKind; subjectId: string; access: ChatAccess | null | undefined }) {
  const t = useTheme();
  const { t: tr } = useTranslation();
  const people = usePeople(kind, subjectId);
  const [note, setNote] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const noun = kind === 'EVENT' ? 'attendees' : 'participants';

  if (!people.data) {
    return people.isError ? <Note>{errorMessage(people.error)}</Note> : <ActivityIndicator color={t.colors.primary} style={{ marginVertical: t.space[6] }} />;
  }
  const data = people.data;

  const run = async (person: ListingPerson, action: PersonAction) => {
    if (!data.conversationId) return;
    setBusy(person.id);
    setNote(null);
    try {
      await actOnPerson(data.conversationId, person.id, action);
      setNote(tr('listing.people.done'));
      await people.refetch();
    } catch (error) {
      setNote(errorMessage(error));
    } finally {
      setBusy(null);
    }
  };
  const ask = (person: ListingPerson) => {
    const options = personActions(person, access, data);
    Alert.alert(person.name, undefined, [
      ...options.map((action) => ({
        text: tr(`listing.people.action.${action}`),
        style: action === 'remove' ? ('destructive' as const) : ('default' as const),
        onPress: () =>
          action === 'remove'
            ? Alert.alert(tr('listing.people.removeTitle', { name: person.name }), tr('listing.people.removeBody'), [
                { text: tr('common.cancel'), style: 'cancel' },
                { text: tr('listing.people.action.remove'), style: 'destructive', onPress: () => void run(person, 'remove') },
              ])
            : void run(person, action),
      })),
      { text: tr('common.cancel'), style: 'cancel' as const },
    ]);
  };

  return (
    <View style={{ gap: t.space[3] }} testID="people-panel">
      <Text variant="heading" weight="bold">{tr(`listing.people.${noun}`, { count: data.count })}</Text>
      {!data.visible ? (
        <Note>{kind === 'EVENT' && access?.canOpen ? tr('listing.people.private') : tr(`listing.people.joinToSee.${noun}`)}</Note>
      ) : data.items.length === 0 ? (
        <Note>{tr(`listing.people.none.${noun}`)}</Note>
      ) : (
        <View style={{ borderRadius: 18, borderWidth: 1, borderColor: t.colors.border, backgroundColor: t.colors.surface, overflow: 'hidden' }}>
          {data.items.map((p, i) => {
            const options = personActions(p, access, data);
            const tags = [p.isOrganizer ? tr('listing.people.organiser') : null, p.moderator ? tr('listing.people.moderator') : null, p.removed ? tr('listing.people.removed') : null, p.silencedUntil ? tr('listing.people.muted') : null].filter(Boolean).join(' · ');
            return (
              <View key={p.id} style={{ flexDirection: 'row', alignItems: 'center', gap: t.space[3], padding: t.space[3], borderTopWidth: i ? 1 : 0, borderTopColor: t.colors.border }}>
                {p.avatarUrl ? <Image source={{ uri: absolute(p.avatarUrl)! }} style={{ width: 40, height: 40, borderRadius: 20 }} /> : <Avatar name={p.name.replace('@', '')} uri={null} size={40} />}
                <View style={{ flex: 1, minWidth: 0 }}>
                  <Text weight="bold" numberOfLines={1}>{p.name}</Text>
                  {tags ? <Text variant="caption" tone="muted" numberOfLines={1}>{tags}</Text> : null}
                </View>
                {options.length ? (
                  busy === p.id ? <ActivityIndicator color={t.colors.primary} /> : <Button label={tr('listing.people.manage')} variant="secondary" full={false} onPress={() => ask(p)} accessibilityHint={tr('listing.people.manageHint', { name: p.name })} />
                ) : null}
              </View>
            );
          })}
        </View>
      )}
      {note ? <Text tone="muted" accessibilityLiveRegion="polite">{note}</Text> : null}
    </View>
  );
}

/** The listing's group chat: recent messages, the way in, and (organisers) its settings. */
export function ChatPanel({ kind, subjectId, access }: { kind: ListingKind; subjectId: string; access: ChatAccess }) {
  const t = useTheme();
  const { t: tr } = useTranslation();
  const qc = useQueryClient();
  const recent = useRecentMessages(access.conversationId);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const reload = () => qc.invalidateQueries({ queryKey: listingKey(kind, subjectId) });

  const open = async () => {
    if (access.conversationId) {
      router.push(`/chats/group/${access.conversationId}`);
      return;
    }
    setBusy(true);
    setNote(null);
    try {
      const r = await openListingChat(kind, subjectId);
      await qc.invalidateQueries({ queryKey: ['chats'] });
      void reload();
      router.push(`/chats/group/${r.id}`);
    } catch (error) {
      setNote(errorMessage(error));
    } finally {
      setBusy(false);
    }
  };
  const save = async (change: { enabled?: boolean; chatAccess?: string; chatAfterEnd?: string }) => {
    setNote(null);
    try {
      await saveChatSettings(kind, subjectId, change);
      setNote(tr('listing.chat.saved'));
      await reload();
    } catch (error) {
      setNote(errorMessage(error));
    }
  };

  const lifecycle = access.lifecycle ? tr(`listing.lifecycle.${access.lifecycle}`, { defaultValue: '' }) : '';
  const runs = access.canModerate && !!access.settings;
  const messages = (recent.data?.items ?? []).slice(-4);

  return (
    <View style={{ gap: t.space[4] }} testID="chat-panel">
      <View style={{ borderRadius: 24, padding: t.space[5], gap: t.space[3], backgroundColor: t.colors.header }}>
        <View style={{ flexDirection: 'row', alignItems: 'flex-start', gap: t.space[3] }}>
          <View style={{ flex: 1, gap: 4 }}>
            <Text variant="caption" weight="bold" style={{ color: t.colors.gradientStart, letterSpacing: 1.2 }}>{tr(kind === 'EVENT' ? 'listing.chat.eventChat' : 'listing.chat.activityChat').toUpperCase()}</Text>
            <Text style={{ color: 'rgba(255,255,255,0.8)' }}>
              {chatStatusKey(access, kind) === 'readOnly' ? `${tr('listing.chat.readOnly')}${lifecycle ? ` · ${lifecycle}` : ''}` : tr(`listing.chat.${chatStatusKey(access, kind)}`)}
            </Text>
          </View>
          {lifecycle ? (
            <View style={{ borderRadius: 999, paddingHorizontal: 10, paddingVertical: 4, backgroundColor: 'rgba(255,255,255,0.12)' }}>
              <Text variant="caption" weight="bold" style={{ color: 'white' }}>{lifecycle}</Text>
            </View>
          ) : null}
        </View>
        {messages.map((m) => (
          <View key={m.id} style={{ borderRadius: 16, paddingHorizontal: t.space[3], paddingVertical: t.space[2], backgroundColor: 'rgba(255,255,255,0.07)' }}>
            <Text numberOfLines={2} style={{ color: 'white' }}>
              <Text weight="bold" style={{ color: t.colors.gradientStart }}>{m.author.name} </Text>
              {m.kind === 'ANNOUNCEMENT' ? '📣 ' : ''}
              {m.body}
            </Text>
          </View>
        ))}
        {access.canOpen ? (
          <Button label={busy ? tr('listing.chat.opening') : access.history ? tr('listing.chat.readHistory') : tr('listing.chat.open')} onPress={() => void open()} loading={busy} testID="open-chat" />
        ) : null}
      </View>

      {runs ? (
        <View style={{ borderRadius: 24, borderWidth: 1, borderColor: t.colors.border, backgroundColor: t.colors.surface, padding: t.space[4], gap: t.space[4] }} testID="chat-settings">
          <View style={{ gap: 2 }}>
            <Text variant="heading" weight="bold">{tr('listing.chat.settings')}</Text>
            <Text variant="caption" tone="muted">{tr('listing.chat.settingsHelp')}</Text>
          </View>
          <ChoiceChips label={tr('listing.chat.groupChat')} value={access.enabled ? 'on' : 'off'} options={[['on', tr('listing.chat.on')], ['off', tr('listing.chat.off2')]]} onPick={(v) => (v === 'on') !== access.enabled && void save({ enabled: v === 'on' })} />
          {kind === 'EVENT' ? (
            <ChoiceChips
              label={tr('listing.chat.whoJoins')}
              value={(access.settings?.chatAccess ?? 'CONFIRMED') as 'CONFIRMED' | 'REGISTERED'}
              options={[['CONFIRMED', tr('listing.chat.confirmedOnly')], ['REGISTERED', tr('listing.chat.allRegistered')]]}
              onPick={(v) => v !== (access.settings?.chatAccess ?? 'CONFIRMED') && void save({ chatAccess: v })}
            />
          ) : null}
          <ChoiceChips
            label={tr('listing.chat.afterEnd')}
            value={(access.settings?.chatAfterEnd ?? 'OPEN') as 'OPEN' | 'READ_ONLY'}
            options={[['OPEN', tr('listing.chat.keepOpen')], ['READ_ONLY', tr('listing.chat.makeReadOnly')]]}
            onPick={(v) => v !== (access.settings?.chatAfterEnd ?? 'OPEN') && void save({ chatAfterEnd: v })}
          />
          <Text variant="caption" tone="muted">{tr(kind === 'EVENT' ? 'listing.chat.settingsFootEvent' : 'listing.chat.settingsFootActivity')}</Text>
        </View>
      ) : null}
      {note ? <Text tone="muted" accessibilityLiveRegion="polite">{note}</Text> : null}
    </View>
  );
}

/** Event updates: the organiser's announcements, for people taking part. */
export function UpdatesPanel({ subjectId, access, locale }: { subjectId: string; access: ChatAccess | null | undefined; locale: string }) {
  const t = useTheme();
  const { t: tr } = useTranslation();
  const allowed = !!access && (access.canOpen || access.canModerate);
  const updates = useUpdates(subjectId, allowed);
  if (!allowed) return <Note>{tr('listing.updates.forAttendees')}</Note>;
  if (!updates.data) return updates.isError ? <Note>{errorMessage(updates.error)}</Note> : <ActivityIndicator color={t.colors.primary} style={{ marginVertical: t.space[6] }} />;
  return (
    <View style={{ gap: t.space[3] }} testID="updates-panel">
      <Text variant="heading" weight="bold">{tr('listing.updates.title')}</Text>
      {updates.data.items.length ? (
        updates.data.items.map((m) => (
          <View key={m.id} style={{ borderRadius: 18, borderWidth: 1, borderColor: t.colors.border, backgroundColor: t.colors.surface, padding: t.space[4], gap: 4 }}>
            <Text variant="caption" tone="muted">{`📣 ${new Date(m.createdAt).toLocaleString(locale, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}`}</Text>
            <Text style={{ lineHeight: 22 }}>{m.body}</Text>
          </View>
        ))
      ) : (
        <Note>{tr(access?.isOrganiser ? 'listing.updates.noneOrganiser' : 'listing.updates.none')}</Note>
      )}
    </View>
  );
}

/** The access answer for a listing, for the screen's tab bar. */
export { useChatAccess };
