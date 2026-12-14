import Ionicons from '@expo/vector-icons/Ionicons';
import type { JoinRequest, StudySession } from '@enhakkore/api-client';
import { ApiError } from '@enhakkore/api-client';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { type ReactNode, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ActivityIndicator, Alert, Pressable, RefreshControl, ScrollView, Share, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { api } from '@/core/api';
import { errorMessage } from '@/core/errors';
import { Avatar } from '@/features/chats/Avatar';
import { Button, Card, OfflineBanner, Text, TextField, useTheme } from '@/ui';
import { BackButton } from '@/ui/AccountButton';
import { usePullRefresh } from '@/ui/usePullRefresh';
import { ChoiceChips, Note, OptionCard, Sheet } from '../happenings/kit';
import { absolute } from '../impact/data';
import {
  PLAN_DURATIONS,
  PLAN_TIMES,
  accessOf,
  canManage,
  isAdmin,
  planDays,
  sessionModeKey,
  sessionProblem,
  sessionTimes,
  sessionWhen,
  studyGroupKey,
  studyManage,
  type StudyAccess,
} from './data';

/**
 * Managing a study group from the phone, for its admin and moderators, with
 * the website's endpoints: join requests, invitation links, the group
 * password, who can join, and planning or cancelling sessions. The server
 * decides every change (moderators cannot change access or the password).
 */
export function ManageStudyGroupScreen({ slug }: { slug: string }) {
  const t = useTheme();
  const { t: tr, i18n } = useTranslation();
  const qc = useQueryClient();
  const locale = i18n.language === 'sw' ? 'sw-TZ' : 'en-GB';
  const group = useQuery({ queryKey: studyGroupKey(slug), queryFn: () => api.studyGroups.get(slug) });
  const role = group.data?.viewer?.role ?? null;
  const allowed = canManage(role);
  const admin = isAdmin(role);
  const requests = useQuery({ queryKey: [...studyGroupKey(slug), 'requests'], queryFn: () => api.communities.requests(slug), enabled: allowed, retry: false });
  const invites = useQuery({ queryKey: [...studyGroupKey(slug), 'invites'], queryFn: () => studyManage.invites(slug), enabled: allowed });
  const sessions = useQuery({ queryKey: [...studyGroupKey(slug), 'sessions'], queryFn: () => api.studyGroups.sessions(slug), enabled: allowed });
  const pull = usePullRefresh(async () => {
    await Promise.all([group.refetch(), requests.refetch(), invites.refetch(), sessions.refetch()]);
  });
  const [busy, setBusy] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [password, setPassword] = useState('');
  const [planning, setPlanning] = useState(false);

  const run = async (key: string, work: () => Promise<unknown>, done?: string) => {
    setBusy(key);
    setNote(null);
    try {
      await work();
      if (done) setNote(done);
    } catch (error) {
      setNote(errorMessage(error));
    } finally {
      setBusy(null);
    }
  };

  if (!group.data) {
    return (
      <SafeAreaView edges={['top']} style={{ flex: 1, backgroundColor: t.colors.background }}>
        <View style={{ padding: t.space[3] }}><BackButton /></View>
        {group.isError ? <Card style={{ margin: t.space[4] }}><Text>{errorMessage(group.error)}</Text></Card> : <ActivityIndicator style={{ marginTop: t.space[8] }} color={t.colors.primary} />}
      </SafeAreaView>
    );
  }
  const c = group.data.community;
  const access = accessOf(c.accessType);
  const requestsHidden = requests.error instanceof ApiError && requests.error.status === 403;

  const answer = (r: JoinRequest, accept: boolean) =>
    run(`req:${r.userId}`, async () => {
      await api.communities.answerRequest(slug, r.userId, accept);
      await Promise.all([requests.refetch(), qc.invalidateQueries({ queryKey: studyGroupKey(slug) })]);
    }, accept ? tr('manage.accepted', { name: r.member.name }) : tr('manage.declined', { name: r.member.name }));

  const newInvite = (single: boolean) =>
    run(single ? 'invite1' : 'invite7', async () => {
      const r = await studyManage.newInvite(slug, single ? { days: 2, maxUses: 1 } : { days: 7 });
      await invites.refetch();
      await Share.share({ message: tr('listing.manageGroup.inviteMessage', { name: c.name, link: r.link }), url: r.link });
    });
  const revoke = (id: string) =>
    Alert.alert(tr('listing.manageGroup.revokeTitle'), tr('listing.manageGroup.revokeBody'), [
      { text: tr('common.cancel'), style: 'cancel' },
      { text: tr('listing.manageGroup.revoke'), style: 'destructive', onPress: () => void run(`rev:${id}`, async () => { await studyManage.revokeInvite(slug, id); await invites.refetch(); }, tr('listing.manageGroup.revoked')) },
    ]);
  const savePassword = (value: string | null) =>
    run('password', async () => {
      await studyManage.setPassword(slug, value);
      setPassword('');
      await invites.refetch();
    }, value ? tr('listing.manageGroup.passwordSet') : tr('listing.manageGroup.passwordRemoved'));
  const changeAccess = (next: StudyAccess) => {
    if (next === access) return;
    void run('access', async () => {
      await studyManage.setAccess(slug, next);
      await qc.invalidateQueries({ queryKey: studyGroupKey(slug) });
      await qc.invalidateQueries({ queryKey: ['studyGroups'] });
    }, tr('listing.manageGroup.accessChanged'));
  };
  const cancel = (s: StudySession) =>
    Alert.alert(tr('listing.manageGroup.cancelTitle'), s.title, [
      { text: tr('common.back'), style: 'cancel' },
      { text: tr('listing.manageGroup.cancelSession'), style: 'destructive', onPress: () => void run(`ses:${s.id}`, async () => { await studyManage.cancelSession(slug, s.id); await sessions.refetch(); }, tr('listing.manageGroup.sessionCancelled')) },
    ]);

  return (
    <SafeAreaView edges={['top']} style={{ flex: 1, backgroundColor: t.colors.background }} testID="manage-study-group">
      <OfflineBanner />
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: t.space[2], paddingHorizontal: t.space[3], paddingVertical: t.space[2] }}>
        <BackButton />
        <View style={{ flex: 1 }}>
          <Text variant="heading" accessibilityRole="header">{tr('manage.title')}</Text>
          <Text variant="caption" tone="muted" numberOfLines={1}>{c.name}</Text>
        </View>
      </View>
      {!allowed ? (
        <Card style={{ margin: t.space[4] }}><Text>{tr('listing.manageGroup.notAllowed')}</Text></Card>
      ) : (
        <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={{ padding: t.space[4], gap: t.space[5], paddingBottom: t.space[8] }} refreshControl={<RefreshControl refreshing={pull.refreshing} onRefresh={pull.onRefresh} tintColor={t.colors.primary} />}>
          {note ? <Note>{note}</Note> : null}

          {/* Sessions */}
          <Section title={tr('studyGroups.sessions')} action={<Button label={`＋ ${tr('listing.manageGroup.plan')}`} full={false} onPress={() => setPlanning(true)} testID="plan-session" />}>
            {!sessions.data ? (
              sessions.isError ? <Text tone="muted">{errorMessage(sessions.error)}</Text> : <ActivityIndicator color={t.colors.primary} />
            ) : sessions.data.items.length === 0 ? (
              <Note>{tr('studyGroups.noSessions')}</Note>
            ) : (
              sessions.data.items.map((s) => (
                <View key={s.id} style={{ flexDirection: 'row', alignItems: 'center', gap: t.space[3], padding: t.space[4], borderRadius: 18, borderWidth: 1, borderColor: t.colors.border, backgroundColor: t.colors.surface }}>
                  <View style={{ flex: 1, gap: 2 }}>
                    <Text weight="bold">{s.title}</Text>
                    <Text variant="caption" tone="muted">{`${sessionWhen(s, locale)} · ${tr(sessionModeKey(s.mode))}`}</Text>
                    <Text variant="caption" tone="muted">{tr('studyGroups.goingCount', { going: s.going, maybe: s.maybe })}</Text>
                  </View>
                  {busy === `ses:${s.id}` ? <ActivityIndicator color={t.colors.primary} /> : (
                    <Pressable onPress={() => cancel(s)} accessibilityRole="button" accessibilityLabel={tr('listing.manageGroup.cancelSession')} hitSlop={8}>
                      <Ionicons name="close-circle-outline" size={24} color={t.colors.danger} />
                    </Pressable>
                  )}
                </View>
              ))
            )}
          </Section>

          {/* Join requests */}
          {!requestsHidden && (access === 'approval' || (requests.data?.items.length ?? 0) > 0) ? (
            <Section title={`${tr('manage.requests')}${requests.data?.items.length ? ` (${requests.data.items.length})` : ''}`}>
              {!requests.data ? (
                requests.isError ? <Text tone="muted">{errorMessage(requests.error)}</Text> : <ActivityIndicator color={t.colors.primary} />
              ) : requests.data.items.length === 0 ? (
                <Note>{tr('manage.noRequests')}</Note>
              ) : (
                requests.data.items.map((r) => (
                  <View key={r.userId} style={{ gap: t.space[2], padding: t.space[4], borderRadius: 18, borderWidth: 1, borderColor: t.colors.border, backgroundColor: t.colors.surface }}>
                    <View style={{ flexDirection: 'row', alignItems: 'center', gap: t.space[3] }}>
                      <Avatar name={r.member.name} uri={absolute(r.member.avatarUrl)} size={40} />
                      <View style={{ flex: 1 }}>
                        <Text weight="semibold">{r.member.name}</Text>
                        {r.member.city ? <Text variant="caption" tone="muted">{r.member.city}</Text> : null}
                      </View>
                    </View>
                    {r.message ? <Text>“{r.message}”</Text> : null}
                    <View style={{ flexDirection: 'row', gap: t.space[2] }}>
                      <Button label={tr('manage.accept')} full={false} onPress={() => void answer(r, true)} loading={busy === `req:${r.userId}`} />
                      <Button label={tr('manage.decline')} variant="secondary" full={false} onPress={() => void answer(r, false)} disabled={busy === `req:${r.userId}`} />
                    </View>
                  </View>
                ))
              )}
            </Section>
          ) : null}

          {/* Invitations */}
          <Section title={tr('listing.manageGroup.invites')}>
            <Text variant="caption" tone="muted">{tr('listing.manageGroup.invitesHelp')}</Text>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: t.space[2] }}>
              <Button label={`🔗 ${tr('listing.manageGroup.invite7')}`} full={false} onPress={() => void newInvite(false)} loading={busy === 'invite7'} />
              <Button label={tr('listing.manageGroup.invite1')} variant="secondary" full={false} onPress={() => void newInvite(true)} loading={busy === 'invite1'} />
            </View>
            {(invites.data?.items ?? []).slice(0, 10).map((inv) => (
              <View key={inv.id} style={{ flexDirection: 'row', alignItems: 'center', gap: t.space[3], paddingVertical: t.space[2], borderBottomWidth: 1, borderBottomColor: t.colors.border }}>
                <Ionicons name={inv.active ? 'link' : 'link-outline'} size={18} color={inv.active ? t.colors.highlightText : t.colors.textFaint} />
                <View style={{ flex: 1 }}>
                  <Text variant="caption" weight="semibold">{new Date(inv.createdAt).toLocaleDateString(locale, { day: 'numeric', month: 'short' })}{inv.expiresAt ? ` → ${new Date(inv.expiresAt).toLocaleDateString(locale, { day: 'numeric', month: 'short' })}` : ''}</Text>
                  <Text variant="caption" tone="muted">{tr('listing.manageGroup.uses', { uses: inv.uses, max: inv.maxUses ?? '∞' })}</Text>
                </View>
                {inv.active ? (
                  <Button label={tr('listing.manageGroup.revoke')} variant="ghost" full={false} onPress={() => revoke(inv.id)} loading={busy === `rev:${inv.id}`} />
                ) : (
                  <Text variant="caption" tone="faint">{tr('listing.manageGroup.inactive')}</Text>
                )}
              </View>
            ))}
          </Section>

          {/* Who can join and the password: the admin only */}
          {admin ? (
            <Section title={tr('listing.manageGroup.access')}>
              {(['open', 'approval', 'private'] as StudyAccess[]).map((a) => (
                <OptionCard key={a} icon={a === 'open' ? '🌍' : a === 'approval' ? '✋' : '🔒'} title={tr(`listing.access.${a}`)} body={tr(`listing.access.${a}Body`)} selected={access === a} onPress={() => changeAccess(a)} />
              ))}
              {access === 'private' ? (
                <View style={{ gap: t.space[2], padding: t.space[4], borderRadius: 18, backgroundColor: t.colors.surfaceRaised }}>
                  <Text weight="semibold">{tr(invites.data?.hasPassword ? 'listing.manageGroup.hasPassword' : 'listing.manageGroup.noPassword')}</Text>
                  <TextField label={tr('listing.manageGroup.newPassword')} value={password} onChangeText={setPassword} secret maxLength={100} autoComplete="new-password" showLabel={tr('listing.show')} hideLabel={tr('listing.hide')} hint={tr('listing.newGroup.passwordHint')} />
                  <View style={{ flexDirection: 'row', gap: t.space[2] }}>
                    <Button label={tr('listing.manageGroup.setPassword')} full={false} disabled={password.length < 6} onPress={() => void savePassword(password)} loading={busy === 'password'} />
                    {invites.data?.hasPassword ? <Button label={tr('listing.manageGroup.removePassword')} variant="secondary" full={false} onPress={() => void savePassword(null)} disabled={busy === 'password'} /> : null}
                  </View>
                </View>
              ) : null}
            </Section>
          ) : null}
        </ScrollView>
      )}
      <PlanSessionSheet visible={planning} slug={slug} onClose={() => setPlanning(false)} onPlanned={() => { setPlanning(false); setNote(tr('listing.manageGroup.planned')); void sessions.refetch(); void qc.invalidateQueries({ queryKey: [...studyGroupKey(slug), 'sessions'] }); }} />
    </SafeAreaView>
  );
}

function Section({ title, action, children }: { title: string; action?: ReactNode; children: ReactNode }) {
  const t = useTheme();
  return (
    <View style={{ gap: t.space[3] }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: t.space[2] }}>
        <Text variant="heading" accessibilityRole="header" style={{ flex: 1 }}>{title}</Text>
        {action}
      </View>
      {children}
    </View>
  );
}

/** Plan a session: title, how it meets, a day and a time from chips, how long, and where. */
function PlanSessionSheet({ visible, slug, onClose, onPlanned }: { visible: boolean; slug: string; onClose: () => void; onPlanned: () => void }) {
  const t = useTheme();
  const { t: tr, i18n } = useTranslation();
  const locale = i18n.language === 'sw' ? 'sw-TZ' : 'en-GB';
  const days = useMemo(() => planDays(), []);
  const [title, setTitle] = useState('');
  const [mode, setMode] = useState<StudySession['mode']>('ONLINE');
  const [day, setDay] = useState(0);
  const [time, setTime] = useState('18:00');
  const [minutes, setMinutes] = useState(60);
  const [location, setLocation] = useState('');
  const [link, setLink] = useState('');
  const [description, setDescription] = useState('');
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  const submit = async () => {
    const { startsAt, endsAt } = sessionTimes(days[day]!, time, minutes);
    const issue = sessionProblem({ title, mode, location, link, startsAt });
    if (issue) return setProblem(tr(`listing.plan.problem.${issue}`));
    setBusy(true);
    setProblem(null);
    try {
      const url = link.trim() ? (/^https?:\/\//i.test(link.trim()) ? link.trim() : `https://${link.trim()}`) : '';
      await studyManage.addSession(slug, { title: title.trim(), description: description.trim(), mode, startsAt, endsAt, location: mode === 'ONLINE' ? '' : location.trim(), link: mode === 'PHYSICAL' ? '' : url });
      setTitle('');
      setDescription('');
      onPlanned();
    } catch (error) {
      setProblem(errorMessage(error));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Sheet visible={visible} title={tr('listing.plan.title')} onClose={onClose} testID="plan-session-sheet" footer={<Button label={tr('listing.plan.submit')} onPress={() => void submit()} loading={busy} disabled={title.trim().length < 3} />}>
      <TextField label={tr('listing.plan.name')} value={title} onChangeText={setTitle} maxLength={140} placeholder={tr('listing.plan.namePlaceholder')} />
      <ChoiceChips<StudySession['mode']> label={tr('listing.plan.mode')} value={mode} onPick={setMode} options={[['ONLINE', tr('studyGroups.mode.online')], ['PHYSICAL', tr('studyGroups.mode.inPerson')], ['HYBRID', tr('studyGroups.mode.both')]]} />
      <Text variant="label" weight="semibold" tone="muted">{tr('listing.plan.day')}</Text>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8 }}>
        {days.map((d, i) => {
          const on = i === day;
          return (
            <Pressable key={d.toISOString()} onPress={() => setDay(i)} accessibilityRole="radio" accessibilityState={{ selected: on }} style={{ width: 60, paddingVertical: 8, alignItems: 'center', borderRadius: 16, backgroundColor: on ? t.colors.header : t.colors.surface, borderWidth: 1, borderColor: on ? t.colors.header : t.colors.border }}>
              <Text variant="caption" weight="bold" style={{ color: on ? t.colors.gradientStart : t.colors.textMuted }}>{i === 0 ? tr('listing.plan.today') : d.toLocaleDateString(locale, { weekday: 'short' })}</Text>
              <Text variant="heading" weight="bold" style={{ color: on ? 'white' : t.colors.text }}>{d.getDate()}</Text>
            </Pressable>
          );
        })}
      </ScrollView>
      <Text variant="label" weight="semibold" tone="muted">{tr('listing.plan.time')}</Text>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8 }}>
        {PLAN_TIMES.map((x) => {
          const on = x === time;
          return (
            <Pressable key={x} onPress={() => setTime(x)} accessibilityRole="radio" accessibilityState={{ selected: on }} style={{ minHeight: 40, justifyContent: 'center', paddingHorizontal: 14, borderRadius: 999, backgroundColor: on ? t.colors.highlight : t.colors.surface, borderWidth: 1, borderColor: on ? t.colors.highlight : t.colors.border }}>
              <Text variant="label" weight="semibold" style={{ color: on ? t.colors.onHighlight : t.colors.text }}>{x}</Text>
            </Pressable>
          );
        })}
      </ScrollView>
      <ChoiceChips<string> label={tr('listing.plan.length')} value={String(minutes)} onPick={(v) => setMinutes(Number(v))} options={PLAN_DURATIONS.map((m) => [String(m), m < 60 ? tr('listing.plan.minutes', { count: m }) : tr('listing.plan.hours', { count: m / 60 })] as [string, string])} />
      {mode !== 'ONLINE' ? <TextField label={tr('listing.plan.location')} value={location} onChangeText={setLocation} maxLength={200} /> : null}
      {mode !== 'PHYSICAL' ? <TextField label={tr('listing.plan.link')} value={link} onChangeText={setLink} maxLength={500} autoCapitalize="none" keyboardType="url" placeholder="https://" /> : null}
      <TextField label={tr('listing.plan.notes')} value={description} onChangeText={setDescription} maxLength={2000} multiline style={{ minHeight: 72, textAlignVertical: 'top' }} />
      {problem ? <Note tone="danger">{problem}</Note> : null}
    </Sheet>
  );
}
