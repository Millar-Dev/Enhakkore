import type { SportsFixture, SportsLeague, SportsStandingRow, SportsUnavailable } from '@enhakkore/api-client';
import { useQueryClient } from '@tanstack/react-query';
import { Image } from 'expo-image';
import { useMemo, useState, type ReactElement, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { ActivityIndicator, RefreshControl, ScrollView, View } from 'react-native';
import { errorMessage } from '@/core/errors';
import { Button, Card, Text, useTheme } from '@/ui';
import { usePullRefresh } from '@/ui/usePullRefresh';
import { Chips, Segmented } from '../explore/Chips';
import { CLUBS_TABS, byLeague, goalDiff, matchState, useFixtures, useLeagues, useLive, useStandings, weekDays, type ClubsTab } from './clubs';

/**
 * Teams & Clubs inside Predictions: Live scores, Fixtures & Results by day,
 * and League tables. Real data from the sports service only.
 */
export function ClubsView({ header }: { header: ReactNode }) {
  const t = useTheme();
  const { t: tr } = useTranslation();
  const [tab, setTab] = useState<ClubsTab>('live');
  const leagues = useLeagues();
  const leagueList = leagues.data?.items ?? [];

  const client = useQueryClient();
  // Pull to refresh reloads whatever the open tab shows.
  const pull = usePullRefresh(() => client.refetchQueries({ queryKey: ['sports'], type: 'active' }));

  return (
    <ScrollView
      contentContainerStyle={{ padding: t.space[4], gap: t.space[3] }}
      refreshControl={<RefreshControl {...pull} tintColor={t.colors.primary} />}
      testID="clubs-view"
    >
      {header}
      <Segmented items={CLUBS_TABS.map((k) => [k, tr(`clubs.tab.${k}`)] as [ClubsTab, string])} selected={tab} onSelect={setTab} label={tr('clubs.title')} />
      {tab === 'live' ? <LiveTab /> : null}
      {tab === 'fixtures' ? <FixturesTab leagues={leagueList} /> : null}
      {tab === 'tables' ? <TablesTab leagues={leagueList} loadingLeagues={leagues.isPending} /> : null}
    </ScrollView>
  );
}

function LiveTab() {
  const { t: tr } = useTranslation();
  const q = useLive();
  return (
    <Answer q={q}>
      {(d) => (
        <View style={{ gap: 8 }}>
          <Text variant="caption" tone="muted">{tr('clubs.updatesEveryMinute')}</Text>
          <MatchList items={d.items} empty={tr('clubs.noLive')} />
        </View>
      )}
    </Answer>
  );
}

function FixturesTab({ leagues }: { leagues: SportsLeague[] }) {
  const t = useTheme();
  const { t: tr, i18n } = useTranslation();
  const locale = i18n.language === 'sw' ? 'sw-TZ' : 'en-GB';
  const days = useMemo(() => weekDays(), []);
  const [date, setDate] = useState(days[3]!.value);
  const [league, setLeague] = useState('');
  const isToday = date === days[3]!.value;
  const q = useFixtures(date, league, isToday);
  const dayLabel = (offset: number, d: Date) =>
    offset === 0 ? tr('clubs.today') : offset === -1 ? tr('clubs.yesterday') : offset === 1 ? tr('clubs.tomorrow') : d.toLocaleDateString(locale, { weekday: 'short', day: 'numeric' });
  return (
    <View style={{ gap: t.space[3] }}>
      <Chips items={days.map((d) => ({ key: d.value, label: dayLabel(d.offset, d.date) }))} selected={date} onSelect={setDate} label={tr('clubs.day')} />
      {leagues.length ? (
        <Chips items={[{ key: '', label: tr('clubs.allCompetitions') }, ...leagues.map((l) => ({ key: l.slug, label: l.shortName ?? l.name }))]} selected={league} onSelect={setLeague} label={tr('clubs.competition')} />
      ) : null}
      <Answer q={q}>{(d) => <MatchList items={d.items} empty={league ? tr('clubs.noMatchesLeague') : tr('clubs.noMatches')} />}</Answer>
    </View>
  );
}

function TablesTab({ leagues, loadingLeagues }: { leagues: SportsLeague[]; loadingLeagues: boolean }) {
  const t = useTheme();
  const { t: tr } = useTranslation();
  const [picked, setPicked] = useState('');
  const slug = picked || leagues[0]?.slug || '';
  const q = useStandings(slug);
  if (!leagues.length) return loadingLeagues ? <Spinner /> : <Card><Text tone="muted">{tr('clubs.noLeagues')}</Text></Card>;
  return (
    <View style={{ gap: t.space[3] }}>
      <Chips items={leagues.map((l) => ({ key: l.slug, label: l.shortName ?? l.name }))} selected={slug} onSelect={setPicked} label={tr('clubs.league')} />
      <Answer q={q}>
        {(d) =>
          d.groups.length ? (
            <View style={{ gap: t.space[4] }}>
              {d.groups.map((g) => (
                <View key={g.name} style={{ gap: 6 }}>
                  {d.groups.length > 1 ? <Text weight="bold">{g.name}</Text> : null}
                  <StandingsTable rows={g.rows} />
                </View>
              ))}
            </View>
          ) : (
            <Card><Text tone="muted">{tr('clubs.noTable')}</Text></Card>
          )
        }
      </Answer>
    </View>
  );
}

interface AnswerQuery<T> {
  data: ({ available: true } & T) | SportsUnavailable | undefined;
  isPending: boolean;
  isError: boolean;
  error: unknown;
  refetch: () => Promise<unknown>;
}

/** Loading, error with retry, "not connected", or the content. Saved data shows while a refresh runs. */
function Answer<T>({ q, children }: { q: AnswerQuery<T>; children: (d: T) => ReactElement }) {
  const { t: tr } = useTranslation();
  if (q.data) {
    if (q.data.available) return children(q.data as T);
    return <NotConnected reason={q.data.reason} />;
  }
  if (q.isError)
    return (
      <Card>
        <Text>{errorMessage(q.error)}</Text>
        <Button label={tr('common.retry')} variant="secondary" onPress={() => void q.refetch()} />
      </Card>
    );
  return <Spinner />;
}

function Spinner() {
  const t = useTheme();
  const { t: tr } = useTranslation();
  return <ActivityIndicator style={{ marginTop: t.space[6] }} color={t.colors.primary} accessibilityLabel={tr('common.loading')} />;
}

export function NotConnected({ reason }: { reason?: string }) {
  const { t: tr } = useTranslation();
  return (
    <Card>
      <Text weight="semibold">{tr('clubs.unavailableTitle')}</Text>
      <Text tone="muted">{reason ?? tr('clubs.unavailableReason')}</Text>
      <Text variant="caption" tone="muted">{tr('clubs.unavailableBody')}</Text>
    </Card>
  );
}

function Crest({ uri, size = 20 }: { uri: string | null | undefined; size?: number }) {
  const t = useTheme();
  return uri ? (
    <Image source={{ uri }} style={{ width: size, height: size }} contentFit="contain" />
  ) : (
    <View style={{ width: size, height: size, borderRadius: size / 2, backgroundColor: t.colors.surfaceRaised }} />
  );
}

function MatchList({ items, empty }: { items: SportsFixture[]; empty: string }) {
  const t = useTheme();
  const groups = useMemo(() => byLeague(items), [items]);
  if (!items.length) return <Card><Text tone="muted">{empty}</Text></Card>;
  return (
    <View style={{ gap: t.space[3] }}>
      {groups.map((g) => (
        <View key={String(g.league.id)} style={{ borderRadius: 16, borderWidth: 1, borderColor: t.colors.border, backgroundColor: t.colors.surface, overflow: 'hidden' }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: t.space[3], paddingVertical: t.space[2], backgroundColor: t.colors.surfaceRaised }}>
            <Crest uri={g.league.logo} size={18} />
            <Text weight="bold" numberOfLines={1} style={{ flex: 1 }}>{g.league.name}</Text>
          </View>
          {g.rows.map((f, i) => <MatchRow key={String(f.id)} f={f} first={i === 0} />)}
        </View>
      ))}
    </View>
  );
}

function MatchRow({ f, first }: { f: SportsFixture; first: boolean }) {
  const t = useTheme();
  const { i18n } = useTranslation();
  const state = matchState(f, i18n.language === 'sw' ? 'sw-TZ' : 'en-GB');
  const live = '#dc2626';
  const h = Number(f.score.home ?? 0);
  const a = Number(f.score.away ?? 0);
  const side = (team: SportsFixture['home'], score: SportsFixture['score']['home'], won: boolean) => (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
      <Crest uri={team.logo} />
      <Text weight={won ? 'bold' : 'regular'} numberOfLines={1} style={{ flex: 1 }}>{team.name}</Text>
      <Text weight="bold" style={{ minWidth: 20, textAlign: 'right', color: f.live ? live : t.colors.text }}>{score == null ? '' : String(score)}</Text>
    </View>
  );
  return (
    <View
      accessible
      accessibilityLabel={`${f.home.name} ${f.score.home ?? ''} – ${f.score.away ?? ''} ${f.away.name}, ${state.text}`}
      testID="clubs-match"
      style={{ flexDirection: 'row', alignItems: 'center', gap: t.space[3], paddingHorizontal: t.space[3], paddingVertical: 10, borderTopWidth: first ? 0 : 1, borderTopColor: t.colors.border }}
    >
      <Text variant="caption" weight={state.kind === 'live' ? 'bold' : 'regular'} style={{ width: 44, textAlign: 'center', color: state.kind === 'live' ? live : state.kind === 'done' ? t.colors.textFaint : t.colors.text }}>
        {state.text}
      </Text>
      <View style={{ flex: 1, gap: 6 }}>
        {side(f.home, f.score.home, f.finished && h > a)}
        {side(f.away, f.score.away, f.finished && a > h)}
      </View>
    </View>
  );
}

function StandingsTable({ rows }: { rows: SportsStandingRow[] }) {
  const t = useTheme();
  const { t: tr } = useTranslation();
  const num = { width: 26, textAlign: 'center' as const };
  const head = (label: string, wide = false) => <Text variant="caption" tone="muted" style={{ ...num, width: wide ? 32 : 26 }}>{label}</Text>;
  return (
    <View style={{ borderRadius: 16, borderWidth: 1, borderColor: t.colors.border, backgroundColor: t.colors.surface, overflow: 'hidden' }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', paddingHorizontal: t.space[2], paddingVertical: 8, backgroundColor: t.colors.surfaceRaised }}>
        {head('#')}
        <Text variant="caption" tone="muted" style={{ flex: 1 }}>{tr('clubs.team')}</Text>
        {head(tr('clubs.col.played'))}
        {head(tr('clubs.col.won'))}
        {head(tr('clubs.col.drawn'))}
        {head(tr('clubs.col.lost'))}
        {head(tr('clubs.col.gd'), true)}
        {head(tr('clubs.col.points'), true)}
      </View>
      {rows.map((r) => (
        <View key={String(r.team.id)} testID="clubs-table-row" style={{ flexDirection: 'row', alignItems: 'center', paddingHorizontal: t.space[2], paddingVertical: 8, borderTopWidth: 1, borderTopColor: t.colors.border }}>
          <Text variant="caption" tone="muted" style={num}>{r.rank}</Text>
          <View style={{ flex: 1, flexDirection: 'row', alignItems: 'center', gap: 6 }}>
            <Crest uri={r.team.logo} size={18} />
            <Text variant="caption" weight="semibold" numberOfLines={1} style={{ flex: 1 }}>{r.team.name}</Text>
          </View>
          <Text variant="caption" style={num}>{r.played}</Text>
          <Text variant="caption" style={num}>{r.won}</Text>
          <Text variant="caption" style={num}>{r.drawn}</Text>
          <Text variant="caption" style={num}>{r.lost}</Text>
          <Text variant="caption" style={{ ...num, width: 32 }}>{goalDiff(r.goalDifference)}</Text>
          <Text variant="caption" weight="bold" style={{ ...num, width: 32 }}>{r.points}</Text>
        </View>
      ))}
    </View>
  );
}
