import { useQueryClient } from '@tanstack/react-query';
import { router } from 'expo-router';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Alert, View } from 'react-native';
import { client } from '@/core/api';
import { errorMessage } from '@/core/errors';
import { Button, Text, useTheme } from '@/ui';
import { Avatar } from '../chats/Avatar';
import { decisionsFor, hostingKeys, hostingTabs, manageRoute, pendingRequests, statusTone, useHostOverview, useHostedRequests, type Decision, type HostingTab } from './hosting';
import { appPathFor, plainStatus } from './records';
import { AccountPage, ActionTile, ChipTabs, Empty, Loading, RowCard, StatTile, StatusPill } from './ui';

/**
 * Host & organise dashboard: totals, requests waiting for an answer, and
 * everything the member hosts (activities, events, trips, gaming and groups).
 * Activities and events open their manage screen in the app.
 */
export function HostingScreen() {
  const t = useTheme();
  const { t: tr, i18n } = useTranslation();
  const qc = useQueryClient();
  const overview = useHostOverview();
  const requests = useHostedRequests();
  const pending = pendingRequests(requests.data);
  const [tab, setTab] = useState<HostingTab>('activities');
  const [deciding, setDeciding] = useState<string | null>(null);
  const data = overview.data;
  const day = (iso: string | null) => (iso ? new Date(iso).toLocaleString(i18n.language, { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : tr('acct.hosting.noDate'));
  const status = (s: string) => tr(`acct.status.${s}`, { defaultValue: plainStatus(s) });
  const refresh = () => Promise.all([overview.refetch(), requests.refetch()]);

  const decide = async (participantId: string, decision: Decision) => {
    setDeciding(participantId);
    try {
      await client.post(`/community/hosting/participants/${encodeURIComponent(participantId)}`, { status: decision });
      await Promise.all([requests.refetch(), qc.invalidateQueries({ queryKey: hostingKeys.overview })]);
    } catch (error) {
      Alert.alert(tr('acct.hosting.title'), errorMessage(error));
    } finally {
      setDeciding(null);
    }
  };

  return (
    <AccountPage
      title={tr('acct.hosting.title')}
      testID="hosting-screen"
      refresh={refresh}
      top={<ChipTabs testID="hosting-tab" value={tab} onChange={setTab} items={hostingTabs(data, pending.length).map((x) => ({ key: x.key, label: tr(`acct.hosting.tab.${x.key}`), count: x.count }))} />}
    >
      <View style={{ borderRadius: 24, padding: t.space[4], gap: t.space[3], backgroundColor: t.colors.surfaceInverse }}>
        <Text variant="heading" style={{ color: t.colors.textInverse }}>{tr('acct.hosting.hero')}</Text>
        <Text variant="caption" style={{ color: t.colors.textInverse, opacity: 0.8 }}>{tr('acct.hosting.heroBody')}</Text>
        <Button label={tr('acct.hosting.create')} onPress={() => router.push('/host')} />
      </View>

      {data ? (
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 10 }}>
          <StatTile value={data.totals.live} label={tr('acct.hosting.live')} />
          <StatTile value={data.totals.waiting} label={tr('acct.hosting.waiting')} accent={data.totals.waiting > 0} />
          <StatTile value={data.totals.participants} label={tr('acct.hosting.participants')} />
          <StatTile value={data.totals.checkedIn} label={tr('acct.hosting.checkedIn')} />
        </View>
      ) : null}

      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 10 }}>
        <ActionTile icon="qr-code-outline" label={tr('acct.hosting.scanner')} onPress={() => router.push('/account/scanner')} testID="hosting-scanner" />
        <ActionTile icon="mail-unread-outline" label={tr('acct.hosting.requestsTile')} badge={pending.length} onPress={() => setTab('requests')} testID="hosting-requests" />
        <ActionTile icon="add-circle-outline" label={tr('acct.hosting.new')} onPress={() => router.push('/host')} testID="hosting-new" />
      </View>
      {data?.organiser.application ? (
        <Text variant="caption" tone="muted">{tr('acct.hosting.verification', { status: tr(`acct.status.${data.organiser.application}`, { defaultValue: plainStatus(data.organiser.application) }) })}</Text>
      ) : null}

      {tab === 'requests' ? (
        !requests.data ? (
          <Loading query={requests} />
        ) : pending.length === 0 ? (
          <Empty icon="checkmark-done-outline" text={tr('acct.hosting.noRequests')} />
        ) : (
          pending.map((p) => (
            <View key={p.id} style={{ borderRadius: t.radius.card, borderWidth: 1, borderColor: t.colors.border, backgroundColor: t.colors.surface, padding: t.space[3], gap: t.space[2] }} testID={`request-${p.id}`}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: t.space[3] }}>
                <Avatar name={p.user.name} uri={p.user.avatarUrl} size={44} />
                <View style={{ flex: 1 }}>
                  <Text weight="semibold">{p.user.name}</Text>
                  <Text variant="caption" tone="muted" numberOfLines={1}>{[p.activity.title, p.user.city].filter(Boolean).join(' · ')}</Text>
                </View>
                <StatusPill label={status(p.status)} tone={statusTone(p.status)} />
              </View>
              {p.message ? <Text variant="caption" tone="muted">“{p.message}”</Text> : null}
              <View style={{ flexDirection: 'row', gap: 8 }}>
                {decisionsFor(p.status).map((d) => (
                  <View key={d} style={{ flex: 1 }}>
                    <Button label={tr(`acct.manage.decision.${d}`)} variant={d === 'APPROVED' ? 'primary' : d === 'DECLINED' ? 'danger' : 'secondary'} onPress={() => void decide(p.id, d)} loading={deciding === p.id && d === 'APPROVED'} disabled={deciding === p.id} />
                  </View>
                ))}
              </View>
              <Button label={tr('acct.hosting.manage')} variant="ghost" onPress={() => router.push(manageRoute('activity', p.activity.id) as never)} />
            </View>
          ))
        )
      ) : !data ? (
        <Loading query={overview} />
      ) : tab === 'activities' ? (
        data.activities.length === 0 ? (
          <Empty icon="walk-outline" text={tr('acct.hosting.noActivities')} action={tr('acct.hosting.create')} onAction={() => router.push('/host')} />
        ) : (
          data.activities.map((a) => (
            <RowCard
              key={a.id}
              image={a.coverImage}
              icon="walk-outline"
              title={a.title}
              testID={`hosted-activity-${a.id}`}
              onPress={() => router.push(manageRoute('activity', a.id) as never)}
              lines={[
                `${a.scheduleType === 'RECURRING' ? tr('acct.hosting.next') : ''}${day(a.startsAt)}`,
                tr('acct.hosting.going', { count: a.approved, capacity: a.capacity ? ` / ${a.capacity}` : '' }) + (a.waiting ? ` · ${tr('acct.hosting.waitingCount', { count: a.waiting })}` : ''),
                a.reviewNotes,
              ]}
              right={<StatusPill label={status(a.status)} tone={statusTone(a.status)} />}
            />
          ))
        )
      ) : tab === 'events' ? (
        data.events.map((e) => (
          <RowCard key={e.id} image={e.poster} icon="calendar-outline" title={e.title} testID={`hosted-event-${e.id}`} onPress={() => router.push(manageRoute('event', e.id) as never)} lines={[day(e.startsAt), tr('acct.hosting.registered', { count: e.registrations })]} right={<StatusPill label={status(e.status)} tone={statusTone(e.status)} />} />
        ))
      ) : tab === 'trips' ? (
        data.trips.map((trip) => (
          <RowCard key={trip.id} image={trip.image} icon="airplane-outline" title={trip.title} onPress={() => router.push(`/travel/${trip.slug}` as never)} lines={[tr('acct.hosting.bookings', { count: trip.bookings })]} right={<StatusPill label={status(trip.status)} tone={statusTone(trip.status)} />} />
        ))
      ) : tab === 'gaming' ? (
        data.gaming.map((g) => {
          const route = appPathFor(g.href);
          return (
            <RowCard key={g.id} icon="game-controller-outline" title={g.title} onPress={route ? () => router.push(route as never) : undefined} lines={[`${tr(`acct.hosting.gamingKind.${g.kind === 'Tournament' ? 'tournament' : 'session'}`)} · ${day(g.startsAt)}`, tr(g.kind === 'Tournament' ? 'acct.hosting.entries' : 'acct.hosting.players', { count: g.count })]} right={<StatusPill label={status(g.status)} tone={statusTone(g.status)} />} />
          );
        })
      ) : (
        data.groups.map((g) => (
          <RowCard key={g.id} image={g.coverImage} icon="people-outline" title={g.name} onPress={() => router.push(`/communities/${g.slug}/manage` as never)} lines={[`${tr(`acct.hosting.groupKind.${g.kind === 'STUDY_GROUP' ? 'study' : g.kind === 'GROUP' ? 'group' : 'community'}`)} · ${tr(`acct.hosting.role.${g.role}`, { defaultValue: plainStatus(g.role) })}`, tr('acct.hosting.members', { count: g.members })]} />
        ))
      )}
    </AccountPage>
  );
}
