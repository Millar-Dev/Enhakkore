import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { View } from 'react-native';
import { router } from 'expo-router';
import { openLink } from '@/core/links';
import { client } from '@/core/api';
import { useSession } from '@/core/session/SessionProvider';
import { Button, Card, Text, useTheme } from '@/ui';
import { Field, Input, Pill, Pills, Sheet } from '../host/parts';
import { go, longWhen, matchKey, shortWhen, useCompetitions, useHubGames, useMatch, usePlayers, type GamingCard, type Mode } from './data';
import { counted, localIso, matchStateKey, paths, scoreInput } from './logic';
import { Empty, MatchCard } from './parts';
import { ActionNote, Avatar, Badge, ChipRow, FilterChip, GamingPage, Hero, HeroText, Kicker, Loading, Notice, PickSheet, SearchBox, SignInNote, TextSheet, UploadButton, WhenPicker, confirm, failMessage, useAction, useDebounced } from './ui';

/* ----------------------------------- Match ----------------------------------- */

/** One match: accept or decline, agree the time, pick players, publish, report and confirm the result — as on the website. */
export function MatchScreen({ id }: { id: string }) {
  const t = useTheme();
  const { t: tr, i18n } = useTranslation();
  const qc = useQueryClient();
  const query = useMatch(id);
  const { busy, note, run } = useAction();
  const [score, setScore] = useState({ home: '', away: '' });
  const [day, setDay] = useState('');
  const [time, setTime] = useState('');
  const [picked, setPicked] = useState<string[] | null>(null);
  const [evidence, setEvidence] = useState<{ assetId: string; format: string; name: string }[]>([]);
  const [dispute, setDispute] = useState(false);
  const d = query.data;
  const mySide = d?.details?.mySide ?? null;
  const mySlug = d && mySide ? (mySide === 'HOME' ? d.match.home?.slug : d.match.away?.slug) : undefined;
  // Guild matches: the side's active members, to pick the players from.
  const members = useQuery({
    queryKey: ['gaming', 'group', mySlug ?? '-'],
    queryFn: () => client.get<{ members: { userId: string; name: string }[] }>(`/public/gaming/groups/${encodeURIComponent(mySlug!)}`),
    enabled: !!mySlug && d?.match.kind === 'GUILD',
    select: (g) => g.members,
  });
  useEffect(() => {
    if (d?.details && mySide && picked === null) setPicked(d.details.roster.filter((r) => r.side === mySide).map((r) => r.userId));
  }, [d, mySide, picked]);

  const act = async (path: string, body: unknown, done: string) => {
    const r = await run(() => client.post<{ chatId?: string | null }>(`/gaming/challenges/${encodeURIComponent(id)}/${path}`, body), done);
    void qc.invalidateQueries({ queryKey: ['gaming', 'my-matches'] });
    if (r && r.chatId) go(paths.chat(r.chatId));
    else await qc.invalidateQueries({ queryKey: matchKey(id) });
  };

  return (
    <GamingPage title={tr('gaming.match.title')} testID="gaming-match" refresh={query.refetch}>
      <Loading query={query} empty={<Empty text={tr('gaming.match.missing')} />}>
        {() => {
          const m = d!.match;
          const x = d!.details;
          const done = counted(m.resultStatus);
          const sideName = (s: string | null) => (s === 'HOME' ? m.home?.name : s === 'AWAY' ? m.away?.name : '') ?? '';
          const state = matchStateKey(m);
          return (
            <>
              <Hero>
                <Kicker>{[m.game?.name, m.modeLabel, tr(m.kind === 'GUILD' ? 'gaming.match.guildVsGuild' : 'gaming.more.matchFinder')].filter(Boolean).join(' · ')}</Kicker>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: t.space[3], marginTop: t.space[2] }}>
                  <Side s={m.home} guild={m.kind === 'GUILD'} />
                  <View style={{ borderRadius: 12, paddingHorizontal: 12, paddingVertical: 6, backgroundColor: 'rgba(0,0,0,0.3)' }}>
                    <Text variant="title" style={{ color: t.colors.gradientStart }}>{done ? `${m.homeScore}–${m.awayScore}` : 'VS'}</Text>
                  </View>
                  <Side s={m.away} guild={m.kind === 'GUILD'} />
                </View>
                <HeroText center muted>{state === 'scheduled' ? longWhen(m.scheduledAt, i18n.language) : tr(`gaming.match.state.${state}`)}</HeroText>
                {m.streamUrl ? <Button label={tr('gaming.match.stream')} variant="secondary" onPress={() => void openLink(m.streamUrl!, router)} /> : null}
                {m.resultStatus === 'VOID' ? <HeroText variant="caption" muted center>{tr('gaming.match.voided')}</HeroText> : null}
              </Hero>

              <ActionNote note={note} />

              {x ? (
                <>
                  {x.message ? <Card><Text tone="muted">{`“${x.message}”`}</Text></Card> : null}
                  {x.conversationId ? <Button label={`💬 ${tr('gaming.match.openChat')}`} onPress={() => go(paths.chat(x.conversationId!))} /> : null}

                  {m.status === 'PENDING' && mySide === 'AWAY' ? (
                    <Card>
                      <Text>{x.proposedAt ? tr('gaming.match.proposed', { when: shortWhen(x.proposedAt, i18n.language) }) : tr('gaming.match.acceptToChat')}</Text>
                      <View style={{ flexDirection: 'row', gap: t.space[2] }}>
                        <View style={{ flex: 1 }}><Button label={tr('gaming.group.decline')} variant="secondary" disabled={busy} onPress={() => void act('respond', { accept: false }, tr('gaming.match.declinedDone'))} /></View>
                        <View style={{ flex: 1 }}><Button label={tr('gaming.group.accept')} loading={busy} onPress={() => void act('respond', { accept: true }, tr('gaming.match.acceptedDone'))} testID="gaming-match-accept" /></View>
                      </View>
                    </Card>
                  ) : null}
                  {m.status === 'PENDING' && mySide === 'HOME' ? <Text tone="muted">{tr('gaming.match.waitingOther')}</Text> : null}

                  {m.status === 'ACCEPTED' && mySide ? (
                    <>
                      <Card>
                        <Text variant="heading">{tr('gaming.match.time')}</Text>
                        {x.proposedAt && !x.proposedByMe ? (
                          <View style={{ gap: t.space[2] }}>
                            <Text>{tr('gaming.match.newTime', { when: shortWhen(x.proposedAt, i18n.language) })}</Text>
                            <Button label={tr('gaming.match.agree')} loading={busy} onPress={() => void act('schedule', { agree: true }, tr('gaming.match.agreed'))} />
                          </View>
                        ) : null}
                        {x.proposedAt && x.proposedByMe ? <Text variant="caption" tone="muted">{tr('gaming.match.youProposed', { when: shortWhen(x.proposedAt, i18n.language) })}</Text> : null}
                        <WhenPicker day={day} time={time} onDay={setDay} onTime={setTime} />
                        <Button label={tr('gaming.match.propose')} variant="secondary" disabled={busy || !localIso(day, time)} onPress={() => void act('schedule', { proposedAt: localIso(day, time) }, tr('gaming.match.proposedDone'))} />
                      </Card>

                      {m.kind === 'GUILD' ? (
                        <Card>
                          <Text variant="heading">{tr('gaming.match.players')}</Text>
                          <Text variant="caption" tone="muted">{tr('gaming.match.playersPrivate')}</Text>
                          {!members.data ? (
                            <Text variant="caption" tone="muted">{tr('common.loading')}</Text>
                          ) : (
                            <Pills items={members.data.map((mm) => [mm.userId, mm.name] as [string, string])} value={picked ?? []} onChange={(k) => setPicked((p) => ((p ?? []).includes(k) ? (p ?? []).filter((v) => v !== k) : [...(p ?? []), k]))} />
                          )}
                          <Button label={tr('gaming.match.savePlayers')} variant="secondary" disabled={busy} onPress={() => void act('roster', { userIds: picked ?? [] }, tr('gaming.match.playersSaved'))} />
                          {x.roster.length ? <Text variant="caption" tone="muted">{tr('gaming.match.picked', { list: x.roster.map((r) => `${r.name} (${sideName(r.side)})`).join(', ') })}</Text> : null}
                          <View style={{ borderTopWidth: 1, borderTopColor: t.colors.border, paddingTop: t.space[2], gap: t.space[2] }}>
                            {(() => {
                              const ok = mySide === 'HOME' ? x.homePublishOk : x.awayPublishOk;
                              return <Pill label={ok ? `✓ ${tr('gaming.match.publish')}` : tr('gaming.match.publish')} on={ok} onPress={() => void act('publish', { ok: !ok }, !ok ? tr('gaming.match.publishOn') : tr('gaming.match.publishOff'))} />;
                            })()}
                            <Text variant="caption" tone="muted">{m.published ? tr('gaming.match.publicNow') : tr('gaming.match.publicWhen')}</Text>
                          </View>
                        </Card>
                      ) : null}

                      {!done ? (
                        <Card>
                          <Text variant="heading">{tr('gaming.match.result')}</Text>
                          {m.resultStatus === 'REPORTED' && x.reportedSide !== mySide ? (
                            <View style={{ gap: t.space[2] }}>
                              <Text>{tr('gaming.match.reported', { side: sideName(x.reportedSide), home: x.reportedHomeScore, away: x.reportedAwayScore, first: m.home?.name ?? '' })}</Text>
                              <View style={{ flexDirection: 'row', gap: t.space[2] }}>
                                <View style={{ flex: 1 }}><Button label={tr('gaming.match.confirm')} loading={busy} onPress={() => void act('confirm', { agree: true }, tr('gaming.match.confirmed'))} /></View>
                                <View style={{ flex: 1 }}><Button label={tr('gaming.match.dispute')} variant="secondary" onPress={() => setDispute(true)} /></View>
                              </View>
                            </View>
                          ) : null}
                          {m.resultStatus === 'REPORTED' && x.reportedSide === mySide ? <Text variant="caption" tone="muted">{tr('gaming.match.youReported', { home: x.reportedHomeScore, away: x.reportedAwayScore })}</Text> : null}
                          {m.resultStatus === 'DISPUTED' ? <Notice text={`${tr('gaming.match.disputed')} ${x.disputeNote ?? ''}`} /> : null}
                          {m.resultStatus === 'NONE' || m.resultStatus === 'REPORTED' ? (
                            <View style={{ gap: t.space[3] }}>
                              <View style={{ flexDirection: 'row', alignItems: 'center', gap: t.space[2] }}>
                                <View style={{ flex: 1, gap: 4 }}>
                                  <Text variant="caption" numberOfLines={1}>{m.home?.name}</Text>
                                  <Input value={score.home} onChangeText={(s) => setScore({ ...score, home: scoreInput(s) })} keyboardType="number-pad" accessibilityLabel={tr('gaming.match.scoreOf', { name: m.home?.name ?? '' })} style={{ textAlign: 'center', fontSize: 22 }} />
                                </View>
                                <Text variant="title">–</Text>
                                <View style={{ flex: 1, gap: 4 }}>
                                  <Text variant="caption" numberOfLines={1} style={{ textAlign: 'right' }}>{m.away?.name}</Text>
                                  <Input value={score.away} onChangeText={(s) => setScore({ ...score, away: scoreInput(s) })} keyboardType="number-pad" accessibilityLabel={tr('gaming.match.scoreOf', { name: m.away?.name ?? '' })} style={{ textAlign: 'center', fontSize: 22 }} />
                                </View>
                              </View>
                              <UploadButton kind="GAMING_EVIDENCE" label={tr('gaming.match.addShot')} onDone={(f) => setEvidence((l) => [...l, { assetId: f.assetId, format: f.format, name: f.name }])} />
                              {evidence.length ? <Text variant="caption" tone="success">{tr('gaming.match.files', { count: evidence.length })}</Text> : null}
                              <Button label={tr('gaming.match.report')} disabled={busy || score.home === '' || score.away === ''} onPress={() => void act('result', { homeScore: Number(score.home), awayScore: Number(score.away), evidence }, tr('gaming.match.reportSent'))} />
                              <Text variant="caption" tone="muted">{tr('gaming.match.countsWhen')}</Text>
                            </View>
                          ) : null}
                        </Card>
                      ) : null}
                      <Button label={tr('gaming.match.cancel')} variant="ghost" disabled={busy} onPress={async () => (await confirm(tr('gaming.match.cancelAsk'), tr('gaming.match.cancel'), tr('common.back'), true)) && void act('cancel', {}, tr('gaming.match.cancelled'))} />
                    </>
                  ) : null}
                </>
              ) : null}
              <TextSheet
                visible={dispute}
                title={tr('gaming.match.dispute')}
                hint={tr('gaming.match.disputeAsk')}
                action={tr('gaming.match.dispute')}
                busy={busy}
                onClose={() => setDispute(false)}
                onSubmit={(text) => {
                  setDispute(false);
                  void act('confirm', { agree: false, note: text }, tr('gaming.match.disputeSent'));
                }}
              />
            </>
          );
        }}
      </Loading>
    </GamingPage>
  );
}

function Side({ s, guild }: { s: { name: string; slug?: string; logoUrl?: string | null; avatarUrl?: string | null } | null; guild: boolean }) {
  return (
    <View style={{ flex: 1, alignItems: 'center', gap: 4 }}>
      <Avatar uri={s?.logoUrl ?? s?.avatarUrl ?? null} name={s?.name ?? '?'} size={60} />
      <Text weight="bold" center style={{ color: '#fff' }} onPress={guild && s?.slug ? () => go(paths.group(s.slug!)) : undefined}>{s?.name ?? '—'}</Text>
    </View>
  );
}

/* -------------------------------- Match Finder ------------------------------- */

/** Find players by game and place, see their gaming card and send a challenge. Age rules are the server's. */
export function MatchFinderScreen({ initialGame }: { initialGame?: string }) {
  const t = useTheme();
  const { t: tr } = useTranslation();
  const { status } = useSession();
  const games = useHubGames();
  const [game, setGame] = useState(initialGame ?? '');
  const [text, setText] = useState('');
  const q = useDebounced(text.trim(), 400);
  const [place, setPlace] = useState({ country: '', city: '' });
  const [sheet, setSheet] = useState<null | 'game' | 'country' | 'city'>(null);
  const [challenge, setChallenge] = useState<GamingCard | null>(null);
  const players = usePlayers(game, { q, ...place }, status === 'signedIn');
  const selected = games.data?.find((g) => g.slug === game);
  const refusal = players.error && (players.error as { code?: string }).code === 'dob_required' ? failMessage(players.error) : null;

  return (
    <GamingPage title={tr('gaming.more.matchFinder')} testID="gaming-match-finder" refresh={players.refetch}>
      <Text tone="muted">{tr('gaming.finder.intro')}</Text>
      <Button label={tr('gaming.finder.myRequests')} variant="secondary" onPress={() => go(paths.me({ tab: 'matches' }))} />
      {status !== 'signedIn' ? (
        <SignInNote text={tr('gaming.finder.signIn')} />
      ) : (
        <>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: t.space[2] }}>
            <FilterChip label={tr('gaming.finder.chooseGame')} value={selected?.name} onPress={() => setSheet('game')} testID="gaming-finder-game" />
            <FilterChip label={tr('gaming.finder.country')} value={place.country || undefined} onPress={() => setSheet('country')} />
            <FilterChip label={tr('gaming.finder.city')} value={place.city || undefined} onPress={() => setSheet('city')} />
          </View>
          {game ? <SearchBox value={text} onChange={setText} placeholder={tr('gaming.finder.search')} /> : null}
          {refusal ? <Notice text={refusal} /> : null}
          {!game ? (
            <Empty text={tr('gaming.finder.pickGame')} />
          ) : (
            <Loading query={players} empty={refusal ? <></> : undefined}>
              {() =>
                players.data!.items.length ? (
                  players.data!.items.map((p) => (
                    <GamingCardView
                      key={p.id}
                      card={p}
                      footer={
                        <View style={{ flexDirection: 'row', alignItems: 'center', gap: t.space[2] }}>
                          <Text variant="caption" style={{ flex: 1, color: 'rgba(255,255,255,0.72)' }}>{`📍 ${[p.owner?.city, p.owner?.country].filter(Boolean).join(', ') || tr('gaming.finder.noLocation')}`}</Text>
                          <Pill label={`⚔️ ${tr('gaming.finder.challenge')}`} on onPress={() => setChallenge(p)} testID={`gaming-finder-challenge-${p.id}`} />
                        </View>
                      }
                    />
                  ))
                ) : (
                  <Card>
                    <Text weight="semibold">{tr('gaming.finder.none', { game: selected?.name ?? '' })}</Text>
                    <Text tone="muted">{tr('gaming.finder.noneNote')}</Text>
                    <Button label={tr('gaming.finder.createCard')} variant="secondary" onPress={() => go(paths.me({ tab: 'cards', newCard: true, game: selected?.id }))} />
                  </Card>
                )
              }
            </Loading>
          )}
        </>
      )}
      <PickSheet visible={sheet === 'game'} title={tr('gaming.finder.chooseGame')} search={tr('gaming.ui.searchGame')} value={game} onClose={() => setSheet(null)} onPick={setGame} items={(games.data ?? []).map((g) => ({ key: g.slug, label: g.name }))} />
      <TextSheet visible={sheet === 'country'} title={tr('gaming.finder.country')} action={tr('gaming.ui.apply')} onClose={() => setSheet(null)} onSubmit={(v) => { setPlace((p) => ({ ...p, country: v })); setSheet(null); }} />
      <TextSheet visible={sheet === 'city'} title={tr('gaming.finder.city')} action={tr('gaming.ui.apply')} onClose={() => setSheet(null)} onSubmit={(v) => { setPlace((p) => ({ ...p, city: v })); setSheet(null); }} />
      {place.country || place.city ? <Button label={tr('gaming.finder.anywhere')} variant="ghost" onPress={() => setPlace({ country: '', city: '' })} /> : null}
      {challenge ? <ChallengeSheet card={challenge} modes={players.data?.game.modes ?? []} onClose={() => setChallenge(null)} /> : null}
    </GamingPage>
  );
}

function ChallengeSheet({ card, modes, onClose }: { card: GamingCard; modes: Mode[]; onClose: () => void }) {
  const t = useTheme();
  const { t: tr } = useTranslation();
  const qc = useQueryClient();
  const [mode, setMode] = useState(modes[0]?.key ?? '');
  const [day, setDay] = useState('');
  const [time, setTime] = useState('');
  const [message, setMessage] = useState('');
  const [cardNeeded, setCardNeeded] = useState(false);
  const { busy, note, run } = useAction();
  return (
    <Sheet
      visible
      title={tr('gaming.finder.challengeWho', { name: card.gameUsername })}
      onClose={onClose}
      footer={
        <Button
          label={tr('gaming.challenge.send')}
          loading={busy}
          onPress={async () => {
            try {
              const r = await client.post<{ id: string }>('/gaming/challenges', { kind: 'PLAYER', gameId: card.game.id, opponentCardId: card.id, mode, proposedAt: localIso(day, time), message });
              void qc.invalidateQueries({ queryKey: ['gaming', 'my-matches'] });
              onClose();
              go(paths.match(r.id));
            } catch (e) {
              if ((e as { code?: string }).code === 'card_needed') setCardNeeded(true);
              await run(() => Promise.reject(e));
            }
          }}
        />
      }
    >
      <Text tone="muted">{card.game.name}</Text>
      {modes.length ? (
        <Field label={tr('gaming.gdir.mode')}>
          <Pills items={modes.map((m) => [m.key, m.label] as [string, string])} value={mode} onChange={setMode} />
        </Field>
      ) : null}
      <Field label={tr('gaming.finder.proposedTime')}>
        <WhenPicker day={day} time={time} onDay={setDay} onTime={setTime} />
      </Field>
      <Field label={tr('gaming.finder.message')}>
        <Input value={message} onChangeText={setMessage} maxLength={300} placeholder={tr('gaming.finder.messagePlaceholder')} />
      </Field>
      <ActionNote note={note} />
      {cardNeeded ? (
        <View style={{ gap: t.space[2] }}>
          <Button label={tr('gaming.finder.createCard')} variant="secondary" onPress={() => { onClose(); go(paths.me({ tab: 'cards', newCard: true, game: card.game.id })); }} />
        </View>
      ) : null}
    </Sheet>
  );
}

/** A member's gaming card for one game; the guild part comes from their current membership. */
export function GamingCardView({ card, footer }: { card: GamingCard; footer?: ReactNode }) {
  const t = useTheme();
  const { t: tr } = useTranslation();
  return (
    <View style={{ backgroundColor: t.colors.header, borderRadius: 24, padding: t.space[4], gap: t.space[3], borderWidth: 1, borderColor: 'rgba(255,255,255,0.12)' }} accessibilityLabel={tr('gaming.card.a11y', { game: card.game.name, name: card.owner?.name ?? '' })}>
      <Kicker>{card.game.name}</Kicker>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: t.space[3] }}>
        <Avatar uri={card.photoUrl} name={card.gameUsername} size={72} />
        <View style={{ flex: 1, gap: 2 }}>
          {card.owner ? <HeroText variant="heading" weight="bold">{card.owner.username ? `@${card.owner.username}` : card.owner.name}</HeroText> : null}
          <HeroText>{card.gameUsername}</HeroText>
          {card.playerId ? <HeroText variant="caption" muted>{`${card.playerIdLabel}: ${card.playerId}`}</HeroText> : null}
        </View>
      </View>
      {card.game.supportsGuilds ? (
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: t.space[2], borderRadius: 12, padding: t.space[2], backgroundColor: 'rgba(0,0,0,0.25)' }}>
          {card.guild ? (
            <>
              <Avatar uri={card.guild.logoUrl} name={card.guild.name} size={32} />
              <View style={{ flex: 1 }}>
                <Text weight="bold" style={{ color: t.colors.gradientStart }} onPress={() => go(paths.group(card.guild!.slug))}>{card.guild.name}</Text>
                <HeroText variant="caption" muted>{card.guild.roleLabel}</HeroText>
              </View>
              {card.guild.role === 'OWNER' ? <Text>👑</Text> : null}
            </>
          ) : (
            <HeroText variant="caption" muted>{tr('gaming.card.noGuild')}</HeroText>
          )}
        </View>
      ) : null}
      {card.stats.length ? (
        <View style={{ flexDirection: 'row', gap: t.space[2] }}>
          {card.stats.slice(0, 3).map((s) => (
            <View key={s.key} style={{ flex: 1, alignItems: 'center', borderRadius: 12, paddingVertical: 6, backgroundColor: 'rgba(255,255,255,0.06)' }}>
              <HeroText variant="caption" muted>{s.label}</HeroText>
              <HeroText weight="bold">{s.value}</HeroText>
            </View>
          ))}
        </View>
      ) : null}
      {card.stats.length ? <HeroText variant="caption" muted>{tr('gaming.card.stated')}</HeroText> : null}
      <HeroText variant="caption" muted>{tr('gaming.card.record', { w: card.record.wins, d: card.record.draws, l: card.record.losses })}</HeroText>
      {card.screenshotUrl ? <Badge label={tr('gaming.card.hasShot')} /> : null}
      {footer}
    </View>
  );
}

/* ---------------------------- Guild competitions ----------------------------- */

const STATUSES = ['upcoming', 'live', 'completed'] as const;

export function CompetitionsScreen() {
  const t = useTheme();
  const { t: tr } = useTranslation();
  const [status, setStatus] = useState<(typeof STATUSES)[number]>('upcoming');
  const [game, setGame] = useState('');
  const [sheet, setSheet] = useState(false);
  const games = useHubGames();
  const guildGames = (games.data ?? []).filter((g) => g.supportsGuilds);
  const list = useCompetitions(status, game);
  return (
    <GamingPage title={tr('gaming.competitions.title')} testID="gaming-competitions" refresh={list.refetch}>
      <Text tone="muted">{tr('gaming.competitions.intro')}</Text>
      <ChipRow label={tr('gaming.competitions.status')} value={status} onChange={setStatus} items={STATUSES.map((s) => [s, tr(`gaming.competitions.${s}`)] as [(typeof STATUSES)[number], string])} />
      <View style={{ flexDirection: 'row' }}>
        <FilterChip label={tr('gaming.gdir.allGames')} value={guildGames.find((g) => g.slug === game)?.name} onPress={() => setSheet(true)} />
      </View>
      <Loading query={list}>
        {() => (list.data!.length ? <View style={{ gap: t.space[3] }}>{list.data!.map((m) => <MatchCard key={m.id} m={m} />)}</View> : <Empty text={`${tr(`gaming.competitions.empty.${status}`)} ${tr('gaming.competitions.emptyNote')}`} />)}
      </Loading>
      <PickSheet visible={sheet} title={tr('gaming.gdir.game')} value={game} onClose={() => setSheet(false)} onPick={setGame} items={[{ key: '', label: tr('gaming.gdir.allGames') }, ...guildGames.map((g) => ({ key: g.slug, label: g.name }))]} />
    </GamingPage>
  );
}
