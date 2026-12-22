import type { SportsFixture, SportsMatchPage, SportsLineupPlayer } from '@enhakkore/api-client';
import { useMemo, useState } from 'react';
import { Pressable, View } from 'react-native';
import { Button, Card, Text, useTheme } from '@/ui';
import { Chips } from '../explore/Chips';
import { eventIcon, failedParts, leagueEmptyKind, leagueTabs, matchState, useLeague, useLeagues, useMatchDetail, useTeam, type LeagueTab } from './clubs';
import { Answer, Crest, DetailFrame, Empty, LinkRow, MatchList, Panel, SectionTitle, Tables, openLeague, openTeam, useLocale } from './clubsParts';

/** The followed leagues' slugs, so a competition opens its page only when there is one. */
function useFollowed() {
  const leagues = useLeagues();
  return useMemo(() => new Set((leagues.data?.items ?? []).map((l) => l.slug)), [leagues.data]);
}

/* ------------------------------- League ------------------------------- */

export function LeagueScreen({ slug }: { slug: string }) {
  const t = useTheme();
  const { tr } = useLocale();
  const [season, setSeason] = useState<string | null>(null);
  const q = useLeague(slug, season);
  const [picked, setPicked] = useState<LeagueTab | null>(null);
  const name = q.data && q.data.available ? q.data.league.name : tr('clubs.league');
  return (
    <DetailFrame title={name} onRefresh={q.refetch} testID="clubs-league-screen">
      <Answer q={q}>
        {(d) => {
          const tabs = leagueTabs(d);
          const tab = picked && tabs.includes(picked) ? picked : tabs[0] ?? null;
          const shown = d.season ?? d.league.seasonLabel ?? (d.league.season ? String(d.league.season) : null);
          const seasons = (d.seasons ?? []).slice(0, 10);
          const emptyKind = leagueEmptyKind(d);
          const failed = failedParts(d);
          return (
            <View style={{ gap: t.space[3] }}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: t.space[3] }}>
                <Crest uri={d.league.logo} size={48} />
                <View style={{ flex: 1 }}>
                  <Text variant="heading" weight="bold">{d.league.name}</Text>
                  {shown ? <Text tone="muted" testID="clubs-league-season">{tr('clubs.season', { season: shown })}</Text> : null}
                </View>
              </View>
              {seasons.length > 1 ? (
                <Chips
                  items={seasons.map((x) => ({ key: x, label: x }))}
                  selected={shown ?? ''}
                  onSelect={(k) => { setSeason(k); setPicked(null); }}
                  label={tr('clubs.seasonLabel')}
                />
              ) : null}
              {d.showingPrevious && d.currentSeason && shown ? <Empty text={tr('clubs.showingPrevious', { current: d.currentSeason, season: shown })} /> : null}
              {emptyKind === 'unavailable' ? (
                <Card>
                  <Text>{tr('clubs.leagueUnavailable')}</Text>
                  <Button label={tr('common.retry')} variant="secondary" onPress={() => void q.refetch()} />
                </Card>
              ) : null}
              {emptyKind === 'notCovered' ? <Empty text={tr('clubs.notCovered')} /> : null}
              {emptyKind === 'nothing' ? <Empty text={[shown ? tr('clubs.nothingForSeason', { season: shown }) : tr('clubs.nothingNoSeason'), seasons.length > 1 ? tr('clubs.tryEarlierSeason') : ''].filter(Boolean).join(' ')} /> : null}
              {tab ? (
                <>
                  {tabs.length > 1 ? (
                    <Chips items={tabs.map((k) => ({ key: k, label: tr(`clubs.leagueTab.${k}`) }))} selected={tab} onSelect={(k) => setPicked(k as LeagueTab)} label={d.league.name} />
                  ) : (
                    <SectionTitle>{tr(`clubs.leagueTab.${tab}`)}</SectionTitle>
                  )}
                  {failed.length ? (
                    <Card>
                      <Text tone="muted">{tr('clubs.someUnavailable', { parts: failed.map((k) => tr(`clubs.leagueTab.${k}`)).join(', ') })}</Text>
                      <Button label={tr('common.retry')} variant="secondary" onPress={() => void q.refetch()} />
                    </Card>
                  ) : null}
                  {tab === 'table' ? <Tables groups={d.standings} empty={tr('clubs.noTable')} /> : null}
                  {tab === 'fixtures' ? <MatchList items={d.upcoming} empty={tr('clubs.noUpcoming')} grouped={false} showDate /> : null}
                  {tab === 'results' ? <MatchList items={d.results} empty={tr('clubs.noResultsYet')} grouped={false} showDate /> : null}
                  {tab === 'teams' ? (
                    <View style={{ gap: t.space[2] }}>
                      {d.teamsSource === 'table' || d.teamsSource === 'fixtures' ? (
                        <Text variant="caption" tone="muted">{tr(d.teamsSource === 'table' ? 'clubs.teamsFromTable' : 'clubs.teamsFromFixtures')}</Text>
                      ) : null}
                      <Panel>
                        {d.teams.map((x, i) => <LinkRow key={String(x.id)} first={i === 0} logo={x.logo} title={x.name} subtitle={x.country ?? null} onPress={() => openTeam(x.id)} testID="clubs-team" />)}
                      </Panel>
                    </View>
                  ) : null}
                </>
              ) : null}
            </View>
          );
        }}
      </Answer>
    </DetailFrame>
  );
}

/* -------------------------------- Team -------------------------------- */

type TeamTab = 'fixtures' | 'results' | 'squad';

export function TeamScreen({ id }: { id: string }) {
  const t = useTheme();
  const { tr } = useLocale();
  const q = useTeam(id);
  const followed = useFollowed();
  const [tab, setTab] = useState<TeamTab>('fixtures');
  const name = q.data && q.data.available ? q.data.team.name : tr('clubs.team');
  return (
    <DetailFrame title={name} onRefresh={q.refetch} testID="clubs-team-screen">
      <Answer q={q}>
        {(d) => (
          <View style={{ gap: t.space[3] }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: t.space[3] }}>
              <Crest uri={d.team.logo} size={56} />
              <View style={{ flex: 1, gap: 2 }}>
                <Text variant="heading" weight="bold">{d.team.name}</Text>
                {d.team.country ? <Text tone="muted">{d.team.country}</Text> : null}
                {d.team.founded ? <Text variant="caption" tone="muted">{tr('clubs.founded', { year: String(d.team.founded) })}</Text> : null}
                {d.team.venue ? <Text variant="caption" tone="muted" numberOfLines={2}>🏟️ {d.team.venue}</Text> : null}
              </View>
            </View>
            {d.competitions.length ? (
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
                {d.competitions.map((c) => {
                  const opens = !!c.slug && followed.has(c.slug);
                  return (
                    <Pressable
                      key={String(c.id)}
                      disabled={!opens}
                      onPress={() => c.slug && openLeague(c.slug)}
                      accessibilityRole={opens ? 'link' : undefined}
                      style={{ paddingHorizontal: t.space[3], paddingVertical: 6, borderRadius: t.radius.pill, borderWidth: 1, borderColor: t.colors.border, backgroundColor: t.colors.surface }}
                    >
                      <Text variant="caption" weight="semibold">{c.name}{opens ? ' ›' : ''}</Text>
                    </Pressable>
                  );
                })}
              </View>
            ) : null}
            <Chips items={(['fixtures', 'results', 'squad'] as TeamTab[]).map((k) => ({ key: k, label: tr(`clubs.teamTab.${k}`) }))} selected={tab} onSelect={(k) => setTab(k as TeamTab)} label={d.team.name} />
            {tab === 'fixtures' ? <MatchList items={d.upcoming} empty={tr('clubs.noUpcoming')} followed={followed} showDate /> : null}
            {tab === 'results' ? <MatchList items={d.results} empty={tr('clubs.noResultsYet')} followed={followed} showDate /> : null}
            {tab === 'squad' ? <Squad squad={d.squad} /> : null}
          </View>
        )}
      </Answer>
    </DetailFrame>
  );
}

function Squad({ squad }: { squad: { id: number | string; name: string; age: number | null; number: number | null; position: string; photo: string | null }[] }) {
  const t = useTheme();
  const { tr } = useLocale();
  const groups = useMemo(() => {
    const m = new Map<string, typeof squad>();
    for (const p of squad) m.set(p.position || tr('clubs.otherPlayers'), [...(m.get(p.position || tr('clubs.otherPlayers')) ?? []), p]);
    return [...m.entries()];
  }, [squad, tr]);
  if (!squad.length) return <Empty text={tr('clubs.noSquad')} />;
  return (
    <View style={{ gap: t.space[3] }}>
      {groups.map(([pos, players]) => (
        <Panel key={pos} title={pos}>
          {players.map((p, i) => (
            <View key={String(p.id)} style={{ flexDirection: 'row', alignItems: 'center', gap: t.space[3], paddingHorizontal: t.space[3], paddingVertical: 8, borderTopWidth: i === 0 ? 0 : 1, borderTopColor: t.colors.border }}>
              <Text variant="caption" tone="muted" style={{ width: 24, textAlign: 'center' }}>{p.number ?? ''}</Text>
              <Crest uri={p.photo} size={28} />
              <Text style={{ flex: 1 }} numberOfLines={1}>{p.name}</Text>
              {p.age ? <Text variant="caption" tone="muted">{tr('clubs.age', { age: String(p.age) })}</Text> : null}
            </View>
          ))}
        </Panel>
      ))}
    </View>
  );
}

/* -------------------------------- Match -------------------------------- */

type MatchTab = 'summary' | 'lineups' | 'stats' | 'h2h' | 'form' | 'table';

export function ClubMatchScreen({ id }: { id: string }) {
  const t = useTheme();
  const { tr } = useLocale();
  const q = useMatchDetail(id);
  const followed = useFollowed();
  const [tab, setTab] = useState<MatchTab>('summary');
  const d = q.data && q.data.available ? q.data : null;
  const title = d ? `${d.fixture.home.name} – ${d.fixture.away.name}` : tr('clubs.match');
  const tabs: MatchTab[] = d
    ? (['summary', 'lineups', 'stats', 'h2h', 'form', 'table'] as MatchTab[]).filter(
        (k) => k === 'summary' || (k === 'lineups' && d.lineups.length) || (k === 'stats' && d.statistics.length) || (k === 'h2h' && d.h2h.length) || (k === 'form' && (d.form.home.length || d.form.away.length)) || (k === 'table' && d.table.length),
      )
    : ['summary'];
  const shown = tabs.includes(tab) ? tab : 'summary';
  return (
    <DetailFrame title={title} onRefresh={q.refetch} testID="clubs-match-screen">
      <Answer q={q}>
        {(m) => (
          <View style={{ gap: t.space[3] }}>
            <Scoreboard m={m} followed={followed} />
            {tabs.length > 1 ? <Chips items={tabs.map((k) => ({ key: k, label: tr(`clubs.matchTab.${k}`) }))} selected={shown} onSelect={(k) => setTab(k as MatchTab)} label={title} /> : null}
            {shown === 'summary' ? <Summary m={m} /> : null}
            {shown === 'lineups' ? <Lineups m={m} /> : null}
            {shown === 'stats' ? <Stats m={m} /> : null}
            {shown === 'h2h' ? <MatchList items={m.h2h} empty={tr('clubs.noH2h')} grouped={false} showDate /> : null}
            {shown === 'form' ? (
              <View style={{ gap: t.space[3] }}>
                <SectionTitle>{m.fixture.home.name}</SectionTitle>
                <MatchList items={m.form.home} empty={tr('clubs.noResultsYet')} grouped={false} showDate />
                <SectionTitle>{m.fixture.away.name}</SectionTitle>
                <MatchList items={m.form.away} empty={tr('clubs.noResultsYet')} grouped={false} showDate />
              </View>
            ) : null}
            {shown === 'table' ? <Tables groups={m.table} empty={tr('clubs.noTable')} highlight={new Set([String(m.fixture.home.id), String(m.fixture.away.id)])} /> : null}
          </View>
        )}
      </Answer>
    </DetailFrame>
  );
}

function Scoreboard({ m, followed }: { m: SportsMatchPage; followed: Set<string> }) {
  const t = useTheme();
  const { tr, locale } = useLocale();
  const f = m.fixture;
  const state = matchState(f, locale);
  const scored = f.score.home != null && f.score.away != null;
  const when = new Date(f.date).toLocaleString(locale, { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', hour12: false });
  const slug = f.league.slug;
  const team = (x: SportsFixture['home']) => (
    <Pressable onPress={() => openTeam(x.id)} accessibilityRole="link" accessibilityLabel={x.name} style={{ flex: 1, alignItems: 'center', gap: 6 }}>
      <Crest uri={x.logo} size={52} />
      <Text weight="semibold" center numberOfLines={2}>{x.name}</Text>
    </Pressable>
  );
  return (
    <Panel title={f.league.name + (f.league.round ? ` · ${f.league.round}` : '')} logo={f.league.logo} onTitlePress={slug && followed.has(slug) ? () => openLeague(slug) : undefined}>
      <View style={{ flexDirection: 'row', alignItems: 'center', padding: t.space[4], gap: t.space[2] }} accessible accessibilityLabel={`${f.home.name} ${f.score.home ?? ''} – ${f.score.away ?? ''} ${f.away.name}, ${state.text}`}>
        {team(f.home)}
        <View style={{ alignItems: 'center', minWidth: 90, gap: 4 }}>
          <Text variant="title" weight="bold" style={{ color: f.live ? t.colors.danger : t.colors.text }}>{scored ? `${f.score.home} – ${f.score.away}` : 'vs'}</Text>
          <Text variant="caption" weight="bold" style={{ color: f.live ? t.colors.danger : t.colors.textFaint }}>{state.kind === 'time' ? when : state.text}</Text>
          {f.live ? <Text variant="caption" tone="muted">{tr('clubs.updatesLive')}</Text> : null}
        </View>
        {team(f.away)}
      </View>
    </Panel>
  );
}

function Summary({ m }: { m: SportsMatchPage }) {
  const t = useTheme();
  const { tr } = useLocale();
  const home = String(m.fixture.home.id);
  const events = [...m.events].sort((a, b) => (a.minute ?? 0) - (b.minute ?? 0));
  const info = [
    m.fixture.venue ? `🏟️ ${m.fixture.venue}` : null,
    m.info.city ? `📍 ${m.info.city}` : null,
    m.info.referee ? `${tr('clubs.referee')}: ${m.info.referee}` : null,
    m.info.spectators ? `${tr('clubs.spectators')}: ${m.info.spectators.toLocaleString()}` : null,
    m.info.season ? tr('clubs.season', { season: m.info.season }) : null,
  ].filter(Boolean) as string[];
  return (
    <View style={{ gap: t.space[3] }}>
      {events.length ? (
        <Panel title={tr('clubs.events')}>
          {events.map((e, i) => {
            const isHome = String(e.teamId) === home;
            const line = [e.player, e.assist ? `(${e.assist})` : null].filter(Boolean).join(' ') || e.detail;
            return (
              <View key={i} testID="clubs-event" style={{ flexDirection: isHome ? 'row' : 'row-reverse', alignItems: 'center', gap: t.space[2], paddingHorizontal: t.space[3], paddingVertical: 8, borderTopWidth: i === 0 ? 0 : 1, borderTopColor: t.colors.border }}>
                <Text variant="caption" weight="bold" style={{ width: 36, textAlign: 'center' }}>{e.minute != null ? `${e.minute}′` : ''}</Text>
                <Text>{eventIcon(e.type, e.detail)}</Text>
                <Text style={{ flex: 1, textAlign: isHome ? 'left' : 'right' }} numberOfLines={2}>{line}</Text>
              </View>
            );
          })}
        </Panel>
      ) : (
        <Empty text={m.fixture.live || m.fixture.finished ? tr('clubs.noEvents') : tr('clubs.notStarted')} />
      )}
      {info.length ? (
        <Panel title={tr('clubs.matchInfo')}>
          <View style={{ padding: t.space[3], gap: 6 }}>
            {info.map((x) => <Text key={x} variant="caption">{x}</Text>)}
          </View>
        </Panel>
      ) : null}
    </View>
  );
}

function Lineups({ m }: { m: SportsMatchPage }) {
  const t = useTheme();
  const { tr } = useLocale();
  const player = (p: SportsLineupPlayer, i: number) => (
    <View key={`${p.name}-${i}`} style={{ flexDirection: 'row', alignItems: 'center', gap: t.space[2], paddingHorizontal: t.space[3], paddingVertical: 6, borderTopWidth: i === 0 ? 0 : 1, borderTopColor: t.colors.border }}>
      <Text variant="caption" tone="muted" style={{ width: 24, textAlign: 'center' }}>{p.number ?? ''}</Text>
      <Text style={{ flex: 1 }} numberOfLines={1}>{p.name}</Text>
      {p.pos ? <Text variant="caption" tone="muted">{p.pos}</Text> : null}
    </View>
  );
  return (
    <View style={{ gap: t.space[3] }}>
      {m.lineups.map((l) => (
        <View key={String(l.teamId)} style={{ gap: 6 }}>
          <Panel title={[l.team, l.formation].filter(Boolean).join(' · ')} logo={l.logo}>
            {l.startXI.map(player)}
          </Panel>
          {l.substitutes.length ? <Panel title={tr('clubs.substitutes')}>{l.substitutes.map(player)}</Panel> : null}
          {l.coach ? <Text variant="caption" tone="muted">{tr('clubs.coach')}: {l.coach}</Text> : null}
        </View>
      ))}
    </View>
  );
}

function Stats({ m }: { m: SportsMatchPage }) {
  const t = useTheme();
  const [home, away] = m.statistics;
  if (!home) return null;
  return (
    <Panel>
      {home.items.map((s, i) => {
        const other = away?.items.find((x) => x.type === s.type)?.value ?? null;
        const a = parseFloat(String(s.value ?? 0)) || 0;
        const b = parseFloat(String(other ?? 0)) || 0;
        const share = a + b > 0 ? a / (a + b) : 0.5;
        return (
          <View key={s.type} testID="clubs-stat" style={{ paddingHorizontal: t.space[3], paddingVertical: 10, gap: 6, borderTopWidth: i === 0 ? 0 : 1, borderTopColor: t.colors.border }}>
            <View style={{ flexDirection: 'row', alignItems: 'center' }}>
              <Text weight="bold" style={{ width: 52 }}>{s.value ?? '–'}</Text>
              <Text variant="caption" tone="muted" center style={{ flex: 1 }}>{s.type}</Text>
              <Text weight="bold" style={{ width: 52, textAlign: 'right' }}>{other ?? '–'}</Text>
            </View>
            <View style={{ flexDirection: 'row', height: 5, borderRadius: 3, overflow: 'hidden', backgroundColor: t.colors.surfaceRaised }}>
              <View style={{ flex: share, backgroundColor: t.colors.highlight }} />
              <View style={{ flex: 1 - share, backgroundColor: t.colors.borderStrong }} />
            </View>
          </View>
        );
      })}
    </Panel>
  );
}
