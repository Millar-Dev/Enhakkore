import type { SportsLeague } from '@enhakkore/api-client';
import Ionicons from '@expo/vector-icons/Ionicons';
import { useQueryClient } from '@tanstack/react-query';
import { useMemo, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Pressable, RefreshControl, ScrollView, TextInput, View } from 'react-native';
import { Text, useTheme } from '@/ui';
import { usePullRefresh } from '@/ui/usePullRefresh';
import { Chips } from '../explore/Chips';
import { CLUBS_TABS, leagueLine, matchLeagues, useFixtures, useLeague, useLeagues, useLive, useStandings, useTeamSearch, weekDays, type ClubsTab } from './clubs';
import { Answer, Empty, LinkRow, MatchList, Panel, Spinner, Tables, openLeague, openTeam, useLocale } from './clubsParts';

/**
 * Teams & Clubs inside Predictions: a search box (teams and leagues), then
 * Live, Fixtures & Results, Tables, Teams and Leagues. Matches open the full
 * match page, teams their team page, leagues their league page. Real data
 * from the sports service only.
 */
export function ClubsView({ header }: { header: ReactNode }) {
  const t = useTheme();
  const { t: tr } = useTranslation();
  const [tab, setTab] = useState<ClubsTab>('live');
  const [q, setQ] = useState('');
  const leagues = useLeagues();
  const leagueList = leagues.data?.items ?? [];
  const followed = useMemo(() => new Set(leagueList.map((l) => l.slug)), [leagueList]);
  const searching = q.trim().length >= 2;

  const client = useQueryClient();
  // Pull to refresh reloads whatever the open tab shows.
  const pull = usePullRefresh(() => client.refetchQueries({ queryKey: ['sports'], type: 'active' }));

  return (
    <ScrollView
      contentContainerStyle={{ padding: t.space[4], gap: t.space[3] }}
      refreshControl={<RefreshControl {...pull} tintColor={t.colors.primary} />}
      keyboardShouldPersistTaps="handled"
      testID="clubs-view"
    >
      {header}
      <SearchBox value={q} onChange={setQ} />
      {searching ? (
        <SearchResults q={q} leagues={leagueList} />
      ) : (
        <>
          <Chips items={CLUBS_TABS.map((k) => ({ key: k, label: tr(`clubs.tab.${k}`) }))} selected={tab} onSelect={(k) => setTab(k as ClubsTab)} label={tr('clubs.title')} />
          {tab === 'live' ? <LiveTab followed={followed} /> : null}
          {tab === 'fixtures' ? <FixturesTab leagues={leagueList} followed={followed} /> : null}
          {tab === 'tables' ? <TablesTab leagues={leagueList} loadingLeagues={leagues.isPending} /> : null}
          {tab === 'teams' ? <TeamsTab leagues={leagueList} loadingLeagues={leagues.isPending} /> : null}
          {tab === 'leagues' ? <LeaguesTab leagues={leagueList} loadingLeagues={leagues.isPending} /> : null}
        </>
      )}
    </ScrollView>
  );
}

function SearchBox({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  const t = useTheme();
  const { t: tr } = useTranslation();
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: 44, paddingHorizontal: t.space[3], borderRadius: t.radius.pill, borderWidth: 1, borderColor: t.colors.border, backgroundColor: t.colors.surface }}>
      <Ionicons name="search" size={18} color={t.colors.textFaint} />
      <TextInput
        value={value}
        onChangeText={onChange}
        placeholder={tr('clubs.searchPlaceholder')}
        placeholderTextColor={t.colors.textFaint}
        accessibilityLabel={tr('clubs.search')}
        autoCorrect={false}
        returnKeyType="search"
        style={{ flex: 1, color: t.colors.text, paddingVertical: 10, fontSize: 15 }}
        testID="clubs-search"
      />
      {value ? (
        <Pressable onPress={() => onChange('')} accessibilityRole="button" accessibilityLabel={tr('clubs.clearSearch')} hitSlop={10}>
          <Ionicons name="close-circle" size={18} color={t.colors.textFaint} />
        </Pressable>
      ) : null}
    </View>
  );
}

function SearchResults({ q, leagues }: { q: string; leagues: SportsLeague[] }) {
  const t = useTheme();
  const { tr } = useLocale();
  const found = matchLeagues(leagues, q);
  const teams = useTeamSearch(q);
  const long = q.trim().length >= 3;
  return (
    <View style={{ gap: t.space[3] }}>
      {found.length ? (
        <Panel title={tr('clubs.tab.leagues')}>
          {found.map((l, i) => <LinkRow key={l.slug} first={i === 0} logo={l.logo} title={l.name} subtitle={leagueSubtitle(l, tr)} onPress={() => openLeague(l.slug)} testID="clubs-league" />)}
        </Panel>
      ) : null}
      {!long ? (
        found.length ? null : <Empty text={tr('clubs.searchMore')} />
      ) : (
        <Answer q={teams}>
          {(d) =>
            d.teams.length ? (
              <Panel title={tr('clubs.tab.teams')}>
                {d.teams.map((x, i) => <LinkRow key={String(x.id)} first={i === 0} logo={x.logo} title={x.name} subtitle={x.country} onPress={() => openTeam(x.id)} testID="clubs-team" />)}
              </Panel>
            ) : found.length ? <View /> : <Empty text={tr('clubs.noResults')} />
          }
        </Answer>
      )}
    </View>
  );
}

function LiveTab({ followed }: { followed: Set<string> }) {
  const { t: tr } = useTranslation();
  const q = useLive();
  return (
    <Answer q={q}>
      {(d) => (
        <View style={{ gap: 8 }}>
          <Text variant="caption" tone="muted">{tr('clubs.updatesEveryMinute')}</Text>
          <MatchList items={d.items} empty={tr('clubs.noLive')} followed={followed} />
        </View>
      )}
    </Answer>
  );
}

function FixturesTab({ leagues, followed }: { leagues: SportsLeague[]; followed: Set<string> }) {
  const t = useTheme();
  const { tr, locale } = useLocale();
  const days = useMemo(() => weekDays(), []);
  const [date, setDate] = useState(days[3]!.value);
  const [league, setLeague] = useState('');
  const isToday = date === days[3]!.value;
  const q = useFixtures(date, league, isToday);
  const dayLabel = (offset: number, d: Date) =>
    offset === 0 ? tr('clubs.today') : offset === -1 ? tr('clubs.yesterday') : offset === 1 ? tr('clubs.tomorrow') : d.toLocaleDateString(locale, { weekday: 'short', day: 'numeric', timeZone: 'UTC' });
  return (
    <View style={{ gap: t.space[3] }}>
      <Chips items={days.map((d) => ({ key: d.value, label: dayLabel(d.offset, d.date) }))} selected={date} onSelect={setDate} label={tr('clubs.day')} />
      {leagues.length ? (
        <Chips items={[{ key: '', label: tr('clubs.allCompetitions') }, ...leagues.map((l) => ({ key: l.slug, label: l.shortName ?? l.name }))]} selected={league} onSelect={setLeague} label={tr('clubs.competition')} />
      ) : null}
      <Answer q={q}>{(d) => <MatchList items={d.items} empty={league ? tr('clubs.noMatchesLeague') : tr('clubs.noMatches')} followed={followed} />}</Answer>
    </View>
  );
}

/** League chips, the first followed league picked to start with. */
function useLeaguePick(leagues: SportsLeague[]) {
  const [picked, setPicked] = useState('');
  return [picked || leagues[0]?.slug || '', setPicked] as const;
}

function LeagueChips({ leagues, slug, onSelect }: { leagues: SportsLeague[]; slug: string; onSelect: (s: string) => void }) {
  const { t: tr } = useTranslation();
  return <Chips items={leagues.map((l) => ({ key: l.slug, label: l.shortName ?? l.name }))} selected={slug} onSelect={onSelect} label={tr('clubs.league')} />;
}

function NoLeagues({ loading }: { loading: boolean }) {
  const { t: tr } = useTranslation();
  return loading ? <Spinner /> : <Empty text={tr('clubs.noLeagues')} />;
}

function TablesTab({ leagues, loadingLeagues }: { leagues: SportsLeague[]; loadingLeagues: boolean }) {
  const t = useTheme();
  const { t: tr } = useTranslation();
  const [slug, setSlug] = useLeaguePick(leagues);
  const q = useStandings(slug);
  if (!leagues.length) return <NoLeagues loading={loadingLeagues} />;
  return (
    <View style={{ gap: t.space[3] }}>
      <LeagueChips leagues={leagues} slug={slug} onSelect={setSlug} />
      <Answer q={q}>{(d) => <Tables groups={d.groups} empty={tr('clubs.noTable')} />}</Answer>
    </View>
  );
}

function TeamsTab({ leagues, loadingLeagues }: { leagues: SportsLeague[]; loadingLeagues: boolean }) {
  const t = useTheme();
  const { t: tr } = useTranslation();
  const [slug, setSlug] = useLeaguePick(leagues);
  const q = useLeague(slug);
  if (!leagues.length) return <NoLeagues loading={loadingLeagues} />;
  return (
    <View style={{ gap: t.space[3] }}>
      <LeagueChips leagues={leagues} slug={slug} onSelect={setSlug} />
      <Answer q={q}>
        {(d) =>
          d.teams.length ? (
            <Panel>
              {d.teams.map((x, i) => <LinkRow key={String(x.id)} first={i === 0} logo={x.logo} title={x.name} onPress={() => openTeam(x.id)} testID="clubs-team" />)}
            </Panel>
          ) : (
            <Empty text={tr('clubs.noTeams')} />
          )
        }
      </Answer>
    </View>
  );
}

function LeaguesTab({ leagues, loadingLeagues }: { leagues: SportsLeague[]; loadingLeagues: boolean }) {
  const { tr } = useLocale();
  if (!leagues.length) return <NoLeagues loading={loadingLeagues} />;
  return (
    <Panel>
      {leagues.map((l, i) => <LinkRow key={l.slug} first={i === 0} logo={l.logo} title={l.name} subtitle={leagueSubtitle(l, tr)} onPress={() => openLeague(l.slug)} testID="clubs-league" />)}
    </Panel>
  );
}

/** Country (or continental/international) and season; "No data yet" only when the server's check found nothing. */
function leagueSubtitle(l: SportsLeague, tr: (k: string) => string) {
  const line = leagueLine(l, (level) => (level === 'CONTINENTAL' || level === 'INTERNATIONAL' ? tr(`clubs.level.${level}`) : null));
  return [line, l.coverage === 'none' ? tr('clubs.noData') : null].filter(Boolean).join(' · ') || null;
}
