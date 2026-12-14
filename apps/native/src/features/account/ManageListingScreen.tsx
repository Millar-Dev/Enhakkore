import Ionicons from '@expo/vector-icons/Ionicons';
import { ApiError } from '@enhakkore/api-client';
import { useQueryClient } from '@tanstack/react-query';
import { Image } from 'expo-image';
import { router } from 'expo-router';
import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Alert, Pressable, Share, View } from 'react-native';
import { api, client } from '@/core/api';
import { API_URL } from '@/core/config/env';
import { errorMessage } from '@/core/errors';
import { sized } from '@/core/images';
import { tokenStore } from '@/core/session/tokenStore';
import { Banner, Button, Text, useTheme } from '@/ui';
import { DayStrip, Field, Input, Pills, Segment, Sheet, Stepper, ToggleRow, tap } from '../host/parts';
import { nextDays } from '../host/form';
import { absolute } from '../impact/data';
import {
  decisionsFor,
  editFrom,
  editPatch,
  editProblem,
  hostingKeys,
  lifecycleActions,
  localIso,
  peopleCount,
  statusTone,
  upcomingSessions,
  useActivityDetail,
  useAttendees,
  useHostOverview,
  who,
  type ActionSpec,
  type ActivityDetail,
  type ActivityEdit,
  type Decision,
  type ManageKind,
} from './hosting';
import { plainStatus } from './records';
import { AccountPage, ActionTile, ChipTabs, Empty, Loading, RowCard, SectionTitle, StatusPill } from './ui';

/** /account/hosting/[kind]/[id]: manage one activity or event the member organises. */
export function ManageListingScreen({ kind, id }: { kind: ManageKind; id: string }) {
  return kind === 'event' ? <ManageEvent id={id} /> : <ManageActivity id={id} />;
}

function useStatus() {
  const { t: tr } = useTranslation();
  return (s: string) => tr(`acct.status.${s}`, { defaultValue: plainStatus(s) });
}

function useWhen() {
  const { i18n } = useTranslation();
  return (iso: string | null | undefined) => (iso ? new Date(iso).toLocaleString(i18n.language, { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : '—');
}

/** Picture header with the title, state and one line of detail. */
function Hero({ image, title, status, line, icon }: { image: string | null | undefined; title: string; status: string; line: string; icon: keyof typeof Ionicons.glyphMap }) {
  const t = useTheme();
  const label = useStatus();
  const uri = absolute(image ?? null);
  return (
    <View style={{ borderRadius: 24, overflow: 'hidden', backgroundColor: t.colors.surfaceInverse, minHeight: 150, justifyContent: 'flex-end' }}>
      {uri ? <Image source={{ uri: sized(uri, 400) }} style={{ position: 'absolute', top: 0, left: 0, right: 0, bottom: 0 }} contentFit="cover" /> : <Ionicons name={icon} size={64} color={t.colors.highlight} style={{ position: 'absolute', right: 20, top: 20, opacity: 0.35 }} />}
      <View style={{ padding: t.space[4], gap: 6, backgroundColor: 'rgba(7,9,15,0.6)' }}>
        <StatusPill label={label(status)} tone={statusTone(status)} />
        <Text variant="heading" style={{ color: '#fff' }} numberOfLines={2}>
          {title}
        </Text>
        <Text variant="caption" style={{ color: 'rgba(255,255,255,0.8)' }}>
          {line}
        </Text>
      </View>
    </View>
  );
}

async function openChat(subjectType: 'ACTIVITY' | 'EVENT', subjectId: string, title: string) {
  try {
    const { id } = await api.chats.openGroup(subjectType, subjectId);
    router.push(`/chats/group/${id}` as never);
  } catch (error) {
    Alert.alert(title, errorMessage(error));
  }
}

/* -------------------------------- Activity -------------------------------- */

type ActivityTab = 'overview' | 'sessions' | 'people';
const TIMES = ['07:00', '09:00', '12:00', '15:00', '17:00', '18:30', '20:00'];

function ManageActivity({ id }: { id: string }) {
  const t = useTheme();
  const { t: tr } = useTranslation();
  const qc = useQueryClient();
  const when = useWhen();
  const label = useStatus();
  const detail = useActivityDetail(id);
  const [tab, setTab] = useState<ActivityTab>('overview');
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [editing, setEditing] = useState<ActivityEdit | null>(null);
  const [editError, setEditError] = useState<string | null>(null);
  const [announce, setAnnounce] = useState<string | null>(null);
  const [lifecycle, setLifecycle] = useState<{ spec: ActionSpec; reason: string } | null>(null);
  const [adding, setAdding] = useState<{ day: string; time: string } | null>(null);
  const [cancelling, setCancelling] = useState<{ sessionId: string; note: string } | null>(null);

  const data = detail.data;
  const a = data?.activity;
  const refresh = async () => {
    await detail.refetch();
    void qc.invalidateQueries({ queryKey: hostingKeys.overview });
    void qc.invalidateQueries({ queryKey: hostingKeys.requests });
  };

  /** Runs one organiser action and says how it went at the top of the screen. */
  const run = async (key: string, fn: () => Promise<unknown>, ok: string | ((result: unknown) => string)) => {
    setBusy(key);
    setMessage(null);
    try {
      const result = await fn();
      setMessage({ ok: true, text: typeof ok === 'function' ? ok(result) : ok });
      await refresh();
      return true;
    } catch (error) {
      setMessage({ ok: false, text: errorMessage(error) });
      return false;
    } finally {
      setBusy(null);
    }
  };

  const base = `/host/activities/${encodeURIComponent(id)}`;
  const doAction = (spec: ActionSpec, reason?: string) =>
    run(`status-${spec.action}`, () => client.post(`${base}/status`, { action: spec.action, reason: reason?.trim() || undefined }), tr(`acct.manage.done.${spec.action}`));

  const startAction = (spec: ActionSpec) => {
    if (spec.reason) return setLifecycle({ spec, reason: '' });
    if (spec.confirm) {
      return Alert.alert(tr(`acct.manage.action.${spec.action}`), tr(`acct.manage.confirm.${spec.action}`), [
        { text: tr('common.cancel'), style: 'cancel' },
        { text: tr(`acct.manage.action.${spec.action}`), style: spec.tone === 'danger' ? 'destructive' : 'default', onPress: () => void doAction(spec) },
      ]);
    }
    void doAction(spec);
  };

  const decide = (participantId: string, decision: Decision, name: string) =>
    run(`p-${participantId}`, () => client.post(`/community/hosting/participants/${encodeURIComponent(participantId)}`, { status: decision }), tr(`acct.manage.decided.${decision}`, { name }));

  const exportCsv = async () => {
    setBusy('export');
    try {
      const token = await tokenStore.get();
      const response = await fetch(`${API_URL.replace(/\/+$/, '')}${base}/export`, { headers: { Authorization: `Bearer ${token ?? ''}` } });
      if (!response.ok) throw new ApiError(response.status, 'export_failed', tr('acct.manage.exportFailed'));
      await Share.share({ title: `${a?.slug ?? 'activity'}-participants.csv`, message: await response.text() });
    } catch (error) {
      setMessage({ ok: false, text: errorMessage(error) });
    } finally {
      setBusy(null);
    }
  };

  const saveEdit = async () => {
    if (!a || !editing) return;
    const problem = editProblem(editing, a.spotsTaken);
    if (problem) return setEditError(tr(`acct.manage.editProblem.${problem}`, { count: a.spotsTaken }));
    const patch = editPatch(a, editing);
    if (!Object.keys(patch).length) return setEditing(null);
    setEditError(null);
    const ok = await run('edit', () => client.patch(base, patch), tr('acct.manage.saved'));
    if (ok) setEditing(null);
  };

  if (!data || !a) {
    return (
      <AccountPage title={tr('acct.manage.title')} testID="manage-activity" refresh={detail.refetch}>
        <Loading query={detail} />
      </AccountPage>
    );
  }

  const upcoming = upcomingSessions(data.sessions);
  const waiting = data.participants.filter((p) => p.status === 'REQUESTED');
  const live = ['PUBLISHED', 'FULL', 'PAUSED', 'COMPLETED', 'CANCELLED'].includes(a.status);
  const schedule = a.scheduleType === 'ONE_TIME' ? when(a.startsAt) : a.recurrence ?? tr(`acct.manage.schedule.${a.scheduleType}`, { defaultValue: plainStatus(a.scheduleType) });
  const going = tr('acct.hosting.going', { count: a.spotsTaken, capacity: a.capacity ? ` / ${a.capacity}` : '' });

  return (
    <AccountPage
      title={a.title}
      subtitle={tr('acct.manage.title')}
      testID="manage-activity"
      refresh={refresh}
      top={<ChipTabs testID="manage-tab" value={tab} onChange={setTab} items={[{ key: 'overview', label: tr('acct.manage.tab.overview') }, { key: 'sessions', label: tr('acct.manage.tab.sessions'), count: upcoming.length }, { key: 'people', label: tr('acct.manage.tab.people'), count: peopleCount(data) }]} />}
    >
      <Hero image={a.coverImage} title={a.title} status={a.status} line={`${schedule} · ${going}`} icon="walk-outline" />
      {a.reviewNotes && ['PENDING_REVIEW', 'REJECTED', 'CHANGES_REQUESTED'].includes(a.status) ? <Banner tone="warning" message={a.reviewNotes} /> : null}
      {message ? <Banner tone={message.ok ? 'info' : 'danger'} message={message.text} /> : null}

      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 10 }}>
        <ActionTile icon="people-outline" label={tr('acct.manage.tile.people')} badge={waiting.length} onPress={() => setTab('people')} testID="tile-people" />
        <ActionTile icon="qr-code-outline" label={tr('acct.manage.tile.checkIn')} onPress={() => router.push('/account/scanner')} testID="tile-checkin" />
        <ActionTile icon="megaphone-outline" label={tr('acct.manage.tile.announce')} onPress={() => setAnnounce('')} testID="tile-announce" />
        <ActionTile icon="create-outline" label={tr('acct.manage.tile.edit')} onPress={() => { setEditError(null); setEditing(editFrom(a)); }} testID="tile-edit" />
        <ActionTile icon="calendar-outline" label={tr('acct.manage.tile.schedule')} onPress={() => setTab('sessions')} testID="tile-schedule" />
        <ActionTile icon="share-outline" label={tr('acct.manage.tile.export')} onPress={() => void exportCsv()} testID="tile-export" />
      </View>

      {tab === 'overview' ? (
        <>
          {lifecycleActions(a.status).length ? (
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
              {lifecycleActions(a.status).map((spec) => (
                <Button key={spec.action} full={false} label={tr(`acct.manage.action.${spec.action}${spec.action === 'cancel' && a.status === 'DRAFT' ? 'Draft' : spec.action === 'cancel' && a.status === 'PENDING_REVIEW' ? 'Review' : ''}`)} variant={spec.tone} loading={busy === `status-${spec.action}`} disabled={!!busy} onPress={() => startAction(spec)} />
              ))}
            </View>
          ) : null}
          {live ? <Button label={tr('acct.manage.viewPage')} variant="secondary" onPress={() => router.push(`/activities/${a.slug}` as never)} /> : null}
          {waiting.length ? (
            <Pressable onPress={() => setTab('people')} accessibilityRole="button" style={{ padding: t.space[3], borderRadius: 14, backgroundColor: t.colors.highlight }}>
              <Text weight="bold" style={{ color: t.colors.onHighlight }}>{tr('acct.manage.waiting', { count: waiting.length })}</Text>
            </Pressable>
          ) : null}
          <View style={{ gap: t.space[3], padding: t.space[4], borderRadius: t.radius.card, borderWidth: 1, borderColor: t.colors.border, backgroundColor: t.colors.surface }}>
            <Text weight="semibold">{tr('acct.manage.joinMode')}</Text>
            <Segment
              label={tr('acct.manage.joinMode')}
              items={[['INSTANT', tr('acct.manage.join.INSTANT')], ['APPROVAL', tr('acct.manage.join.APPROVAL')]]}
              value={(a.joinMode ?? 'INSTANT') as 'INSTANT' | 'APPROVAL'}
              onChange={(mode) => void run('join', () => client.patch(base, { joinMode: mode }), tr(`acct.manage.joinSaved.${mode}`))}
            />
            <ToggleRow label={tr('acct.manage.chat')} hint={tr('acct.manage.chatHint')} value={!!a.chatEnabled} onChange={(on) => void run('chat', () => client.patch(base, { chatEnabled: on }), tr(on ? 'acct.manage.chatOn' : 'acct.manage.chatOff'))} testID="manage-chat" />
            {a.chatEnabled ? <Button label={tr('acct.manage.openChat')} variant="ghost" onPress={() => void openChat('ACTIVITY', a.id, a.title)} /> : null}
          </View>
          {a.summary ? <Text tone="muted">{a.summary}</Text> : null}
          {a.meetingPoint ? <RowCard icon="location-outline" title={a.meetingPoint} lines={[tr('acct.manage.meetingPoint')]} /> : null}
        </>
      ) : tab === 'sessions' ? (
        <>
          {data.sessions.length === 0 ? <Empty icon="calendar-outline" text={tr(a.scheduleType === 'ONGOING' ? 'acct.manage.ongoing' : 'acct.manage.oneTime', { when: when(a.startsAt) })} /> : null}
          {data.sessions.map((s) => {
            const future = new Date(s.startsAt).getTime() > Date.now();
            return (
              <RowCard
                key={s.id}
                icon="time-outline"
                title={when(s.startsAt)}
                lines={[s.meetingPoint ?? a.meetingPoint, tr('acct.manage.sessionCounts', { registered: s.registered.length, capacity: s.capacity ? ` / ${s.capacity}` : '', attended: s.registered.filter((r) => r.attended).length }), s.notice]}
                right={<StatusPill label={tr(`acct.manage.session.${s.status}`, { defaultValue: plainStatus(s.status) })} tone={s.status === 'CANCELLED' ? 'danger' : s.status === 'CHANGED' ? 'default' : 'muted'} />}
              >
                {s.status !== 'CANCELLED' && future ? <Button label={tr('acct.manage.cancelDate')} variant="ghost" onPress={() => setCancelling({ sessionId: s.id, note: '' })} /> : null}
              </RowCard>
            );
          })}
          {!['CANCELLED', 'COMPLETED'].includes(a.status) ? <Button label={tr('acct.manage.addDate')} onPress={() => setAdding({ day: nextDays(2)[1]!, time: '18:30' })} /> : null}
        </>
      ) : (
        <People data={data} busy={busy} onDecide={decide} run={run} activityId={id} label={label} />
      )}

      {/* Edit */}
      <Sheet visible={!!editing} title={tr('acct.manage.tile.edit')} onClose={() => setEditing(null)} footer={<Button label={tr('common.save')} onPress={() => void saveEdit()} loading={busy === 'edit'} disabled={!!busy} />} testID="manage-edit-sheet">
        {editing ? (
          <>
            {editError ? <Banner tone="danger" message={editError} /> : null}
            <Field label={tr('acct.manage.field.title')}>
              <Input value={editing.title} onChangeText={(v) => setEditing({ ...editing, title: v })} maxLength={160} testID="edit-title" />
            </Field>
            <Field label={tr('acct.manage.field.summary')}>
              <Input value={editing.summary} onChangeText={(v) => setEditing({ ...editing, summary: v })} maxLength={300} />
            </Field>
            <Field label={tr('acct.manage.field.description')}>
              <Input value={editing.description} onChangeText={(v) => setEditing({ ...editing, description: v })} multiline maxLength={8000} />
            </Field>
            <Field label={tr('acct.manage.field.meetingPoint')}>
              <Input value={editing.meetingPoint} onChangeText={(v) => setEditing({ ...editing, meetingPoint: v })} maxLength={200} />
            </Field>
            <Field label={tr('acct.manage.field.capacity')} hint={tr('acct.manage.field.capacityHint')}>
              <Stepper value={editing.capacity} onChange={(v) => setEditing({ ...editing, capacity: v })} label={tr('acct.manage.field.capacity')} />
            </Field>
            <Field label={tr('acct.manage.field.notice')} hint={tr('acct.manage.field.noticeHint')}>
              <Input value={editing.notice} onChangeText={(v) => setEditing({ ...editing, notice: v })} maxLength={500} />
            </Field>
          </>
        ) : null}
      </Sheet>

      {/* Announcement */}
      <Sheet
        visible={announce !== null}
        title={tr('acct.manage.tile.announce')}
        onClose={() => setAnnounce(null)}
        footer={
          <Button
            label={tr('acct.manage.send')}
            loading={busy === 'announce'}
            disabled={(announce ?? '').trim().length < 3 || !!busy}
            onPress={() =>
              void run('announce', () => client.post<{ sentTo: number }>(`${base}/announce`, { message: (announce ?? '').trim() }), (r) => tr('acct.manage.announced', { count: (r as { sentTo: number }).sentTo })).then((ok) => ok && setAnnounce(null))
            }
          />
        }
        testID="manage-announce-sheet"
      >
        <Text tone="muted">{tr('acct.manage.announceHint')}</Text>
        <Input value={announce ?? ''} onChangeText={setAnnounce} multiline maxLength={1000} placeholder={tr('acct.manage.announcePlaceholder')} testID="announce-text" />
      </Sheet>

      {/* Pause or cancel, with an optional message */}
      <Sheet
        visible={!!lifecycle}
        title={lifecycle ? tr(`acct.manage.action.${lifecycle.spec.action}`) : ''}
        onClose={() => setLifecycle(null)}
        footer={lifecycle ? <Button label={tr(`acct.manage.action.${lifecycle.spec.action}`)} variant={lifecycle.spec.tone === 'danger' ? 'danger' : 'primary'} loading={busy === `status-${lifecycle.spec.action}`} disabled={!!busy} onPress={() => void doAction(lifecycle.spec, lifecycle.reason).then(() => setLifecycle(null))} /> : null}
        testID="manage-lifecycle-sheet"
      >
        {lifecycle ? (
          <>
            <Text>{tr(`acct.manage.confirm.${lifecycle.spec.action}`)}</Text>
            <Field label={tr('acct.manage.reason')}>
              <Input value={lifecycle.reason} onChangeText={(v) => setLifecycle({ ...lifecycle, reason: v })} multiline maxLength={500} testID="lifecycle-reason" />
            </Field>
          </>
        ) : null}
      </Sheet>

      {/* Add a date */}
      <Sheet
        visible={!!adding}
        title={tr('acct.manage.addDate')}
        onClose={() => setAdding(null)}
        footer={
          <Button
            label={tr('acct.manage.add')}
            loading={busy === 'add'}
            disabled={!!busy || !adding || !localIso(adding.day, adding.time)}
            onPress={() => {
              const iso = adding ? localIso(adding.day, adding.time) : null;
              if (iso) void run('add', () => client.post(`${base}/sessions`, { startsAt: iso }), tr('acct.manage.dateAdded')).then((ok) => ok && setAdding(null));
            }}
          />
        }
        testID="manage-add-sheet"
      >
        {adding ? (
          <>
            <Field label={tr('acct.manage.day')}>
              <DayStrip value={adding.day} onPick={(day) => setAdding({ ...adding, day })} from={nextDays(1)[0]} />
            </Field>
            <Field label={tr('acct.manage.time')}>
              <Pills items={TIMES.map((x) => [x, x] as [string, string])} value={adding.time} onChange={(time) => setAdding({ ...adding, time })} />
              <Input value={adding.time} onChangeText={(time) => setAdding({ ...adding, time: time.replace(/[^0-9:]/g, '').slice(0, 5) })} keyboardType="numbers-and-punctuation" placeholder="18:30" accessibilityLabel={tr('acct.manage.time')} style={{ marginTop: 8, width: 120 }} />
            </Field>
          </>
        ) : null}
      </Sheet>

      {/* Cancel one date */}
      <Sheet
        visible={!!cancelling}
        title={tr('acct.manage.cancelDate')}
        onClose={() => setCancelling(null)}
        footer={cancelling ? <Button label={tr('acct.manage.cancelDate')} variant="danger" loading={busy === 'cancel-date'} disabled={!!busy} onPress={() => void run('cancel-date', () => client.patch(`${base}/sessions/${encodeURIComponent(cancelling.sessionId)}`, { cancel: true, notice: cancelling.note.trim() || undefined }), tr('acct.manage.dateCancelled')).then((ok) => ok && setCancelling(null))} /> : null}
        testID="manage-cancel-sheet"
      >
        {cancelling ? (
          <>
            <Text>{tr('acct.manage.cancelDateBody')}</Text>
            <Field label={tr('acct.manage.reason')}>
              <Input value={cancelling.note} onChangeText={(note) => setCancelling({ ...cancelling, note })} multiline maxLength={500} />
            </Field>
          </>
        ) : null}
      </Sheet>
    </AccountPage>
  );
}

function People({ data, busy, onDecide, run, activityId, label }: { data: ActivityDetail; busy: string | null; onDecide: (id: string, d: Decision, name: string) => Promise<unknown>; run: (key: string, fn: () => Promise<unknown>, ok: string) => Promise<boolean>; activityId: string; label: (s: string) => string }) {
  const t = useTheme();
  const { t: tr } = useTranslation();
  const when = useWhen();
  const withPeople = data.sessions.filter((s) => s.registered.length > 0);
  return (
    <>
      <SectionTitle count={data.participants.length}>{tr('acct.manage.requests')}</SectionTitle>
      {data.participants.length === 0 ? <Empty icon="people-outline" text={tr('acct.manage.noRequests')} /> : null}
      {data.participants.map((p) => {
        const name = who(p.user);
        const extra = p.checkedInAt ? tr('acct.manage.checkedIn') : p.attendedAt ? tr('acct.manage.attended') : null;
        return (
          <RowCard key={p.id} image={p.user.avatarUrl} icon="person-outline" title={name} lines={[[label(p.status), extra].filter(Boolean).join(' · '), p.message ? `“${p.message}”` : null]} testID={`participant-${p.id}`}>
            {decisionsFor(p.status).length ? (
              <View style={{ flexDirection: 'row', gap: 8 }}>
                {decisionsFor(p.status).map((d) => (
                  <View key={d} style={{ flex: 1 }}>
                    <Button label={tr(`acct.manage.decision.${d}`)} variant={d === 'APPROVED' ? 'primary' : d === 'DECLINED' ? 'danger' : 'secondary'} disabled={!!busy} loading={busy === `p-${p.id}` && d === 'APPROVED'} onPress={() => void onDecide(p.id, d, name)} />
                  </View>
                ))}
              </View>
            ) : p.status === 'APPROVED' && !p.checkedInAt ? (
              <Button
                label={p.attendedAt ? tr('acct.manage.attendedTick') : tr('acct.manage.markAttended')}
                variant={p.attendedAt ? 'secondary' : 'ghost'}
                disabled={!!busy}
                onPress={() => void run(`att-${p.id}`, () => client.post(`/recaps/attendance/${encodeURIComponent(activityId)}`, { userId: p.user.id, attended: !p.attendedAt }), p.attendedAt ? tr('acct.manage.attendanceRemoved') : tr('acct.manage.markedAttended', { name }))}
              />
            ) : null}
          </RowCard>
        );
      })}
      {withPeople.length ? <SectionTitle>{tr('acct.manage.perDate')}</SectionTitle> : null}
      {withPeople.map((s) => (
        <View key={s.id} style={{ gap: 6, padding: t.space[3], borderRadius: t.radius.card, borderWidth: 1, borderColor: t.colors.border, backgroundColor: t.colors.surface }}>
          <Text weight="semibold">{when(s.startsAt)}</Text>
          {s.registered.map((r) => (
            <View key={r.id} style={{ flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: 40 }}>
              <Text style={{ flex: 1 }}>{who(r.user)}</Text>
              {r.attended ? (
                <Text variant="caption" weight="bold" tone="success">{tr('acct.manage.attendedTick')}</Text>
              ) : (
                <Button label={tr('acct.manage.checkIn')} variant="secondary" full={false} disabled={!!busy} onPress={() => void run(`ci-${r.id}`, () => client.post(`/host/activities/${encodeURIComponent(activityId)}/attendance`, { registrationId: r.id }), tr('acct.manage.checkedInName', { name: who(r.user) }))} />
              )}
            </View>
          ))}
        </View>
      ))}
    </>
  );
}

/* ---------------------------------- Event --------------------------------- */

type EventFilter = 'all' | 'in' | 'waiting';

/**
 * An event the member manages. The website gives event managers the public
 * page, the group chat and the check-in list; registrations and payments for
 * events are handled by the Enhakkore team. The same here.
 */
function ManageEvent({ id }: { id: string }) {
  const t = useTheme();
  const { t: tr } = useTranslation();
  const when = useWhen();
  const overview = useHostOverview();
  const event = overview.data?.events.find((e) => e.id === id) ?? null;
  const attendees = useAttendees('EVENT', id);
  const [filter, setFilter] = useState<EventFilter>('all');
  const [q, setQ] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const refresh = () => Promise.all([overview.refetch(), attendees.refetch()]);

  const rows = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return (attendees.data?.items ?? [])
      .filter((p) => (filter === 'all' ? true : filter === 'in' ? p.status === 'CHECKED_IN' : p.status === 'VALID'))
      .filter((p) => !needle || p.holderName.toLowerCase().includes(needle) || p.reference.toLowerCase().includes(needle) || (p.username ?? '').includes(needle));
  }, [attendees.data, filter, q]);

  const checkIn = async (passId: string, name: string) => {
    tap();
    setBusy(passId);
    setMessage(null);
    try {
      const outcome = await api.scanner.checkIn(passId);
      setMessage({ ok: outcome.result === 'VALID', text: tr(`acct.manage.scan.${outcome.result}`, { name, defaultValue: outcome.result }) });
      await attendees.refetch();
    } catch (error) {
      setMessage({ ok: false, text: errorMessage(error) });
    } finally {
      setBusy(null);
    }
  };

  const denied = attendees.isError && attendees.error instanceof ApiError && (attendees.error.status === 403 || attendees.error.status === 404);
  const title = event?.title ?? attendees.data?.items[0]?.title ?? tr('acct.manage.eventTitle');

  if (!event && !attendees.data) {
    return (
      <AccountPage title={tr('acct.manage.eventTitle')} testID="manage-event" refresh={refresh}>
        {overview.data && denied ? <Empty icon="lock-closed-outline" text={tr('acct.manage.notYours')} action={tr('acct.hosting.title')} onAction={() => router.replace('/account/hosting' as never)} /> : <Loading query={overview.data ? attendees : overview} />}
      </AccountPage>
    );
  }

  const counts = attendees.data?.counts;
  return (
    <AccountPage
      title={title}
      subtitle={tr('acct.manage.eventTitle')}
      testID="manage-event"
      refresh={refresh}
      top={counts ? <ChipTabs testID="event-filter" value={filter} onChange={setFilter} items={[{ key: 'all', label: tr('acct.manage.filter.all'), count: counts.total }, { key: 'in', label: tr('acct.manage.filter.in'), count: counts.checkedIn }, { key: 'waiting', label: tr('acct.manage.filter.waiting'), count: Math.max(0, counts.total - counts.checkedIn - counts.cancelled) }]} /> : undefined}
    >
      {event ? <Hero image={event.poster} title={event.title} status={event.status} line={`${when(event.startsAt)} · ${tr('acct.hosting.registered', { count: event.registrations })}`} icon="calendar-outline" /> : null}
      {message ? <Banner tone={message.ok ? 'info' : 'danger'} message={message.text} /> : null}
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 10 }}>
        <ActionTile icon="qr-code-outline" label={tr('acct.manage.tile.checkIn')} onPress={() => router.push('/account/scanner')} testID="event-scanner" />
        <ActionTile icon="chatbubbles-outline" label={tr('acct.manage.tile.chat')} onPress={() => void openChat('EVENT', id, title)} testID="event-chat" />
        {event ? <ActionTile icon="open-outline" label={tr('acct.manage.tile.page')} onPress={() => router.push(`/events/${event.slug}` as never)} testID="event-page" /> : null}
      </View>
      <Text variant="caption" tone="muted">{tr('acct.manage.eventNote')}</Text>

      <SectionTitle count={counts?.total}>{tr('acct.manage.attendees')}</SectionTitle>
      {attendees.data ? (
        <>
          <Input value={q} onChangeText={setQ} placeholder={tr('acct.manage.search')} autoCapitalize="none" accessibilityLabel={tr('acct.manage.search')} testID="event-search" />
          {rows.length === 0 ? <Empty icon="ticket-outline" text={tr('acct.manage.noAttendees')} /> : null}
          {rows.map((p) => (
            <RowCard
              key={p.id}
              icon="ticket-outline"
              title={p.holderName}
              lines={[[p.username ? `@${p.username}` : null, p.reference].filter(Boolean).join(' · '), p.checkedInAt ? tr('acct.manage.checkedInAt', { when: when(p.checkedInAt) }) : null]}
              right={p.status === 'VALID' ? <Button label={tr('acct.manage.checkIn')} variant="secondary" full={false} loading={busy === p.id} disabled={!!busy} onPress={() => void checkIn(p.id, p.holderName)} /> : <StatusPill label={tr(`acct.status.${p.status}`, { defaultValue: plainStatus(p.status) })} tone={statusTone(p.status)} />}
              testID={`attendee-${p.id}`}
            />
          ))}
        </>
      ) : attendees.isError ? (
        <Empty icon="ticket-outline" text={denied ? tr('acct.manage.noList') : errorMessage(attendees.error)} />
      ) : (
        <Loading query={attendees} />
      )}
    </AccountPage>
  );
}
