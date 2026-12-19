import Ionicons from '@expo/vector-icons/Ionicons';
import type { RsvpStatus, StudyResource, StudySession } from '@enhakkore/api-client';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Image } from 'expo-image';
import { router } from 'expo-router';
import { type ReactNode, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ActivityIndicator, Alert, Modal, Pressable, RefreshControl, ScrollView, Share, TextInput, View } from 'react-native';
import { KeyboardAvoidingView } from 'react-native-keyboard-controller';
import { SafeAreaView } from 'react-native-safe-area-context';
import { api } from '@/core/api';
import { WEBSITE_URL } from '@/core/config/env';
import { errorMessage } from '@/core/errors';
import { openLink } from '@/core/links';
import { Button, Card, OfflineBanner, Text, useTheme } from '@/ui';
import { BackButton } from '@/ui/AccountButton';
import { usePullRefresh } from '@/ui/usePullRefresh';
import { ReportLink } from '../happenings/parts';
import { absolute } from '../impact/data';
import { RSVP_OPTIONS, canManage, cleanUrl, joinAction, modeKey, sessionModeKey, sessionWhen, studyGroupKey, subjectLine } from './data';
import { heldForReview } from '@/features/moderation/HeldPostSheet';

/**
 * A study group, as on the website: what it studies, where and when it meets,
 * and how to join (open, by request, or with the group password). Members get
 * the chat, upcoming sessions with RSVP, and shared notes and links. Admins
 * and moderators manage it in the app (ManageStudyGroupScreen).
 */
export function StudyGroupScreen({ slug }: { slug: string }) {
  const t = useTheme();
  const { t: tr, i18n } = useTranslation();
  const qc = useQueryClient();
  const locale = i18n.language === 'sw' ? 'sw-TZ' : 'en-GB';
  const query = useQuery({ queryKey: studyGroupKey(slug), queryFn: () => api.studyGroups.get(slug) });
  const data = query.data;
  const member = !!data && joinAction(data) === 'member';
  const sessions = useQuery({ queryKey: [...studyGroupKey(slug), 'sessions'], queryFn: () => api.studyGroups.sessions(slug), enabled: member });
  const resources = useQuery({ queryKey: [...studyGroupKey(slug), 'resources'], queryFn: () => api.studyGroups.resources(slug), enabled: member });
  const pull = usePullRefresh(async () => {
    await Promise.all([query.refetch(), member ? sessions.refetch() : null, member ? resources.refetch() : null]);
  });
  const [busy, setBusy] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [message, setMessage] = useState('');
  const [askPassword, setAskPassword] = useState(false);
  const webUrl = `${WEBSITE_URL}/experiences/communities/${encodeURIComponent(slug)}`;
  const manage = () => router.push(`/study-groups/${encodeURIComponent(slug)}/manage` as never);

  if (!data) {
    return (
      <SafeAreaView edges={['top']} style={{ flex: 1, backgroundColor: t.colors.background }}>
        <OfflineBanner />
        <View style={{ padding: t.space[3] }}><BackButton /></View>
        {query.isError ? (
          <Card style={{ margin: t.space[4] }}>
            <Text>{errorMessage(query.error)}</Text>
            <Button label={tr('common.retry')} variant="secondary" onPress={() => void query.refetch()} />
          </Card>
        ) : (
          <ActivityIndicator style={{ marginTop: t.space[8] }} color={t.colors.primary} accessibilityLabel={tr('common.loading')} />
        )}
      </SafeAreaView>
    );
  }

  const c = data.community;
  const action = joinAction(data);
  const role = data.viewer?.role ?? null;
  const cover = absolute(c.coverImage ?? null);
  const refresh = async () => {
    await qc.invalidateQueries({ queryKey: studyGroupKey(slug) });
    await qc.invalidateQueries({ queryKey: ['studyGroups'] });
    await qc.invalidateQueries({ queryKey: ['chats'] });
  };

  const run = async (key: string, work: () => Promise<unknown>) => {
    setBusy(key);
    setNote(null);
    try {
      await work();
    } catch (error) {
      setNote(errorMessage(error));
    } finally {
      setBusy(null);
    }
  };

  const openChat = (chatId?: string) =>
    run('chat', async () => {
      const id = chatId ?? (await api.chats.openGroup('COMMUNITY', c.id)).id;
      router.push(`/chats/group/${id}`);
    });

  const join = (password?: string) =>
    run('join', async () => {
      const r = await api.studyGroups.join(slug, { password, message: action === 'request' ? message.trim() || undefined : undefined });
      setAskPassword(false);
      await refresh();
      if (r.joined && r.chatId && c.chatEnabled !== false) {
        router.push(`/chats/group/${r.chatId}`);
        return;
      }
      setNote(r.joined ? tr('studyGroups.joined') : r.message ?? tr('studyGroups.requestSent'));
    });

  const leave = () =>
    Alert.alert(tr('studyGroups.leaveTitle', { name: c.name }), tr('studyGroups.leaveBody'), [
      { text: tr('common.cancel'), style: 'cancel' },
      { text: tr('studyGroups.leave'), style: 'destructive', onPress: () => void run('leave', async () => { await api.studyGroups.leave(slug); await refresh(); setNote(tr('studyGroups.left')); }) },
    ]);

  const rsvp = (s: StudySession, status: RsvpStatus) =>
    run(`rsvp:${s.id}`, async () => {
      await api.studyGroups.rsvp(slug, s.id, status);
      await sessions.refetch();
    });

  const removeResource = (r: StudyResource) =>
    Alert.alert(tr('studyGroups.removeResource'), r.title, [
      { text: tr('common.cancel'), style: 'cancel' },
      { text: tr('studyGroups.remove'), style: 'destructive', onPress: () => void run(`res:${r.id}`, async () => { await api.studyGroups.removeResource(slug, r.id); await resources.refetch(); }) },
    ]);

  const place = [c.institution, c.city?.name, c.country?.name].filter(Boolean).join(', ');
  const mode = modeKey(c.mode);

  return (
    <SafeAreaView edges={['top']} style={{ flex: 1, backgroundColor: t.colors.background }} testID="study-group-screen">
      <OfflineBanner />
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: t.space[2], paddingHorizontal: t.space[3], paddingVertical: t.space[2] }}>
        <BackButton />
        <Text variant="heading" numberOfLines={1} style={{ flex: 1 }}>{c.name}</Text>
        <Pressable onPress={() => void Share.share({ message: `${c.name} — ${webUrl}` })} accessibilityRole="button" accessibilityLabel={tr('common.share')} hitSlop={8}>
          <Ionicons name="share-outline" size={22} color={t.colors.text} />
        </Pressable>
      </View>
      <ScrollView contentContainerStyle={{ paddingBottom: t.space[8] }} refreshControl={<RefreshControl refreshing={pull.refreshing} onRefresh={pull.onRefresh} tintColor={t.colors.primary} />}>
        {cover ? <Image source={{ uri: cover }} style={{ width: '100%', aspectRatio: 2, backgroundColor: t.colors.surface }} contentFit="cover" accessibilityIgnoresInvertColors /> : null}
        <View style={{ padding: t.space[4], gap: t.space[3] }}>
          <View style={{ gap: 4 }}>
            <Text variant="title" accessibilityRole="header">{c.accessType === 'PRIVATE' ? '🔒 ' : ''}{c.name}</Text>
            {subjectLine(c) ? <Text weight="semibold">📚 {subjectLine(c)}</Text> : null}
            {place ? <Text tone="muted">🏫 {place}</Text> : null}
            <Text tone="muted">
              {[mode ? tr(mode) : null, tr('studyGroups.members', { count: c.memberCount ?? 0 }), c.accessType === 'PRIVATE' ? tr('studyGroups.private') : c.accessType === 'APPROVAL' ? tr('studyGroups.approval') : null].filter(Boolean).join(' · ')}
            </Text>
            {c.schedule ? <Text tone="muted">🗓️ {c.schedule}</Text> : null}
          </View>

          {/* Join, or the member's actions */}
          {action === 'member' ? (
            <View style={{ gap: t.space[2] }}>
              {c.chatEnabled !== false ? <Button label={tr('studyGroups.openChat')} onPress={() => void openChat()} loading={busy === 'chat'} full /> : null}
              {canManage(role) ? <Button label={tr('studyGroups.manage')} variant="secondary" onPress={manage} full testID="study-group-manage" /> : null}
            </View>
          ) : action === 'pending' ? (
            <Card><Text>{tr('studyGroups.pending')}</Text></Card>
          ) : action === 'closed' ? (
            <Card><Text tone="muted">{c.accessType === 'PRIVATE' ? tr('studyGroups.inviteOnly') : tr('studyGroups.closed')}</Text></Card>
          ) : (
            <View style={{ gap: t.space[2] }}>
              {action === 'request' ? (
                <TextInput
                  value={message}
                  onChangeText={setMessage}
                  placeholder={tr('studyGroups.requestMessage')}
                  placeholderTextColor={t.colors.textFaint}
                  accessibilityLabel={tr('studyGroups.requestMessage')}
                  multiline
                  maxLength={1000}
                  style={{ minHeight: 64, borderWidth: 1, borderColor: t.colors.border, borderRadius: 12, padding: t.space[3], color: t.colors.text, backgroundColor: t.colors.surface, textAlignVertical: 'top' }}
                />
              ) : null}
              <Button
                label={tr(action === 'request' ? 'studyGroups.request' : action === 'password' ? 'studyGroups.joinWithPassword' : 'studyGroups.join')}
                onPress={() => (action === 'password' ? setAskPassword(true) : void join())}
                loading={busy === 'join'}
                full
              />
              {action === 'password' ? <Text tone="muted" variant="caption">{tr('studyGroups.passwordHint')}</Text> : null}
            </View>
          )}
          {note ? <Text accessibilityLiveRegion="polite">{note}</Text> : null}

          {data.locked ? <Card><Text tone="muted">{tr('studyGroups.locked')}</Text></Card> : null}

          {c.description ? <Section title={tr('studyGroups.about2')}><Text>{c.description}</Text></Section> : c.summary ? <Text>{c.summary}</Text> : null}

          {member ? (
            <Section title={tr('studyGroups.sessions')}>
              {sessions.isError ? (
                <Text tone="muted">{errorMessage(sessions.error)}</Text>
              ) : !sessions.data ? (
                <ActivityIndicator color={t.colors.primary} />
              ) : sessions.data.items.length === 0 ? (
                <Text tone="muted">{tr('studyGroups.noSessions')}</Text>
              ) : (
                sessions.data.items.map((s) => (
                  <Card key={s.id} style={{ gap: 6 }}>
                    <Text weight="semibold">{s.title}</Text>
                    <Text tone="muted">🕒 {sessionWhen(s, locale)} · {tr(sessionModeKey(s.mode))}</Text>
                    {s.location ? <Text tone="muted">📍 {s.location}</Text> : null}
                    {s.description ? <Text>{s.description}</Text> : null}
                    {s.link ? (
                      <Pressable onPress={() => void openLink(s.link!, router)} accessibilityRole="link">
                        <Text style={{ color: t.colors.primary, textDecorationLine: 'underline' }}>🔗 {tr('studyGroups.joinOnline')}</Text>
                      </Pressable>
                    ) : null}
                    <Text tone="muted" variant="caption">{tr('studyGroups.goingCount', { going: s.going, maybe: s.maybe })}</Text>
                    <View style={{ flexDirection: 'row', gap: t.space[2], flexWrap: 'wrap' }}>
                      {RSVP_OPTIONS.map((opt) => {
                        const on = s.myRsvp === opt;
                        return (
                          <Pressable
                            key={opt}
                            onPress={() => void rsvp(s, opt)}
                            disabled={busy === `rsvp:${s.id}`}
                            accessibilityRole="button"
                            accessibilityState={{ selected: on }}
                            style={{ paddingVertical: 6, paddingHorizontal: 12, borderRadius: 16, borderWidth: 1, borderColor: on ? t.colors.primary : t.colors.border, backgroundColor: on ? t.colors.primary : 'transparent' }}
                          >
                            <Text variant="caption" tone={on ? 'onPrimary' : 'default'}>{tr(`studyGroups.rsvp.${opt}`)}</Text>
                          </Pressable>
                        );
                      })}
                    </View>
                  </Card>
                ))
              )}
            </Section>
          ) : null}

          {member ? (
            <Section title={tr('studyGroups.resources')}>
              <AddResource slug={slug} onAdded={() => void resources.refetch()} />
              {resources.isError ? (
                <Text tone="muted">{errorMessage(resources.error)}</Text>
              ) : !resources.data ? (
                <ActivityIndicator color={t.colors.primary} />
              ) : resources.data.items.length === 0 ? (
                <Text tone="muted">{tr('studyGroups.noResources')}</Text>
              ) : (
                resources.data.items.map((r) => (
                  <Card key={r.id} style={{ gap: 4 }}>
                    <View style={{ flexDirection: 'row', alignItems: 'center', gap: t.space[2] }}>
                      <Text style={{ flex: 1 }} weight="semibold">{r.kind === 'NOTE' ? '📝' : r.kind === 'FILE' ? '📎' : '🔗'} {r.title}</Text>
                      {r.mine || canManage(role) ? (
                        <Pressable onPress={() => removeResource(r)} accessibilityRole="button" accessibilityLabel={tr('studyGroups.removeResource')} hitSlop={8}>
                          <Ionicons name="trash-outline" size={18} color={t.colors.danger} />
                        </Pressable>
                      ) : null}
                    </View>
                    {r.body ? <Text>{r.body}</Text> : null}
                    {r.url ? (
                      <Pressable onPress={() => void openLink(r.url!, router)} accessibilityRole="link">
                        <Text numberOfLines={1} style={{ color: t.colors.primary, textDecorationLine: 'underline' }}>{r.kind === 'FILE' ? tr('studyGroups.openFile') : r.url}</Text>
                      </Pressable>
                    ) : null}
                    <Text tone="faint" variant="caption">{r.author} · {new Date(r.createdAt).toLocaleDateString(locale, { day: 'numeric', month: 'short' })}</Text>
                  </Card>
                ))
              )}
            </Section>
          ) : null}

          {data.announcements.length > 0 ? (
            <Section title={tr('studyGroups.announcements')}>
              {data.announcements.map((a) => (
                <Card key={a.id} style={{ gap: 4 }}>
                  <Text weight="semibold">📢 {a.title}</Text>
                  <Text>{a.body}</Text>
                  <Text tone="faint" variant="caption">{new Date(a.createdAt).toLocaleDateString(locale, { day: 'numeric', month: 'short', year: 'numeric' })}</Text>
                </Card>
              ))}
            </Section>
          ) : null}

          {c.rules ? <Section title={tr('studyGroups.rules')}><Text>{c.rules}</Text></Section> : null}

          {data.organisers.length > 0 ? (
            <Section title={tr('studyGroups.organisers')}>
              <Text tone="muted">{data.organisers.map((o) => `${o.name} (${tr(`studyGroups.role.${o.role === 'ADMIN' ? 'admin' : 'moderator'}`)})`).join(', ')}</Text>
            </Section>
          ) : null}

          {action === 'member' && role !== 'ADMIN' ? <Button label={tr('studyGroups.leave')} variant="ghost" onPress={leave} loading={busy === 'leave'} /> : null}
          <ReportLink targetType="COMMUNITY" targetId={c.id} name={c.name} />
        </View>
      </ScrollView>
      <PasswordModal visible={askPassword} busy={busy === 'join'} error={askPassword ? note : null} onClose={() => { setAskPassword(false); setNote(null); }} onSubmit={(pw) => void join(pw)} />
    </SafeAreaView>
  );
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  const t = useTheme();
  return (
    <View style={{ gap: t.space[2], marginTop: t.space[2] }}>
      <Text variant="heading" accessibilityRole="header">{title}</Text>
      {children}
    </View>
  );
}

function PasswordModal({ visible, busy, error, onClose, onSubmit }: { visible: boolean; busy: boolean; error: string | null; onClose: () => void; onSubmit: (password: string) => void }) {
  const t = useTheme();
  const { t: tr } = useTranslation();
  const [pw, setPw] = useState('');
  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onClose}>
      <KeyboardAvoidingView behavior="padding" style={{ flex: 1, justifyContent: 'center', padding: t.space[4], backgroundColor: 'rgba(0,0,0,0.5)' }}>
        <Card style={{ gap: t.space[3] }}>
          <Text variant="heading">{tr('studyGroups.passwordTitle')}</Text>
          <TextInput
            value={pw}
            onChangeText={setPw}
            secureTextEntry
            autoFocus
            autoCapitalize="none"
            autoCorrect={false}
            placeholder={tr('studyGroups.password')}
            placeholderTextColor={t.colors.textFaint}
            accessibilityLabel={tr('studyGroups.password')}
            onSubmitEditing={() => pw && onSubmit(pw)}
            style={{ borderWidth: 1, borderColor: t.colors.border, borderRadius: 12, padding: t.space[3], color: t.colors.text, backgroundColor: t.colors.background }}
          />
          {error ? <Text tone="danger">{error}</Text> : null}
          <Button label={tr('studyGroups.join')} onPress={() => onSubmit(pw)} disabled={!pw} loading={busy} full />
          <Button label={tr('common.cancel')} variant="ghost" onPress={() => { setPw(''); onClose(); }} full />
        </Card>
      </KeyboardAvoidingView>
    </Modal>
  );
}

/** Share a note or a link with the group. Files are shared from the website. */
function AddResource({ slug, onAdded }: { slug: string; onAdded: () => void }) {
  const t = useTheme();
  const { t: tr } = useTranslation();
  const [kind, setKind] = useState<'NOTE' | 'LINK' | null>(null);
  const [title, setTitle] = useState('');
  const [body, setBody] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const reset = () => { setKind(null); setTitle(''); setBody(''); setError(null); };

  if (!kind) {
    return (
      <View style={{ flexDirection: 'row', gap: t.space[2] }}>
        <Button label={tr('studyGroups.addNote')} variant="secondary" full={false} onPress={() => setKind('NOTE')} />
        <Button label={tr('studyGroups.addLink')} variant="secondary" full={false} onPress={() => setKind('LINK')} />
      </View>
    );
  }
  const submit = async () => {
    setError(null);
    if (title.trim().length < 2) return setError(tr('studyGroups.needTitle'));
    const url = kind === 'LINK' ? cleanUrl(body) : null;
    if (kind === 'LINK' && !url) return setError(tr('studyGroups.needLink'));
    if (kind === 'NOTE' && !body.trim()) return setError(tr('studyGroups.needNote'));
    setBusy(true);
    try {
      const reply = await api.studyGroups.addResource(slug, kind === 'NOTE' ? { kind, title: title.trim(), body: body.trim() } : { kind, title: title.trim(), url: url! });
      reset();
      // Held for a moderator: the list stays as it is until it is approved.
      if (heldForReview(reply)) return;
      onAdded();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };
  const field = { borderWidth: 1, borderColor: t.colors.border, borderRadius: 12, padding: t.space[3], color: t.colors.text, backgroundColor: t.colors.surface } as const;
  return (
    <Card style={{ gap: t.space[2] }}>
      <TextInput value={title} onChangeText={setTitle} maxLength={160} placeholder={tr('studyGroups.resourceTitle')} placeholderTextColor={t.colors.textFaint} accessibilityLabel={tr('studyGroups.resourceTitle')} style={field} />
      <TextInput
        value={body}
        onChangeText={setBody}
        multiline={kind === 'NOTE'}
        maxLength={kind === 'NOTE' ? 20000 : 600}
        autoCapitalize={kind === 'LINK' ? 'none' : 'sentences'}
        keyboardType={kind === 'LINK' ? 'url' : 'default'}
        placeholder={tr(kind === 'NOTE' ? 'studyGroups.noteBody' : 'studyGroups.linkUrl')}
        placeholderTextColor={t.colors.textFaint}
        accessibilityLabel={tr(kind === 'NOTE' ? 'studyGroups.noteBody' : 'studyGroups.linkUrl')}
        style={[field, kind === 'NOTE' ? { minHeight: 96, textAlignVertical: 'top' } : null]}
      />
      {error ? <Text tone="danger">{error}</Text> : null}
      <View style={{ flexDirection: 'row', gap: t.space[2] }}>
        <Button label={tr('studyGroups.share')} full={false} onPress={() => void submit()} loading={busy} />
        <Button label={tr('common.cancel')} variant="ghost" full={false} onPress={reset} />
      </View>
    </Card>
  );
}
