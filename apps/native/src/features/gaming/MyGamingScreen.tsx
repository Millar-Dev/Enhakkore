import { useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Pressable, View } from 'react-native';
import { client } from '@/core/api';
import { useSession } from '@/core/session/SessionProvider';
import { Button, Card, Text, useTheme } from '@/ui';
import { Field, Input, RadioCard, Sheet } from '../host/parts';
import { go, shortWhen, useGamingOverview, useHubGames, useMyApplications, useMyCards, useMyMatches, useMySessions, useMyTournaments, type GamingCard, type HubGame } from './data';
import { MY_TABS, myMatchLabelKey, paths, type MyTab } from './logic';
import { GamingCardView } from './MatchScreens';
import { Empty } from './parts';
import { ActionNote, Avatar, Badge, ChipRow, GamingPage, IconButton, ListRow, Loading, SearchBox, SignInNote, Steps, TextSheet, UploadButton, useAction, type PickedFile } from './ui';

/**
 * My gaming (the website's Account Centre → Gaming Hub): gaming cards, guilds
 * and registrations, tournaments, matches, guild competitions and sessions.
 */
export function MyGamingScreen({ tab: initialTab, newCard, game }: { tab: MyTab; newCard?: boolean; game?: string }) {
  const { t: tr } = useTranslation();
  const { status } = useSession();
  const [tab, setTab] = useState<MyTab>(initialTab);
  const signedIn = status === 'signedIn';
  return (
    <GamingPage title={tr('gaming.more.profile')} testID="gaming-me">
      {!signedIn ? (
        <SignInNote text={tr('gaming.me.signIn')} />
      ) : (
        <>
          <ChipRow label={tr('gaming.more.profile')} value={tab} onChange={setTab} items={MY_TABS.map((k) => [k, tr(`gaming.me.tabs.${k}`)] as [MyTab, string])} />
          {tab === 'cards' ? <Cards openNew={newCard} game={game} /> : null}
          {tab === 'guilds' ? <Guilds /> : null}
          {tab === 'tournaments' ? <Tournaments /> : null}
          {tab === 'matches' ? <Matches kind="PLAYER" /> : null}
          {tab === 'competitions' ? <Matches kind="GUILD" /> : null}
          {tab === 'sessions' ? <Sessions /> : null}
        </>
      )}
    </GamingPage>
  );
}

/* ---------------------------------- Cards ---------------------------------- */

function Cards({ openNew, game }: { openNew?: boolean; game?: string }) {
  const t = useTheme();
  const { t: tr } = useTranslation();
  const cards = useMyCards();
  const games = useHubGames();
  const [editing, setEditing] = useState<{ gameId: string; card?: GamingCard } | null>(null);
  const opened = useRef(false);
  // Opened with new=1 (and a game): the editor opens straight away, once.
  useEffect(() => {
    if (openNew && !opened.current && cards.data) {
      opened.current = true;
      const gameId = game ?? '';
      setEditing({ gameId, card: cards.data.find((c) => c.game.id === gameId) });
    }
  }, [openNew, game, cards.data]);
  return (
    <View style={{ gap: t.space[3] }}>
      <Text tone="muted">{tr('gaming.me.cardsIntro')}</Text>
      <Button label={`＋ ${tr('gaming.createProfile')}`} onPress={() => setEditing({ gameId: '' })} testID="gaming-card-new" />
      <Loading query={cards}>
        {() =>
          cards.data!.length ? (
            cards.data!.map((c) => (
              <GamingCardView
                key={c.id}
                card={c}
                footer={
                  <View style={{ flexDirection: 'row', gap: t.space[2] }}>
                    <View style={{ flex: 1 }}><Button label={tr('gaming.me.editCard')} variant="secondary" onPress={() => setEditing({ gameId: c.game.id, card: c })} /></View>
                    <View style={{ flex: 1 }}><Button label={tr('gaming.me.gameHub')} variant="secondary" onPress={() => go(paths.game(c.game.slug))} /></View>
                  </View>
                }
              />
            ))
          ) : (
            <Empty text={tr('gaming.me.noCards')} />
          )
        }
      </Loading>
      {editing ? <CardEditor games={games.data ?? []} gamesLoading={games.isPending} initial={editing} onClose={() => setEditing(null)} /> : null}
    </View>
  );
}

/** Make or edit a gaming card in three steps: the game, the details, a preview. */
function CardEditor({ games, gamesLoading, initial, onClose }: { games: HubGame[]; gamesLoading: boolean; initial: { gameId: string; card?: GamingCard }; onClose: () => void }) {
  const t = useTheme();
  const { t: tr } = useTranslation();
  const { user } = useSession();
  const qc = useQueryClient();
  const [step, setStep] = useState(initial.gameId ? 2 : 1);
  const [gameId, setGameId] = useState(initial.gameId);
  const [search, setSearch] = useState('');
  const c = initial.card;
  const [form, setForm] = useState({
    gameUsername: c?.gameUsername ?? '',
    playerId: c?.playerId ?? '',
    screenshotUrl: c?.screenshotUrl ?? '',
    photoUrl: c && !c.usesAccountPhoto ? c.photoUrl ?? '' : '',
    stats: Object.fromEntries((c?.stats ?? []).map((s) => [s.key, s.value])) as Record<string, string>,
  });
  const { busy, note, run } = useAction();
  const game = games.find((g) => g.id === gameId);
  const shown = games.filter((g) => !search || g.name.toLowerCase().includes(search.toLowerCase()));
  const avatar = (user as { avatarUrl?: string | null } | null)?.avatarUrl ?? null;
  const detailsOk = !!game && form.gameUsername.trim().length > 0 && (!game.playerIdRequired || form.playerId.trim().length > 0);
  // A deep link may name a game the list has not loaded yet; it is fine once the list arrives.
  const stepNow = step === 2 && !game && !gamesLoading ? 1 : step;

  const save = async () => {
    const ok = await run(() => client.put('/gaming/cards', { gameId: game!.id, gameUsername: form.gameUsername, playerId: form.playerId, screenshotUrl: form.screenshotUrl, photoUrl: form.photoUrl, stats: form.stats }).then(() => true));
    if (ok) {
      void qc.invalidateQueries({ queryKey: ['gaming', 'my-cards'] });
      void qc.invalidateQueries({ queryKey: ['gaming', 'me'] });
      onClose();
    }
  };

  const footer =
    stepNow === 1 ? (
      <Button label={tr('gaming.ui.next')} disabled={!gameId} onPress={() => setStep(2)} testID="gaming-card-next" />
    ) : stepNow === 2 ? (
      <Button label={tr('gaming.me.preview')} disabled={!detailsOk} onPress={() => setStep(3)} testID="gaming-card-preview" />
    ) : (
      <Button label={tr('gaming.me.saveCard')} loading={busy} onPress={() => void save()} testID="gaming-card-save" />
    );

  return (
    <Sheet visible title={c ? tr('gaming.me.editCard') : tr('gaming.createProfile')} onClose={onClose} footer={footer} testID="gaming-card-editor">
      <Steps step={stepNow} labels={[tr('gaming.me.steps.game'), tr('gaming.me.steps.details'), tr('gaming.me.steps.preview')]} />
      {stepNow === 1 ? (
        <View style={{ gap: t.space[3] }}>
          <SearchBox value={search} onChange={setSearch} placeholder={tr('gaming.ui.searchGame')} />
          {gamesLoading ? <Text tone="muted">{tr('common.loading')}</Text> : null}
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: t.space[2] }}>
            {shown.map((g) => {
              const on = gameId === g.id;
              return (
                <Pressable key={g.id} onPress={() => setGameId(g.id)} accessibilityRole="radio" accessibilityState={{ checked: on }} style={{ width: '48%', flexDirection: 'row', alignItems: 'center', gap: t.space[2], minHeight: 56, padding: t.space[2], borderRadius: 14, borderWidth: 1.5, borderColor: on ? t.colors.highlight : t.colors.border, backgroundColor: on ? t.colors.surfaceRaised : t.colors.surface }} testID={`gaming-card-game-${g.slug}`}>
                  <Avatar uri={g.coverImage} name={g.name} size={36} />
                  <Text weight="semibold" numberOfLines={2} style={{ flex: 1 }}>{g.name}</Text>
                </Pressable>
              );
            })}
          </View>
        </View>
      ) : null}
      {stepNow === 2 && game ? (
        <View style={{ gap: t.space[4] }}>
          <Text variant="heading">{tr('gaming.me.details', { game: game.name })}</Text>
          <Field label={tr('gaming.me.nameIn', { game: game.name })}>
            <Input value={form.gameUsername} onChangeText={(s) => setForm({ ...form, gameUsername: s })} maxLength={40} testID="gaming-card-name" />
          </Field>
          <Field label={game.playerIdRequired ? game.playerIdLabel : tr('gaming.ui.optional', { label: game.playerIdLabel })}>
            <Input value={form.playerId} onChangeText={(s) => setForm({ ...form, playerId: s })} maxLength={40} autoCapitalize="none" />
          </Field>
          <Field label={tr('gaming.me.screenshot')} hint={tr('gaming.me.screenshotHint')}>
            <UploadButton kind="GAMING_CARD" label={form.screenshotUrl ? tr('gaming.me.replaceShot') : tr('gaming.me.uploadShot')} onDone={(f: PickedFile) => setForm((v) => ({ ...v, screenshotUrl: f.url ?? '' }))} />
            {form.screenshotUrl ? <Text variant="caption" tone="success">{tr('gaming.me.shotAdded')}</Text> : null}
          </Field>
          <Field label={tr('gaming.me.photo')}>
            <RadioCard title={tr('gaming.me.profilePhoto')} body={avatar ? tr('gaming.me.profilePhotoNote') : tr('gaming.me.noPhoto')} on={!form.photoUrl} onPress={() => setForm({ ...form, photoUrl: '' })} />
            <UploadButton kind="GAMING_CARD" label={tr('gaming.me.otherPhoto')} onDone={(f: PickedFile) => setForm((v) => ({ ...v, photoUrl: f.url ?? '' }))} />
            {form.photoUrl ? <Text variant="caption" tone="success">{tr('gaming.me.photoChosen')}</Text> : null}
          </Field>
          {game.statFields.length ? (
            <Field label={tr('gaming.me.stats')} hint={tr('gaming.me.statsHint')}>
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: t.space[2] }}>
                {game.statFields.map((s) => (
                  <View key={s.key} style={{ width: '31%', gap: 4 }}>
                    <Text variant="caption" numberOfLines={1}>{s.label}</Text>
                    <Input value={form.stats[s.key] ?? ''} onChangeText={(v) => setForm({ ...form, stats: { ...form.stats, [s.key]: v } })} maxLength={20} />
                  </View>
                ))}
              </View>
            </Field>
          ) : null}
          {!initial.gameId ? <Button label={tr('gaming.ui.back')} variant="ghost" onPress={() => setStep(1)} /> : null}
        </View>
      ) : null}
      {stepNow === 3 && game ? (
        <View style={{ gap: t.space[3] }}>
          <GamingCardView
            card={{
              id: 'preview',
              game: { id: game.id, name: game.name, slug: game.slug, coverImage: game.coverImage, supportsGuilds: game.supportsGuilds },
              owner: user ? { id: user.id, name: user.name, username: (user as { username?: string | null }).username ?? null, city: null, country: null } : null,
              isMine: true,
              gameUsername: form.gameUsername,
              playerId: form.playerId || null,
              playerIdLabel: game.playerIdLabel,
              photoUrl: form.photoUrl || avatar,
              usesAccountPhoto: !form.photoUrl,
              screenshotUrl: form.screenshotUrl || null,
              stats: game.statFields.filter((f) => form.stats[f.key]).map((f) => ({ key: f.key, label: f.label, value: form.stats[f.key]! })),
              guild: c?.guild ?? null,
              record: c?.record ?? { played: 0, wins: 0, draws: 0, losses: 0 },
            }}
          />
          {game.supportsGuilds ? <Text variant="caption" tone="muted">{tr('gaming.me.guildAuto')}</Text> : null}
          <ActionNote note={note} />
          <Button label={tr('gaming.me.edit')} variant="ghost" onPress={() => setStep(2)} />
        </View>
      ) : null}
    </Sheet>
  );
}

/* --------------------------------- Guilds ---------------------------------- */

function Guilds() {
  const t = useTheme();
  const { t: tr, i18n } = useTranslation();
  const overview = useGamingOverview();
  const apps = useMyApplications();
  const qc = useQueryClient();
  const [reply, setReply] = useState<string | null>(null);
  const [files, setFiles] = useState<{ assetId: string; format: string; name: string; kind: 'OTHER' }[]>([]);
  const { busy, note, run } = useAction();
  const groups = overview.data?.groups ?? [];
  const active = groups.filter((g) => ['ACTIVE', 'PENDING', 'INVITED'].includes(g.status));
  const past = groups.filter((g) => ['LEFT', 'REMOVED', 'TRANSFERRED'].includes(g.status));
  return (
    <View style={{ gap: t.space[4] }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: t.space[2] }}>
        <Text variant="heading" style={{ flex: 1 }}>{tr('gaming.me.myGuilds')}</Text>
        <Button label={tr('gaming.me.findGuild')} variant="ghost" full={false} onPress={() => go(paths.guilds())} />
      </View>
      <Loading query={overview}>
        {() =>
          active.length ? (
            active.map((g) => (
              <ListRow
                key={g.slug}
                onPress={() => go(paths.group(g.slug))}
                left={<Avatar uri={g.logoUrl} name={g.name} size={40} />}
                title={g.name}
                verified={g.verified}
                sub={g.game}
                right={<Badge label={g.status === 'ACTIVE' ? g.roleLabel : g.status === 'PENDING' ? tr('gaming.me.requestSent') : tr('gaming.me.invited')} />}
              />
            ))
          ) : (
            <Empty text={tr('gaming.me.noGuild')} />
          )
        }
      </Loading>

      <View style={{ flexDirection: 'row', alignItems: 'center', gap: t.space[2] }}>
        <Text variant="heading" style={{ flex: 1 }}>{tr('gaming.me.registrations')}</Text>
        <IconButton icon="add" label={tr('gaming.more.registerGuild')} onPress={() => go(paths.registerGuild())} />
      </View>
      <Loading query={apps}>
        {() =>
          apps.data!.length ? (
            apps.data!.map((a) => (
              <Card key={a.id}>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: t.space[2] }}>
                  <View style={{ flex: 1 }}>
                    <Text weight="semibold">{a.guildName}</Text>
                    <Text variant="caption" tone="muted">{`${a.game.name} · ${a.gameGuildId}`}</Text>
                  </View>
                  <Badge label={tr(`gaming.me.appStatus.${a.status}`, { defaultValue: a.status })} tone={a.status === 'APPROVED' ? 'gold' : 'plain'} />
                </View>
                {a.reviewNote ? <Text variant="caption">{tr('gaming.me.teamNote', { note: a.reviewNote })}</Text> : null}
                {a.status === 'MORE_INFO' ? (
                  <View style={{ gap: t.space[2] }}>
                    <UploadButton kind="GAMING_EVIDENCE" label={tr('gaming.me.addShot')} onDone={(f) => setFiles((l) => [...l, { assetId: f.assetId, format: f.format, name: f.name, kind: 'OTHER' }])} />
                    {files.length ? <Text variant="caption" tone="success">{tr('gaming.match.files', { count: files.length })}</Text> : null}
                    <Button label={tr('gaming.me.replyTeam')} variant="secondary" onPress={() => setReply(a.id)} />
                  </View>
                ) : null}
                {a.guildSlug ? <Button label={tr('gaming.me.openGuild')} variant="ghost" onPress={() => go(paths.group(a.guildSlug!))} /> : null}
              </Card>
            ))
          ) : (
            <Text tone="muted">{tr('gaming.me.noRegistrations')}</Text>
          )
        }
      </Loading>
      <ActionNote note={note} />

      {(overview.data?.communities.length ?? 0) > 0 ? (
        <View style={{ gap: t.space[2] }}>
          <Text variant="heading">{tr('gaming.me.communities')}</Text>
          {overview.data!.communities.map((c) => <ListRow key={c.slug} title={c.name} sub={c.game} right={<Badge label={c.status === 'ACTIVE' ? tr('gaming.recruit.member') : tr('gaming.me.requestSent')} />} onPress={() => go(paths.community(c.slug))} />)}
        </View>
      ) : null}

      {past.length ? (
        <Card>
          <Text variant="heading">{tr('gaming.group.history')}</Text>
          {past.map((g) => (
            <View key={g.slug} style={{ flexDirection: 'row', justifyContent: 'space-between', gap: t.space[2] }}>
              <Text>{g.name}</Text>
              <Text variant="caption" tone="muted">{`${tr(`gaming.me.past.${g.status}`)}${g.leftAt ? ` · ${new Date(g.leftAt).toLocaleDateString(i18n.language)}` : ''}`}</Text>
            </View>
          ))}
        </Card>
      ) : null}
      <TextSheet
        visible={!!reply}
        title={tr('gaming.me.replyTeam')}
        action={tr('gaming.me.sendTeam')}
        busy={busy}
        onClose={() => setReply(null)}
        onSubmit={(text) => {
          const id = reply!;
          setReply(null);
          void run(() => client.patch(`/gaming/guild-applications/${encodeURIComponent(id)}`, { evidence: files, note: text || undefined }), tr('gaming.me.sentTeam')).then(() => {
            setFiles([]);
            void qc.invalidateQueries({ queryKey: ['gaming', 'my-applications'] });
          });
        }}
      />
    </View>
  );
}

/* ------------------------------- Tournaments -------------------------------- */

const PHASES = ['UPCOMING', 'CURRENT', 'COMPLETED', 'CREATED'] as const;

function Tournaments() {
  const t = useTheme();
  const { t: tr, i18n } = useTranslation();
  const data = useMyTournaments();
  const [phase, setPhase] = useState<(typeof PHASES)[number]>('UPCOMING');
  const reg = data.data?.registered ?? [];
  const count = (p: (typeof PHASES)[number]) => (p === 'CREATED' ? data.data?.created.length ?? 0 : reg.filter((r) => r.phase === p).length);
  return (
    <View style={{ gap: t.space[3] }}>
      <View style={{ flexDirection: 'row', gap: t.space[2] }}>
        <View style={{ flex: 1 }}><Button label={tr('gaming.me.discover')} variant="secondary" onPress={() => go(paths.tournaments)} /></View>
        <View style={{ flex: 1 }}><Button label={tr('gaming.more.createTournament')} onPress={() => go(paths.newTournament)} /></View>
      </View>
      <ChipRow label={tr('gaming.me.tabs.tournaments')} value={phase} onChange={setPhase} items={PHASES.map((p) => [p, `${tr(`gaming.me.phase.${p}`)} (${count(p)})`] as [(typeof PHASES)[number], string])} />
      <Loading query={data}>
        {() =>
          phase === 'CREATED' ? (
            data.data!.created.length ? (
              data.data!.created.map((x) => (
                <ListRow
                  key={x.slug}
                  onPress={() => go(paths.tournament(x.slug))}
                  title={x.title}
                  sub={`${x.game ?? tr('gaming.game')} · ${tr('gaming.tournament.entries', { entries: x.entries, slots: x.slots ? `/${x.slots}` : '' })}${x.startsAt ? ` · ${shortWhen(x.startsAt, i18n.language)}` : ''}${x.registrationRestricted ? ` · ${tr('gaming.me.restricted')}` : ''}\n${tr('gaming.me.manage')}`}
                  right={<Badge label={tr(`gaming.tstatus.${x.status}`, { defaultValue: x.status })} />}
                />
              ))
            ) : (
              <Empty text={tr('gaming.me.noneCreated')} />
            )
          ) : reg.filter((r) => r.phase === phase).length ? (
            reg
              .filter((r) => r.phase === phase)
              .map((x) => (
                <ListRow
                  key={x.slug}
                  onPress={() => go(paths.tournament(x.slug))}
                  title={x.title}
                  sub={[
                    `${x.game ?? tr('gaming.game')}${x.teamName ? ` · ${x.teamName}` : ''} · ${tr('gaming.me.ref', { ref: x.reference })}`,
                    x.nextMatch ? tr('gaming.me.next', { round: x.nextMatch.round }) : null,
                    x.played > 0 ? tr('gaming.me.played', { played: x.played, won: x.won }) : null,
                    x.result ? (x.result === 'Winner' ? `🏆 ${tr('gaming.me.winner')}` : x.result) : null,
                  ].filter(Boolean).join('\n')}
                  right={<Badge label={tr(`gaming.tstatus.${x.status}`, { defaultValue: x.status })} />}
                />
              ))
          ) : (
            <Empty text={tr('gaming.me.noneIn', { phase: tr(`gaming.me.phase.${phase}`) })} />
          )
        }
      </Loading>
    </View>
  );
}

/* --------------------------------- Matches ---------------------------------- */

function Matches({ kind }: { kind: 'PLAYER' | 'GUILD' }) {
  const t = useTheme();
  const { t: tr, i18n } = useTranslation();
  const list = useMyMatches();
  const items = (list.data ?? []).filter((m) => m.kind === kind);
  return (
    <View style={{ gap: t.space[3] }}>
      <Loading query={list}>
        {() =>
          items.length ? (
            items.map((m) => (
              <ListRow
                key={m.id}
                onPress={() => go(paths.match(m.id))}
                title={`${m.home?.name ?? '—'} vs ${m.away?.name ?? '—'}`}
                sub={[m.game?.name, m.modeLabel, shortWhen(m.scheduledAt, i18n.language)].filter(Boolean).join(' · ')}
                right={<Badge label={tr(`gaming.me.match.${myMatchLabelKey(m)}`)} tone={m.needsMe ? 'gold' : 'plain'} />}
              />
            ))
          ) : (
            <Card>
              <Text tone="muted">{tr(kind === 'PLAYER' ? 'gaming.me.noMatches' : 'gaming.me.noCompetitions')}</Text>
              <Button label={tr(kind === 'PLAYER' ? 'gaming.more.matchFinder' : 'gaming.gdir.title')} variant="secondary" onPress={() => go(kind === 'PLAYER' ? paths.matchFinder() : paths.guilds())} />
            </Card>
          )
        }
      </Loading>
    </View>
  );
}

/* --------------------------------- Sessions --------------------------------- */

function Sessions() {
  const t = useTheme();
  const { t: tr, i18n } = useTranslation();
  const list = useMySessions();
  return (
    <View style={{ gap: t.space[3] }}>
      <Loading query={list}>
        {() =>
          list.data!.length ? (
            list.data!.map((s) => <ListRow key={s.slug} onPress={() => go(paths.session(s.slug))} title={s.title} sub={`${s.game} · ${shortWhen(s.startsAt, i18n.language) ?? ''} · ${tr(`gaming.session.status.${s.status}`, { defaultValue: s.status.toLowerCase() })}`} />)
          ) : (
            <Card>
              <Text tone="muted">{tr('gaming.me.noSessions')}</Text>
              <Button label={tr('gaming.me.findSession')} variant="secondary" onPress={() => go(paths.sessions())} />
            </Card>
          )
        }
      </Loading>
    </View>
  );
}

