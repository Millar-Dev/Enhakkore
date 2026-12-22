import type { TFunction } from 'i18next';
import { BRACKET_FORMATS, GAMING_PLATFORMS, ORGANISER_TYPES, TOURNAMENT_CATEGORIES } from '@enhakkore/shared';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Image } from 'expo-image';
import { useEffect, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Pressable, ScrollView, Share, View } from 'react-native';
import { client } from '@/core/api';
import { WEBSITE_URL } from '@/core/config/env';
import { useSession } from '@/core/session/SessionProvider';
import { Button, Card, Text, useTheme } from '@/ui';
import { Field, Input, Pill, Pills, Segment, Stepper, ToggleRow } from '../host/parts';
import { absolute } from '../impact/data';
import { fixturesKey, go, isLocked, longWhen, openCommunities, openSubjectChat, shortWhen, tournamentKey, useFixtures, useGamingHub, useHubGames, useLeaderboard, useTournament, useTournaments, type TournamentDetail } from './data';
import { localIso, paths, scoreInput, stagesOf, unlockPercent } from './logic';
import { Empty } from './parts';
import { ActionNote, Avatar, Badge, ChipRow, FilterChip, GamingPage, Hero, HeroText, IconButton, Kicker, ListRow, Loading, Notice, PickSheet, SearchBox, SignInNote, TextSheet, UploadButton, WhenPicker, confirm, failMessage, useAction, useDebounced } from './ui';

const catLabel = (tr: TFunction, key: string) => tr(`gaming.tcat.${key}`, { defaultValue: TOURNAMENT_CATEGORIES.find((c) => c.key === key)?.label ?? key });
const bracketLabel = (tr: TFunction, key?: string) => (key ? tr(`gaming.bracket.${key}`, { defaultValue: BRACKET_FORMATS.find((c) => c.key === key)?.label ?? key }) : null);
const statusLabel = (tr: TFunction, s: string) => tr(`gaming.tstatus.${s}`, { defaultValue: s.replace(/_/g, ' ').toLowerCase() });

/**
 * Tournaments and leaderboards open when the gaming communities reach the
 * member count set by the team. Until then the page says so, with the real count.
 */
export function UnlockGate({ title, testID, children }: { title: string; testID: string; children: ReactNode }) {
  const t = useTheme();
  const { t: tr } = useTranslation();
  const hub = useGamingHub();
  const u = hub.data?.unlock;
  if (!isLocked(u)) return <>{children}</>;
  const pct = unlockPercent(u!);
  return (
    <GamingPage title={title} testID={`${testID}-locked`} refresh={hub.refetch}>
      <Hero style={{ alignItems: 'center', paddingVertical: t.space[6] }}>
        <Text style={{ fontSize: 40 }}>🔒</Text>
        <HeroText variant="heading" weight="bold" center>{tr('gaming.unlock.soon', { title })}</HeroText>
        <HeroText center muted>{tr('gaming.unlock.note', { title, threshold: u!.threshold.toLocaleString() })}</HeroText>
        <View style={{ width: '80%', height: 8, borderRadius: 4, backgroundColor: 'rgba(255,255,255,0.12)', overflow: 'hidden', marginTop: t.space[2] }}>
          <View style={{ width: `${pct}%`, height: '100%', backgroundColor: t.colors.headerAccent }} />
        </View>
        <HeroText variant="caption" muted center>{tr('gaming.unlock.count', { members: u!.members.toLocaleString(), threshold: u!.threshold.toLocaleString() })}</HeroText>
      </Hero>
      <Button label={tr('gaming.unlock.join')} onPress={() => openCommunities()} testID="gaming-unlock-communities" />
    </GamingPage>
  );
}

/* --------------------------------- Discover --------------------------------- */

export function TournamentsScreen() {
  const { t: tr } = useTranslation();
  return (
    <UnlockGate title={tr('gaming.tiles.tournaments')} testID="gaming-tournaments">
      <TournamentList />
    </UnlockGate>
  );
}

function TournamentList() {
  const t = useTheme();
  const { t: tr, i18n } = useTranslation();
  const [category, setCategory] = useState('');
  const [when, setWhen] = useState<'upcoming' | 'past'>('upcoming');
  const [text, setText] = useState('');
  const q = useDebounced(text.trim(), 300);
  const list = useTournaments(category, when, q);
  return (
    <GamingPage title={tr('gaming.tiles.tournaments')} testID="gaming-tournaments" refresh={list.refetch} right={<IconButton icon="add" label={tr('gaming.more.createTournament')} onPress={() => go(paths.newTournament)} testID="gaming-tournaments-create" />}>
      <Text tone="muted">{tr('gaming.tlist.intro')}</Text>
      <SearchBox value={text} onChange={setText} placeholder={tr('gaming.tlist.search')} />
      <Segment label={tr('gaming.tlist.when')} value={when} onChange={setWhen} items={[['upcoming', tr('gaming.tlist.upcoming')], ['past', tr('gaming.tlist.results')]]} />
      <ChipRow label={tr('gaming.tlist.category')} value={category} onChange={setCategory} items={[['', tr('gaming.all')], ...TOURNAMENT_CATEGORIES.map((c) => [c.key, tr(`gaming.tcatShort.${c.key}`, { defaultValue: c.label })] as [string, string])]} />
      <Loading query={list}>
        {() =>
          list.data!.length ? (
            <View style={{ gap: t.space[3] }}>
              {list.data!.map((x) => {
                const cover = absolute(x.coverImage);
                return (
                  <Pressable key={x.slug} onPress={() => go(paths.tournament(x.slug))} accessibilityRole="button" accessibilityLabel={x.title} testID={`gaming-tournament-${x.slug}`}>
                    <Card style={{ padding: 0, overflow: 'hidden', gap: 0 }}>
                      <View style={{ height: 120, backgroundColor: t.colors.header }}>
                        {cover ? <Image source={{ uri: cover }} style={{ width: '100%', height: '100%' }} contentFit="cover" accessibilityIgnoresInvertColors /> : null}
                        <View style={{ position: 'absolute', left: 10, top: 10, flexDirection: 'row', gap: 6 }}>
                          <Badge label={tr(`gaming.tcatShort.${x.category}`, { defaultValue: x.category })} tone="gold" />
                          {x.isDemo ? <Badge label={tr('gaming.tlist.demo')} /> : null}
                        </View>
                      </View>
                      <View style={{ padding: t.space[3], gap: 4 }}>
                        <Text variant="caption" weight="semibold" style={{ color: t.colors.highlightText }}>{[x.game?.name ?? tr('gaming.game'), x.platform, bracketLabel(tr, x.bracketFormat)].filter(Boolean).join(' · ')}</Text>
                        <Text variant="heading" numberOfLines={2}>{x.title}</Text>
                        <Text variant="caption" tone="muted">{tr('gaming.tlist.by', { name: x.organiserName })}{x.verifiedOrganiser ? <Text variant="caption" style={{ color: t.colors.success }}>{` · ✓ ${tr('gaming.tlist.verifiedOrganiser')}`}</Text> : null}</Text>
                        <Text variant="caption">{`${shortWhen(x.startsAt, i18n.language) ?? tr('gaming.tournament.tba')} · ${tr('gaming.tournament.entries', { entries: x.entries, slots: x.slots ? `/${x.slots}` : '' })}${x.prizeStated ? ` · ${tr('gaming.tlist.prizeStated')}` : ''}`}</Text>
                        <Badge label={x.registrationOpen ? tr('gaming.tlist.freeOpen') : statusLabel(tr, x.status)} tone={x.registrationOpen ? 'live' : 'plain'} />
                      </View>
                    </Card>
                  </Pressable>
                );
              })}
            </View>
          ) : (
            <Card>
              <Text tone="muted">{tr('gaming.tlist.none')}</Text>
              <Button label={tr('gaming.tlist.createFirst')} variant="secondary" onPress={() => go(paths.newTournament)} />
            </Card>
          )
        }
      </Loading>
    </GamingPage>
  );
}

/* --------------------------------- Detail ----------------------------------- */

function Section({ title, children }: { title: string; children: ReactNode }) {
  const t = useTheme();
  return (
    <View style={{ gap: t.space[2] }}>
      <Text variant="heading" accessibilityRole="header">{title}</Text>
      {children}
    </View>
  );
}

/** One tournament: facts, register (free), the players' chat, fixtures and the line-up, as on the website. */
export function TournamentScreen({ slug }: { slug: string }) {
  const t = useTheme();
  const { t: tr, i18n } = useTranslation();
  const query = useTournament(slug);
  return (
    <GamingPage title={query.data?.tournament.title ?? tr('gaming.tiles.tournaments')} testID="gaming-tournament" refresh={query.refetch}>
      <Loading query={query} empty={<Empty text={tr('gaming.tdetail.missing')} />}>
        {() => {
          const d = query.data!;
          const x = d.tournament;
          const when = (v: string | null) => longWhen(v, i18n.language);
          const cover = absolute(x.coverImage);
          const facts: [string, string | null | undefined][] = [
            [tr('gaming.game'), x.game?.name],
            [tr('gaming.tdetail.format'), `${tr(`gaming.tformat.${x.format}`, { defaultValue: x.format })}${x.teamSize > 1 ? ` — ${tr('gaming.tdetail.perTeam', { count: x.teamSize })}` : ''}`],
            [tr('gaming.tdetail.starts'), when(x.startsAt)],
            [tr('gaming.tdetail.closes'), when(x.registrationDeadline)],
            [tr('gaming.tdetail.server'), [x.server, x.region].filter(Boolean).join(' · ') || null],
            [tr('gaming.tdetail.venue'), x.venue],
            [tr('gaming.tdetail.slots'), x.slots ? tr('gaming.tdetail.slotsLeft', { left: x.slotsLeft ?? 0, slots: x.slots }) : null],
            [tr('gaming.tdetail.age'), x.minAge ? `${x.minAge}+` : null],
            [tr('gaming.tdetail.organiser'), `${x.organiserName}${x.organiserType ? ` (${tr(`gaming.orgType.${x.organiserType}`, { defaultValue: ORGANISER_TYPES.find((o) => o.key === x.organiserType)?.label ?? x.organiserType })})` : ''}`],
            [tr('gaming.tdetail.category'), x.category ? catLabel(tr, x.category) : null],
            [tr('gaming.tdetail.competition'), bracketLabel(tr, x.bracketFormat)],
            [tr('gaming.session.platform'), x.platform ?? null],
          ];
          return (
            <>
              <Hero>
                {cover ? <Image source={{ uri: cover }} style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', opacity: 0.3 }} contentFit="cover" accessibilityIgnoresInvertColors /> : null}
                <Kicker>{[x.game?.name, tr(`gaming.tkind.${x.kind}`, { defaultValue: x.kind }), tr(`gaming.tformat.${x.format}`, { defaultValue: x.format })].filter(Boolean).join(' · ')}</Kicker>
                <HeroText variant="title">{x.title}</HeroText>
                <HeroText muted>{when(x.startsAt) ?? tr('gaming.tournament.tba')}</HeroText>
                <View style={{ flexDirection: 'row', gap: 6, flexWrap: 'wrap' }}>
                  <Badge label={tr('gaming.tdetail.free')} tone="live" />
                  <Badge label={statusLabel(tr, x.status)} />
                  {x.isDemo ? <Badge label={tr('gaming.tlist.demo')} /> : null}
                </View>
              </Hero>
              <Button label={tr('common.share')} variant="ghost" onPress={() => void Share.share({ message: `${x.title} ${WEBSITE_URL}/experiences/gaming/${x.slug}` }).catch(() => undefined)} />
              {x.isDemo ? <Notice text={tr('gaming.tdetail.demo')} /> : null}

              <JoinPanel d={d} />
              <ChatPanel id={x.id} />
              <InviteFriends slug={x.slug} />

              {x.summary ? <Text variant="heading" style={{ color: t.colors.highlightText }}>{x.summary}</Text> : null}
              {x.description ? <Text>{x.description}</Text> : null}
              <Card>
                {facts.filter(([, v]) => !!v).map(([k, v]) => (
                  <View key={k} style={{ flexDirection: 'row', justifyContent: 'space-between', gap: t.space[3] }}>
                    <Text tone="muted">{k}</Text>
                    <Text weight="semibold" style={{ flexShrink: 1, textAlign: 'right' }}>{v}</Text>
                  </View>
                ))}
              </Card>
              {x.memberCreated ? <Notice text={tr('gaming.tdetail.memberCreated')} /> : null}
              {x.prizeDetails ? (
                <Section title={tr('gaming.tdetail.prize')}>
                  <Text>{x.prizeDetails}</Text>
                  <Text variant="caption" tone="muted">{tr('gaming.tdetail.prizeNote')}</Text>
                </Section>
              ) : null}
              <Fixtures slug={x.slug} title={x.title} />
              {x.entryRequirements ? <Section title={tr('gaming.tdetail.requirements')}><Text>{x.entryRequirements}</Text></Section> : null}
              {x.rules ? <Section title={tr('gaming.tdetail.rules')}><Text>{x.rules}</Text></Section> : null}
              {x.bracket.length ? (
                <Section title={tr('gaming.tdetail.bracket')}>
                  <Card>
                    {x.bracket.map((row, i) => (
                      <View key={i} style={{ flexDirection: 'row', gap: t.space[2] }}>
                        <Text variant="caption" tone="muted" style={{ width: 70 }}>{row.round}</Text>
                        <Text weight="semibold" style={{ flex: 1 }}>{row.match}</Text>
                        <Text>{row.result || '—'}</Text>
                      </View>
                    ))}
                  </Card>
                </Section>
              ) : null}
              {x.results ? <Section title={tr('gaming.tdetail.results')}><Card><Text>{x.results}</Text></Card></Section> : null}
              <Section title={tr('gaming.tdetail.disputes')}>
                <Text>{x.disputeProcedure ?? tr('gaming.tdetail.disputesDefault')}</Text>
                <Button label={tr('gaming.tdetail.rulesLink')} variant="ghost" onPress={() => go(paths.legal)} />
              </Section>
              <Card>
                <Text variant="heading">{tr('gaming.tdetail.lineup', { count: d.lineup.length, slots: x.slots ? ` / ${x.slots}` : '' })}</Text>
                {d.lineup.length ? (
                  d.lineup.map((e, i) => (
                    <View key={i} style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
                      <Text weight="semibold">{e.name}</Text>
                      <Text tone="muted">{tr('gaming.players', { count: e.players })}</Text>
                    </View>
                  ))
                ) : (
                  <Text tone="muted">{tr('gaming.tdetail.noneYet')}</Text>
                )}
              </Card>
            </>
          );
        }}
      </Loading>
    </GamingPage>
  );
}

/** Register solo, create a team (captain), join a team with its code, or withdraw. Free. */
function JoinPanel({ d }: { d: TournamentDetail }) {
  const t = useTheme();
  const { t: tr } = useTranslation();
  const { status } = useSession();
  const qc = useQueryClient();
  const x = d.tournament;
  const v = d.viewer;
  const team = x.format !== 'SOLO' && x.teamSize > 1;
  const [mode, setMode] = useState<'register' | 'join'>('register');
  const [f, setF] = useState({ inviteCode: '', teamName: '', playerName: '', gameUid: '', server: '' });
  const [agreed, setAgreed] = useState(false);
  const [fields, setFields] = useState<Record<string, string>>({});
  const { busy, note, setNote, run } = useAction();
  const reload = () => {
    void qc.invalidateQueries({ queryKey: ['gaming', 'my-tournaments'] });
    return qc.invalidateQueries({ queryKey: tournamentKey(x.slug) });
  };
  const open = x.registrationOpen && !x.isDemo;

  if (status !== 'signedIn') return <SignInNote text={tr('gaming.tjoin.signIn')} />;
  if (v?.reference)
    return (
      <Card>
        <Text variant="heading">{tr('gaming.tjoin.registered')}</Text>
        <Text tone="muted">{tr('gaming.tjoin.reference', { reference: v.reference, status: (v.status ?? '').toLowerCase() })}</Text>
        {v.teamName ? <Text>{tr('gaming.tjoin.team', { team: v.teamName })}{v.members?.length ? ` · ${v.members.map((m) => m.playerName).join(', ')}` : ''}</Text> : null}
        {v.inviteCode ? (
          <View style={{ borderRadius: 12, padding: t.space[3], backgroundColor: t.colors.surfaceRaised, gap: 4 }}>
            <Text>{tr('gaming.tjoin.code')}</Text>
            <Text variant="title" selectable style={{ letterSpacing: 4 }}>{v.inviteCode}</Text>
            <Text variant="caption" tone="muted">{tr('gaming.tjoin.codeNote')}</Text>
          </View>
        ) : null}
        <Button label={tr('gaming.tjoin.withdraw')} variant="ghost" disabled={busy} onPress={async () => (await confirm(tr('gaming.tjoin.withdrawAsk'), tr('gaming.tjoin.withdraw'), tr('common.back'), true)) && void run(() => client.post(`/community/tournaments/${encodeURIComponent(x.slug)}/withdraw`, {})).then(reload)} />
        <ActionNote note={note} />
      </Card>
    );
  if (!open) return <Notice text={tr('gaming.tjoin.closed')} />;

  const field = (k: keyof typeof f, label: string, optional = false) => (
    <Field label={optional ? tr('gaming.ui.optional', { label }) : label} error={fields[k]}>
      <Input value={f[k]} onChangeText={(s) => setF({ ...f, [k]: s })} maxLength={60} autoCapitalize={k === 'inviteCode' ? 'characters' : 'none'} />
    </Field>
  );
  const submit = async () => {
    setFields({});
    try {
      if (mode === 'join') await client.post(`/community/tournaments/${encodeURIComponent(x.slug)}/join-team`, { inviteCode: f.inviteCode.trim(), playerName: f.playerName.trim(), gameUid: f.gameUid.trim(), agreedRules: agreed });
      else await client.post(`/community/tournaments/${encodeURIComponent(x.slug)}/register`, { playerName: f.playerName.trim(), gameUid: f.gameUid.trim(), server: f.server.trim(), teamName: f.teamName.trim(), agreedRules: agreed });
      await reload();
    } catch (e) {
      setFields(((e as { fields?: Record<string, string> }).fields) ?? {});
      setNote({ text: failMessage(e), tone: 'error' });
    }
  };
  return (
    <Card>
      <Text variant="heading">{tr('gaming.tjoin.title')}</Text>
      {team ? <Segment label={tr('gaming.tjoin.title')} value={mode} onChange={setMode} items={[['register', tr('gaming.tjoin.captain')], ['join', tr('gaming.tjoin.joinTeam')]]} /> : null}
      {mode === 'join' ? field('inviteCode', tr('gaming.tjoin.codeField')) : null}
      {mode === 'register' && team ? field('teamName', tr('gaming.tjoin.teamName')) : null}
      {field('playerName', tr('gaming.tjoin.playerName'))}
      {field('gameUid', tr('gaming.tjoin.uid'))}
      {mode === 'register' ? field('server', tr('gaming.tjoin.server'), true) : null}
      <ToggleRow label={x.minAge ? tr('gaming.tjoin.agreeAge', { age: x.minAge }) : tr('gaming.tjoin.agree')} value={agreed} onChange={setAgreed} testID="gaming-tjoin-agree" />
      <Button label={tr('gaming.tdetail.rulesLink')} variant="ghost" onPress={() => go(paths.legal)} />
      <ActionNote note={note} />
      <Button label={mode === 'join' ? tr('gaming.tjoin.joinButton') : tr('gaming.tjoin.register')} loading={busy} disabled={!agreed || !f.playerName.trim() || !f.gameUid.trim()} onPress={() => void run(submit)} testID="gaming-tjoin-submit" />
      <Text variant="caption" tone="muted">{tr('gaming.tjoin.free')}</Text>
    </Card>
  );
}

function ChatPanel({ id }: { id: string }) {
  const { t: tr } = useTranslation();
  const { status } = useSession();
  const { busy, note, setNote, run } = useAction();
  if (status !== 'signedIn') return null;
  return (
    <Hero>
      <Kicker>{tr('gaming.tchat.kicker')}</Kicker>
      <HeroText variant="heading" weight="bold">{tr('gaming.tchat.title')}</HeroText>
      <HeroText muted>{tr('gaming.tchat.note')}</HeroText>
      <Button
        label={`💬 ${tr('gaming.tchat.open')}`}
        loading={busy}
        onPress={() =>
          void run(async () => {
            try {
              await openSubjectChat('TOURNAMENT', id);
            } catch (e) {
              if ((e as { status?: number }).status === 403) setNote({ text: tr('gaming.tchat.registerFirst'), tone: 'info' });
              else throw e;
            }
          })
        }
      />
      {note ? <HeroText variant="caption">{note.text}</HeroText> : null}
    </Hero>
  );
}

function InviteFriends({ slug }: { slug: string }) {
  const t = useTheme();
  const { t: tr } = useTranslation();
  const { status } = useSession();
  const [open, setOpen] = useState(false);
  const [chosen, setChosen] = useState<string[]>([]);
  const { busy, note, run } = useAction();
  const friends = useQuery({ queryKey: ['social', 'friends', 'gaming-invite'], queryFn: () => client.get<{ friends: { member: { id: string; name: string; username: string | null } }[] }>('/social/friends').then((d) => d.friends), enabled: open });
  if (status !== 'signedIn') return null;
  if (!open) return <Button label={tr('gaming.tinvite.open')} variant="secondary" onPress={() => setOpen(true)} />;
  return (
    <Card>
      <Text variant="heading">{tr('gaming.tinvite.open')}</Text>
      {!friends.data ? (
        <Text tone="muted">{tr('common.loading')}</Text>
      ) : friends.data.length === 0 ? (
        <Text tone="muted">{tr('gaming.tinvite.none')}</Text>
      ) : (
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: t.space[2] }}>
          {friends.data.map((r) => (
            <Pill key={r.member.id} label={r.member.username ? `@${r.member.username}` : r.member.name} on={chosen.includes(r.member.id)} onPress={() => setChosen((l) => (l.includes(r.member.id) ? l.filter((x) => x !== r.member.id) : [...l, r.member.id]))} />
          ))}
        </View>
      )}
      <ActionNote note={note} />
      {chosen.length ? <Button label={tr('gaming.tinvite.send')} loading={busy} onPress={() => void run(() => client.post<{ invited: number }>(`/gaming/tournaments/${encodeURIComponent(slug)}/invite`, { userIds: chosen }), (r) => tr('gaming.tinvite.sent', { count: r.invited }))} /> : null}
    </Card>
  );
}

/** Fixtures, bracket, table and the organiser's tools on a tournament page. */
function Fixtures({ slug, title }: { slug: string; title: string }) {
  const t = useTheme();
  const { t: tr } = useTranslation();
  const qc = useQueryClient();
  const query = useFixtures(slug);
  const [scores, setScores] = useState<Record<string, { home: string; away: string }>>({});
  const [dispute, setDispute] = useState<string | null>(null);
  const { busy, note, run } = useAction();
  const reload = () => qc.invalidateQueries({ queryKey: fixturesKey(slug) });
  const data = query.data;
  if (!data) return null;
  const go2 = (p: Promise<unknown>, done: string) => run(() => p, done).then(reload);
  const generate = async () => {
    const again = data.matches.some((m) => m.status === 'COMPLETED');
    if (again && !(await confirm(tr('gaming.fixtures.againAsk'), tr('gaming.fixtures.again'), tr('common.cancel'), true))) return;
    await go2(client.post(`/gaming/tournaments/${encodeURIComponent(slug)}/fixtures${again ? '?confirm=yes' : ''}`), tr('gaming.fixtures.made'));
  };
  const setStatus = (status: string, done: string) => go2(client.patch(`/gaming/tournaments/${encodeURIComponent(slug)}`, { status }), done);
  return (
    <Section title={tr('gaming.fixtures.title')}>
      <ActionNote note={note} />
      {data.canManage ? (
        <Card>
          <Text weight="semibold">{tr('gaming.fixtures.tools')}</Text>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: t.space[2] }}>
            <Pill label={data.matches.length ? tr('gaming.fixtures.again') : tr('gaming.fixtures.make')} on onPress={() => void generate()} />
            <Pill label={tr('gaming.fixtures.close')} on={false} onPress={() => void setStatus('REGISTRATION_CLOSED', tr('gaming.fixtures.closed'))} />
            <Pill label={tr('gaming.fixtures.reopen')} on={false} onPress={() => void setStatus('REGISTRATION_OPEN', tr('gaming.fixtures.reopened'))} />
            <Pill label={tr('gaming.fixtures.cancel')} on={false} onPress={async () => (await confirm(tr('gaming.fixtures.cancelAsk', { title }), tr('gaming.fixtures.cancel'), tr('common.back'), true)) && void setStatus('CANCELLED', tr('gaming.fixtures.cancelled'))} />
          </View>
        </Card>
      ) : null}
      {data.matches.length === 0 ? (
        <Text tone="muted">{tr('gaming.fixtures.none')}</Text>
      ) : (
        <>
          {data.standings.length ? (
            <Card>
              <View style={{ flexDirection: 'row', gap: 4 }}>
                {['#', tr('gaming.fixtures.team'), 'P', 'W', 'D', 'L', 'GD', 'Pts'].map((h, i) => <Text key={h} variant="caption" tone="muted" style={{ width: i === 1 ? undefined : 28, flex: i === 1 ? 1 : undefined, textAlign: i > 1 ? 'center' : 'left' }}>{h}</Text>)}
              </View>
              {data.standings.map((r, i) => {
                const mine = data.myEntryIds.includes(r.entryId);
                return (
                  <View key={r.entryId} style={{ flexDirection: 'row', gap: 4, backgroundColor: mine ? t.colors.surfaceRaised : undefined }}>
                    {[String(i + 1), r.name, r.played, r.won, r.drawn, r.lost, r.difference, r.points].map((c, j) => (
                      <Text key={j} variant="label" weight={j === 7 || mine ? 'bold' : undefined} numberOfLines={1} style={{ width: j === 1 ? undefined : 28, flex: j === 1 ? 1 : undefined, textAlign: j > 1 ? 'center' : 'left' }}>{String(c)}</Text>
                    ))}
                  </View>
                );
              })}
            </Card>
          ) : null}
          {stagesOf(data.matches).map(({ stage, rounds }) => (
            <View key={stage} style={{ gap: t.space[2] }}>
              <Text variant="caption" weight="bold" tone="muted" style={{ textTransform: 'uppercase' }}>{tr(`gaming.fixtures.stage.${stage}`, { defaultValue: stage })}</Text>
              <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: t.space[3] }}>
                {rounds.map((round) => (
                  <View key={round} style={{ width: 230, gap: t.space[2] }}>
                    <Text variant="caption" tone="muted">{stage === 'LEAGUE' ? tr('gaming.fixtures.matchday', { n: round }) : stage === 'GRAND_FINAL' ? tr('gaming.fixtures.final') : tr('gaming.fixtures.round', { n: round })}</Text>
                    {data.matches.filter((m) => m.stage === stage && m.round === round).map((m) => {
                      const mine = [m.home?.id, m.away?.id].some((x) => x && data.myEntryIds.includes(x));
                      const sc = scores[m.id] ?? { home: m.homeScore?.toString() ?? '', away: m.awayScore?.toString() ?? '' };
                      return (
                        <Card key={m.id} style={{ padding: t.space[3], gap: 4, borderColor: mine ? t.colors.highlight : t.colors.border }}>
                          {([['home', m.home, m.homeScore], ['away', m.away, m.awayScore]] as const).map(([side, e, val]) => (
                            <View key={side} style={{ flexDirection: 'row', justifyContent: 'space-between', gap: 6 }}>
                              <Text weight={m.winnerId && e?.id === m.winnerId ? 'bold' : undefined} numberOfLines={1} style={{ flex: 1 }}>{e?.name ?? (m.status === 'BYE' ? tr('gaming.fixtures.bye') : tr('gaming.fixtures.tbd'))}</Text>
                              <Text weight="bold">{val ?? ''}</Text>
                            </View>
                          ))}
                          {m.status === 'BYE' ? <Text variant="caption" tone="muted">{tr('gaming.fixtures.byeNote')}</Text> : null}
                          {m.disputed ? <Text variant="caption" tone="danger" weight="semibold">{tr('gaming.fixtures.disputed')}</Text> : null}
                          {data.canManage && m.home && m.away ? (
                            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                              <Input value={sc.home} onChangeText={(s) => setScores((all) => ({ ...all, [m.id]: { ...sc, home: scoreInput(s) } }))} keyboardType="number-pad" accessibilityLabel={tr('gaming.fixtures.homeScore')} style={{ width: 52, textAlign: 'center' }} />
                              <Text>–</Text>
                              <Input value={sc.away} onChangeText={(s) => setScores((all) => ({ ...all, [m.id]: { ...sc, away: scoreInput(s) } }))} keyboardType="number-pad" accessibilityLabel={tr('gaming.fixtures.awayScore')} style={{ width: 52, textAlign: 'center' }} />
                              <Pill label={tr('common.save')} on onPress={() => void go2(client.post(`/gaming/matches/${encodeURIComponent(m.id)}/result`, { homeScore: Number(sc.home), awayScore: Number(sc.away) }), tr('gaming.fixtures.saved'))} />
                            </View>
                          ) : null}
                          {mine && m.status === 'COMPLETED' && !data.canManage ? <Button label={tr('gaming.fixtures.dispute')} variant="ghost" onPress={() => setDispute(m.id)} /> : null}
                        </Card>
                      );
                    })}
                  </View>
                ))}
              </ScrollView>
            </View>
          ))}
        </>
      )}
      <TextSheet visible={!!dispute} title={tr('gaming.fixtures.dispute')} hint={tr('gaming.fixtures.disputeAsk')} action={tr('gaming.fixtures.dispute')} busy={busy} onClose={() => setDispute(null)} onSubmit={(reason) => { const id = dispute!; setDispute(null); void go2(client.post(`/gaming/matches/${encodeURIComponent(id)}/dispute`, { reason }), tr('gaming.fixtures.disputeSent')); }} />
    </Section>
  );
}

/* --------------------------------- Create ----------------------------------- */

export function CreateTournamentScreen() {
  const { t: tr } = useTranslation();
  return (
    <UnlockGate title={tr('gaming.tiles.tournaments')} testID="gaming-new-tournament">
      <CreateTournament />
    </UnlockGate>
  );
}

const FORMATS = ['SOLO', 'DUO', 'SQUAD', 'TEAM'] as const;

/** Create Tournament — published straight away (no routine approval), entry free. */
function CreateTournament() {
  const t = useTheme();
  const { t: tr } = useTranslation();
  const { status, user } = useSession();
  const qc = useQueryClient();
  const games = useHubGames();
  const [f, setF] = useState({
    title: '', category: 'FRIENDLY', organiserType: 'INDIVIDUAL', organiserName: '', contactName: '', contactPhone: '', contactEmail: '',
    gameId: '', platform: 'Mobile', bracketFormat: 'SINGLE_ELIMINATION', format: 'SOLO', teamSize: 1 as number | null, kind: 'ONLINE' as 'ONLINE' | 'CONSOLE',
    summary: '', rules: '', slots: 16 as number | null, venue: '', server: '', minAge: null as number | null, prizeDetails: '', coverImage: '',
  });
  const [day, setDay] = useState('');
  const [time, setTime] = useState('');
  const [deadline, setDeadline] = useState(false);
  const [dDay, setDDay] = useState('');
  const [dTime, setDTime] = useState('');
  const [gameSheet, setGameSheet] = useState(false);
  const [fields, setFields] = useState<Record<string, string>>({});
  const { busy, note, setNote, run } = useAction();
  const set = <K extends keyof typeof f>(k: K, v: (typeof f)[K]) => setF((x) => ({ ...x, [k]: v }));
  useEffect(() => {
    const u = user as { name?: string; email?: string; phone?: string | null } | null;
    if (u) setF((x) => ({ ...x, contactName: x.contactName || u.name || '', organiserName: x.organiserName || u.name || '', contactEmail: x.contactEmail || u.email || '', contactPhone: x.contactPhone || u.phone || '' }));
  }, [user]);

  if (status !== 'signedIn') return <GamingPage title={tr('gaming.more.createTournament')} testID="gaming-new-tournament"><SignInNote text={tr('gaming.tnew.signIn')} /></GamingPage>;
  const game = (games.data ?? []).find((g) => g.id === f.gameId);
  const ready = f.title.trim() && f.gameId && f.rules.trim() && localIso(day, time) && f.organiserName.trim() && f.contactName.trim() && f.contactPhone.trim();
  const publish = async () => {
    setFields({});
    try {
      const r = await client.post<{ slug: string }>('/gaming/tournaments', {
        ...f,
        teamSize: f.format === 'SOLO' ? 1 : f.teamSize ?? 2,
        slots: f.slots ?? 16,
        minAge: f.minAge ?? undefined,
        startsAt: localIso(day, time),
        registrationDeadline: deadline && localIso(dDay, dTime) ? localIso(dDay, dTime) : undefined,
      });
      void qc.invalidateQueries({ queryKey: ['gaming', 'tournaments'] });
      void qc.invalidateQueries({ queryKey: ['gaming', 'my-tournaments'] });
      go(paths.tournament(r.slug));
    } catch (e) {
      setFields(((e as { fields?: Record<string, string> }).fields) ?? {});
      setNote({ text: failMessage(e), tone: 'error' });
    }
  };

  return (
    <GamingPage title={tr('gaming.more.createTournament')} testID="gaming-new-tournament" footer={<View style={{ padding: t.space[4], borderTopWidth: 1, borderTopColor: t.colors.border }}><Button label={tr('gaming.tnew.publish')} loading={busy} disabled={!ready} onPress={() => void run(publish)} testID="gaming-tnew-publish" /></View>}>
      <Text tone="muted">{tr('gaming.tnew.intro')}</Text>
      <ActionNote note={note} />
      <Card>
        <Text variant="heading">{tr('gaming.tnew.tournament')}</Text>
        <Field label={tr('gaming.tnew.name')} error={fields.title}>
          <Input value={f.title} onChangeText={(s) => set('title', s)} maxLength={120} testID="gaming-tnew-title" />
        </Field>
        <Field label={tr('gaming.tdetail.category')}>
          <Pills items={TOURNAMENT_CATEGORIES.map((c) => [c.key, catLabel(tr, c.key)] as [string, string])} value={f.category} onChange={(k) => set('category', k)} />
        </Field>
        <Field label={tr('gaming.game')} error={fields.gameId}>
          <FilterChip label={tr('gaming.tnew.chooseGame')} value={game?.name} onPress={() => setGameSheet(true)} testID="gaming-tnew-game" />
        </Field>
        <Field label={tr('gaming.session.platform')}>
          <Pills items={GAMING_PLATFORMS.map((p) => [p, tr(`gaming.platform.${p.replace(/\s/g, '')}`, { defaultValue: p })] as [string, string])} value={f.platform} onChange={(k) => set('platform', k)} />
        </Field>
        <Field label={tr('gaming.tdetail.format')}>
          <Pills items={BRACKET_FORMATS.map((b) => [b.key, bracketLabel(tr, b.key)!] as [string, string])} value={f.bracketFormat} onChange={(k) => set('bracketFormat', k)} />
        </Field>
        <Field label={tr('gaming.tnew.entries')}>
          <Pills items={FORMATS.map((k) => [k, tr(`gaming.tnew.entry.${k}`)] as [string, string])} value={f.format} onChange={(k) => setF((x) => ({ ...x, format: k, teamSize: k === 'SOLO' ? 1 : Math.max(2, x.teamSize ?? 2) }))} />
        </Field>
        {f.format !== 'SOLO' ? (
          <Field label={tr('gaming.tnew.perTeam')}>
            <Stepper value={f.teamSize} onChange={(v) => set('teamSize', v == null ? 2 : Math.max(2, Math.min(20, v)))} min={2} max={20} placeholder="2" label={tr('gaming.tnew.perTeam')} />
          </Field>
        ) : null}
        <Field label={tr('gaming.tnew.places')}>
          <Stepper value={f.slots} onChange={(v) => set('slots', v == null ? 16 : Math.max(2, Math.min(1024, v)))} min={2} max={1024} placeholder="16" label={tr('gaming.tnew.places')} />
        </Field>
        <Field label={tr('gaming.ui.optional', { label: tr('gaming.tnew.minAge') })}>
          <Stepper value={f.minAge} onChange={(v) => set('minAge', v == null ? null : Math.min(99, v))} min={1} max={99} placeholder="—" label={tr('gaming.tnew.minAge')} />
        </Field>
        <Field label={tr('gaming.tnew.summary')}>
          <Input value={f.summary} onChangeText={(s) => set('summary', s)} maxLength={300} />
        </Field>
        <Field label={tr('gaming.tdetail.rules')} error={fields.rules} hint={tr('gaming.tnew.rulesHint')}>
          <Input value={f.rules} onChangeText={(s) => set('rules', s)} multiline maxLength={8000} testID="gaming-tnew-rules" />
        </Field>
        <Field label={tr('gaming.ui.optional', { label: tr('gaming.tdetail.prize') })} hint={tr('gaming.tnew.prizeHint')}>
          <Input value={f.prizeDetails} onChangeText={(s) => set('prizeDetails', s)} multiline maxLength={2000} />
        </Field>
        <UploadButton kind="CHAT_MEDIA" label={f.coverImage ? tr('gaming.tnew.replaceCover') : tr('gaming.tnew.cover')} onDone={(x) => x.url && set('coverImage', x.url)} />
        {f.coverImage ? <Image source={{ uri: f.coverImage }} style={{ width: '100%', height: 140, borderRadius: 14 }} contentFit="cover" accessibilityIgnoresInvertColors /> : null}
      </Card>

      <Card>
        <Text variant="heading">{tr('gaming.tnew.whenWhere')}</Text>
        <Field label={tr('gaming.tnew.starts')} error={fields.startsAt}>
          <WhenPicker day={day} time={time} onDay={setDay} onTime={setTime} />
        </Field>
        <ToggleRow label={tr('gaming.tnew.deadline')} value={deadline} onChange={setDeadline} />
        {deadline ? <WhenPicker day={dDay} time={dTime} onDay={setDDay} onTime={setDTime} /> : null}
        <Segment label={tr('gaming.tnew.whenWhere')} value={f.kind} onChange={(k) => set('kind', k)} items={[['ONLINE', tr('gaming.session.mode.ONLINE')], ['CONSOLE', tr('gaming.tnew.venueKind')]]} />
        {f.kind === 'ONLINE' ? (
          <Field label={tr('gaming.ui.optional', { label: tr('gaming.tdetail.server') })}>
            <Input value={f.server} onChangeText={(s) => set('server', s)} maxLength={120} />
          </Field>
        ) : (
          <Field label={tr('gaming.tdetail.venue')} error={fields.venue} hint={tr('gaming.session.venueHint')}>
            <Input value={f.venue} onChangeText={(s) => set('venue', s)} maxLength={200} />
          </Field>
        )}
      </Card>

      <Card>
        <Text variant="heading">{tr('gaming.tdetail.organiser')}</Text>
        <Field label={tr('gaming.tnew.orgType')}>
          <Pills items={ORGANISER_TYPES.map((o) => [o.key, tr(`gaming.orgType.${o.key}`, { defaultValue: o.label })] as [string, string])} value={f.organiserType} onChange={(k) => set('organiserType', k)} />
        </Field>
        <Field label={tr('gaming.tnew.orgName')}>
          <Input value={f.organiserName} onChangeText={(s) => set('organiserName', s)} maxLength={120} />
        </Field>
        <Field label={tr('gaming.tnew.contactName')}>
          <Input value={f.contactName} onChangeText={(s) => set('contactName', s)} maxLength={120} />
        </Field>
        <Field label={tr('gaming.tnew.phone')} error={fields.contactPhone}>
          <Input value={f.contactPhone} onChangeText={(s) => set('contactPhone', s)} maxLength={40} keyboardType="phone-pad" />
        </Field>
        <Field label={tr('gaming.tnew.email')}>
          <Input value={f.contactEmail} onChangeText={(s) => set('contactEmail', s)} maxLength={160} keyboardType="email-address" autoCapitalize="none" />
        </Field>
        <Text variant="caption" tone="muted">{tr('gaming.tnew.privacy')}</Text>
      </Card>
      <PickSheet visible={gameSheet} title={tr('gaming.tnew.chooseGame')} search={tr('gaming.ui.searchGame')} value={f.gameId} onClose={() => setGameSheet(false)} onPick={(k) => set('gameId', k)} items={(games.data ?? []).map((g) => ({ key: g.id, label: g.name }))} />
    </GamingPage>
  );
}

/* ------------------------------- Leaderboards ------------------------------- */

export function LeaderboardsScreen({ initialGame }: { initialGame?: string }) {
  const { t: tr } = useTranslation();
  return (
    <UnlockGate title={tr('gaming.board.title')} testID="gaming-leaderboards">
      <Leaderboards initialGame={initialGame} />
    </UnlockGate>
  );
}

function Leaderboards({ initialGame }: { initialGame?: string }) {
  const t = useTheme();
  const { t: tr } = useTranslation();
  const [game, setGame] = useState(initialGame ?? '');
  const [mode, setMode] = useState('');
  const [sheet, setSheet] = useState<null | 'game' | 'mode'>(null);
  const games = useHubGames();
  const guildGames = (games.data ?? []).filter((g) => g.supportsGuilds);
  const board = useLeaderboard(game, mode);
  const b = board.data;
  return (
    <GamingPage title={tr('gaming.board.title')} testID="gaming-leaderboards" refresh={board.refetch}>
      <Text tone="muted">{b?.game ? `${b.game.name}${b.mode ? ` · ${b.game.modes.find((m) => m.key === b.mode)?.label ?? b.mode}` : ''}` : tr('gaming.board.overall')}</Text>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: t.space[2] }}>
        <FilterChip label={tr('gaming.board.allGames')} value={guildGames.find((g) => g.slug === game)?.name} onPress={() => setSheet('game')} testID="gaming-board-game" />
        {b?.game?.modes.length ? <FilterChip label={tr('gaming.board.allModes')} value={b.game.modes.find((m) => m.key === mode)?.label} onPress={() => setSheet('mode')} /> : null}
      </View>
      <Loading query={board}>
        {() =>
          b!.items.length ? (
            <Card style={{ gap: 0, paddingVertical: t.space[2] }}>
              <View style={{ flexDirection: 'row', gap: 4, paddingVertical: 6 }}>
                {['#', tr('gaming.board.guild'), 'P', 'W', 'D', 'L', 'Pts'].map((h, i) => <Text key={h} variant="caption" tone="muted" style={{ width: i === 1 ? undefined : i === 0 ? 26 : 26, flex: i === 1 ? 1 : undefined, textAlign: i > 1 ? 'center' : 'left' }}>{h}</Text>)}
              </View>
              {b!.items.map((r) => (
                <View key={r.guild.slug} style={{ flexDirection: 'row', alignItems: 'center', gap: 4, minHeight: 52, borderTopWidth: 1, borderTopColor: t.colors.border }}>
                  <Text weight="bold" style={{ width: 26, color: t.colors.highlightText }}>{r.position}</Text>
                  <View style={{ flex: 1, flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                    <Avatar uri={r.guild.logoUrl} name={r.guild.name} size={30} />
                    <View style={{ flex: 1 }}>
                      <Text weight="semibold" numberOfLines={1} onPress={() => go(paths.group(r.guild.slug))} accessibilityRole="link">{r.guild.name}</Text>
                      {r.guild.game ? <Text variant="caption" tone="muted" numberOfLines={1}>{r.guild.game.name}</Text> : null}
                    </View>
                  </View>
                  {[r.played, r.wins, r.draws, r.losses].map((n, i) => <Text key={i} variant="label" style={{ width: 26, textAlign: 'center' }}>{n}</Text>)}
                  <Text weight="bold" style={{ width: 26, textAlign: 'center' }}>{r.points}</Text>
                </View>
              ))}
            </Card>
          ) : (
            <Empty text={tr('gaming.board.none')} />
          )
        }
      </Loading>
      {b ? (
        <Card>
          <Text variant="heading">{tr('gaming.board.how')}</Text>
          <Text variant="label">{`${tr('gaming.board.points', { win: b.rules.win, draw: b.rules.draw, loss: b.rules.loss })} ${b.rules.note}`}</Text>
          <Text variant="label" tone="muted">{tr('gaming.board.fair')}</Text>
        </Card>
      ) : null}
      <PickSheet visible={sheet === 'game'} title={tr('gaming.gdir.game')} value={game} onClose={() => setSheet(null)} onPick={(k) => { setGame(k); setMode(''); }} items={[{ key: '', label: tr('gaming.board.allGames') }, ...guildGames.map((g) => ({ key: g.slug, label: g.name }))]} />
      <PickSheet visible={sheet === 'mode'} title={tr('gaming.gdir.mode')} value={mode} onClose={() => setSheet(null)} onPick={setMode} items={[{ key: '', label: tr('gaming.board.allModes') }, ...(b?.game?.modes ?? []).map((m) => ({ key: m.key, label: m.label }))]} />
    </GamingPage>
  );
}
