import Ionicons from '@expo/vector-icons/Ionicons';
import { COUNTRIES } from '@enhakkore/shared';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import * as Clipboard from 'expo-clipboard';
import { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Alert, Pressable, Share, View } from 'react-native';
import { client } from '@/core/api';
import { WEBSITE_URL } from '@/core/config/env';
import { useSession } from '@/core/session/SessionProvider';
import { Button, Card, Text, useTheme } from '@/ui';
import { Field, Input, Pill, Pills, RadioCard, Segment, Sheet, ToggleRow } from '../host/parts';
import { go, groupKey, useGroup, useGroups, useGuildDirectory, useHubGames, useMyMatches, type FoundPlayer, type GroupDetail, type GuildFilters } from './data';
import { guildDetailsOk, guildEvidenceOk, joinState, localIso, monthValue, parseUsernames, paths, qs } from './logic';
import { Empty, GuildRow, MatchCard } from './parts';
import {
  ActionNote,
  Avatar,
  Badge,
  ChipRow,
  FilterChip,
  GamingPage,
  Hero,
  HeroText,
  IconButton,
  Kicker,
  ListRow,
  Loading,
  Notice,
  PickSheet,
  SearchBox,
  SignInNote,
  Steps,
  TextSheet,
  UploadButton,
  WhenPicker,
  confirm,
  failMessage,
  useAction,
  useDebounced,
  type PickedFile,
} from './ui';

const AGES = ['', 'NEW', 'Y1_2', 'Y3_5', 'Y5P'] as const;
const SORTS = ['ranking', 'established', 'members', 'active'] as const;

function useCountries() {
  return useQuery({ queryKey: ['public', 'countries'], queryFn: () => client.get<{ id: string; name: string }[]>('/public/countries', { token: null }), staleTime: 24 * 3600_000 });
}

/* ------------------------------ Guild Directory ----------------------------- */

/** Verified in-game guilds: search, game, mode, age, country, city, recruiting and order, as on the website. */
export function GuildDirectoryScreen({ initial }: { initial: GuildFilters }) {
  const t = useTheme();
  const { t: tr } = useTranslation();
  const [text, setText] = useState(initial.q ?? '');
  const q = useDebounced(text.trim(), 350);
  const [f, setF] = useState<GuildFilters>(initial);
  const [page, setPage] = useState(1);
  const [sheet, setSheet] = useState<null | 'game' | 'mode' | 'age' | 'country' | 'city' | 'sort'>(null);
  const filters = useMemo(() => ({ ...f, q: q || undefined }), [f, q]);
  const list = useGuildDirectory(filters, page);
  const games = useHubGames();
  const countries = useCountries();
  const guildGames = (games.data ?? []).filter((g) => g.supportsGuilds);
  const selected = guildGames.find((g) => g.slug === f.game);
  const set = (patch: Partial<GuildFilters>) => {
    setPage(1);
    setF((cur) => ({ ...cur, ...patch }));
  };
  useEffect(() => setPage(1), [q]);
  const ageLabel = (a: string) => tr(`gaming.gdir.age.${a || 'any'}`);
  const country = (countries.data ?? []).find((c) => c.id === f.country)?.name;

  return (
    <GamingPage title={tr('gaming.gdir.title')} testID="gaming-guilds" refresh={list.refetch} right={<IconButton icon="add" label={tr('gaming.more.registerGuild')} onPress={() => go(paths.registerGuild(selected?.id))} testID="gaming-guilds-register" />}>
      <Text tone="muted">{tr('gaming.gdir.intro')}</Text>
      <SearchBox value={text} onChange={setText} placeholder={tr('gaming.gdir.search')} testID="gaming-guilds-search" />
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: t.space[2] }}>
        <FilterChip label={tr('gaming.gdir.allGames')} value={selected?.name} onPress={() => setSheet('game')} testID="gaming-guilds-game" />
        {selected?.modes.length ? <FilterChip label={tr('gaming.gdir.anyMode')} value={selected.modes.find((m) => m.key === f.mode)?.label} onPress={() => setSheet('mode')} /> : null}
        <FilterChip label={tr('gaming.gdir.anyAge')} value={f.age ? ageLabel(f.age) : undefined} onPress={() => setSheet('age')} />
        <FilterChip label={tr('gaming.gdir.anyCountry')} value={country} onPress={() => setSheet('country')} />
        <FilterChip label={tr('gaming.gdir.city')} value={f.city} onPress={() => setSheet('city')} />
        <FilterChip label={tr('gaming.gdir.sortBy')} value={f.sort && f.sort !== 'ranking' ? tr(`gaming.gdir.sort.${f.sort}`) : undefined} onPress={() => setSheet('sort')} />
        <Pill label={tr('gaming.gdir.recruitingNow')} on={f.recruiting === 'true'} onPress={() => set({ recruiting: f.recruiting ? undefined : 'true' })} testID="gaming-guilds-recruiting" />
      </View>
      <Loading query={list}>
        {() => {
          const d = list.data!;
          return (
            <>
              <Text variant="caption" tone="muted" accessibilityLiveRegion="polite">{tr('gaming.gdir.count', { count: d.total })}</Text>
              {d.items.length ? d.items.map((g) => <GuildRow key={g.slug} g={g} />) : <Empty text={tr('gaming.gdir.none')} />}
              {d.pages > 1 ? (
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: t.space[2] }}>
                  <View style={{ flex: 1 }}>{page > 1 ? <Button label={tr('gaming.ui.previous')} variant="secondary" onPress={() => setPage(page - 1)} /> : null}</View>
                  <Text variant="caption" tone="muted">{tr('gaming.ui.page', { page, pages: d.pages })}</Text>
                  <View style={{ flex: 1 }}>{page < d.pages ? <Button label={tr('gaming.ui.next')} variant="secondary" onPress={() => setPage(page + 1)} /> : null}</View>
                </View>
              ) : null}
            </>
          );
        }}
      </Loading>

      <PickSheet visible={sheet === 'game'} title={tr('gaming.gdir.game')} value={f.game ?? ''} onClose={() => setSheet(null)} onPick={(k) => set({ game: k || undefined, mode: undefined })} items={[{ key: '', label: tr('gaming.gdir.allGames') }, ...guildGames.map((g) => ({ key: g.slug, label: g.name }))]} />
      <PickSheet visible={sheet === 'mode'} title={tr('gaming.gdir.mode')} value={f.mode ?? ''} onClose={() => setSheet(null)} onPick={(k) => set({ mode: k || undefined })} items={[{ key: '', label: tr('gaming.gdir.anyMode') }, ...(selected?.modes ?? []).map((m) => ({ key: m.key, label: m.label }))]} />
      <PickSheet visible={sheet === 'age'} title={tr('gaming.gdir.ageTitle')} value={f.age ?? ''} onClose={() => setSheet(null)} onPick={(k) => set({ age: k || undefined })} items={AGES.map((a) => ({ key: a, label: ageLabel(a) }))} />
      <PickSheet visible={sheet === 'country'} title={tr('gaming.gdir.country')} search={tr('gaming.ui.searchCountry')} value={f.country ?? ''} onClose={() => setSheet(null)} onPick={(k) => set({ country: k || undefined })} items={[{ key: '', label: tr('gaming.gdir.anyCountry') }, ...(countries.data ?? []).map((c) => ({ key: c.id, label: c.name }))]} />
      <PickSheet visible={sheet === 'sort'} title={tr('gaming.gdir.sortBy')} value={f.sort ?? 'ranking'} onClose={() => setSheet(null)} onPick={(k) => set({ sort: k === 'ranking' ? undefined : k })} items={SORTS.map((s) => ({ key: s, label: tr(`gaming.gdir.sort.${s}`) }))} />
      <TextSheet visible={sheet === 'city'} title={tr('gaming.gdir.city')} action={tr('gaming.ui.apply')} onClose={() => setSheet(null)} onSubmit={(c) => { set({ city: c || undefined }); setSheet(null); }} />
      {f.city ? <Button label={tr('gaming.gdir.clearCity', { city: f.city })} variant="ghost" onPress={() => set({ city: undefined })} /> : null}
    </GamingPage>
  );
}

/* --------------------------- Squads, guilds & teams -------------------------- */

const KINDS = ['', 'GUILD', 'SQUAD', 'TEAM'] as const;

export function GroupsScreen() {
  const { t: tr } = useTranslation();
  const [kind, setKind] = useState<(typeof KINDS)[number]>('');
  const [text, setText] = useState('');
  const q = useDebounced(text.trim(), 300);
  const list = useGroups(kind, q);
  return (
    <GamingPage title={tr('gaming.groups.title')} testID="gaming-groups" refresh={list.refetch}>
      <Text tone="muted">{tr('gaming.groups.intro')}</Text>
      <SearchBox value={text} onChange={setText} placeholder={tr('gaming.groups.search')} />
      <ChipRow label={tr('gaming.groups.kind')} value={kind} onChange={setKind} items={KINDS.map((k) => [k, tr(`gaming.groups.kinds.${k || 'all'}`)] as [(typeof KINDS)[number], string])} />
      <Loading query={list}>
        {() =>
          list.data!.length ? (
            list.data!.map((g) => (
              <ListRow
                key={g.slug}
                onPress={() => go(paths.group(g.slug))}
                testID={`gaming-group-${g.slug}`}
                title={g.name}
                sub={[tr(`gaming.groups.kinds.${g.kind}One`), g.guild?.name, tr('gaming.members', { count: g.members }), g.kind === 'GUILD' ? tr('gaming.groups.squads', { count: g.squads }) : null, g.game, g.privacy === 'INVITE' ? tr('gaming.group.inviteOnly') : null].filter(Boolean).join(' · ')}
                left={<Avatar name={g.name} size={44} />}
              />
            ))
          ) : (
            <Empty text={tr('gaming.groups.none')} />
          )
        }
      </Loading>
    </GamingPage>
  );
}

/* ------------------------------- Guild / group ------------------------------- */

const PERMS = ['REQUESTS', 'MEMBERS', 'COMPETITIONS', 'INVITE'] as const;

/** One guild, squad or team: join or apply, chat, recruit, requests, competitions, members and settings, as the website allows. */
export function GroupScreen({ slug, invite: inviteParam }: { slug: string; invite?: string }) {
  const t = useTheme();
  const { t: tr, i18n } = useTranslation();
  const { status } = useSession();
  const qc = useQueryClient();
  const query = useGroup(slug);
  const invite = inviteParam ? inviteParam.slice(0, 40) : null;
  const { busy, note, setNote, run } = useAction();
  const [settings, setSettings] = useState(false);
  const signedIn = status === 'signedIn';
  const reload = () => qc.invalidateQueries({ queryKey: groupKey(slug) });

  const join = async (confirmTransfer = false): Promise<void> => {
    const r = await run(() => client.post<{ status: string; joined?: boolean; chatId?: string | null }>(`/gaming/groups/${encodeURIComponent(slug)}/join`, { confirmTransfer, ...(invite ? { invite } : {}) })).catch(() => undefined);
    if (!r) {
      return;
    }
    await reload();
    void qc.invalidateQueries({ queryKey: ['gaming', 'me'] });
    if (r.joined && r.chatId) return go(paths.chat(r.chatId));
    setNote({ text: r.joined ? tr('gaming.group.welcome') : tr('gaming.group.requestSent'), tone: 'info' });
  };
  // A guild move needs the member's say-so; the server explains what happens.
  const joinWithTransfer = async () => {
    try {
      const r = await client.post<{ joined?: boolean; chatId?: string | null }>(`/gaming/groups/${encodeURIComponent(slug)}/join`, { confirmTransfer: false, ...(invite ? { invite } : {}) });
      await reload();
      void qc.invalidateQueries({ queryKey: ['gaming', 'me'] });
      if (r.joined && r.chatId) return go(paths.chat(r.chatId));
      setNote({ text: r.joined ? tr('gaming.group.welcome') : tr('gaming.group.requestSent'), tone: 'info' });
    } catch (e) {
      const code = (e as { code?: string }).code;
      if (code === 'transfer_needed') {
        if (await confirm(`${(e as Error).message}`, tr('gaming.ui.continue'), tr('common.cancel'))) await join(true);
      } else setNote({ text: failMessage(e), tone: 'error' });
    }
  };

  return (
    <GamingPage title={query.data?.group.name ?? tr('gaming.group.title')} testID="gaming-group" refresh={query.refetch}>
      <Loading query={query} empty={<Empty text={tr('gaming.group.missing')} />}>
        {() => {
          const d = query.data!;
          const g = d.group;
          const v = d.viewer;
          const isGuild = g.kind === 'GUILD';
          const state = joinState(g, v, signedIn, invite);
          const founded = g.foundedOn ? new Date(g.foundedOn).toLocaleDateString(i18n.language, { month: 'long', year: 'numeric' }) : null;
          return (
            <>
              <Hero>
                <View style={{ flexDirection: 'row', gap: t.space[3], alignItems: 'center' }}>
                  <Avatar uri={g.logoUrl} name={g.name} size={72} />
                  <View style={{ flex: 1, gap: 4 }}>
                    <Kicker>{[tr(`gaming.groups.kinds.${g.kind}One`), g.game].filter(Boolean).join(' · ')}</Kicker>
                    <HeroText variant="heading" weight="bold">{g.name}</HeroText>
                    {g.verified ? <Badge label={`✓ ${tr('gaming.verified')}`} tone="verified" /> : null}
                  </View>
                </View>
                {g.guild ? (
                  <Pressable onPress={() => go(paths.group(g.guild!.slug))} accessibilityRole="link">
                    <HeroText variant="caption" muted>{tr('gaming.group.inGuild', { guild: g.guild.name })}</HeroText>
                  </Pressable>
                ) : null}
                <HeroText variant="caption" muted>
                  {[g.verified && g.gameGuildId ? `${g.guildIdLabel}: ${g.gameGuildId}` : null, tr('gaming.members', { count: g.memberCount }), founded ? tr('gaming.group.since', { date: founded }) : null, [g.city, g.country].filter(Boolean).join(', ') || null, g.verified ? (g.recruiting ? tr('gaming.recruiting') : tr('gaming.group.notRecruiting')) : null].filter(Boolean).join(' · ')}
                </HeroText>
                {g.modes.length ? (
                  <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>{g.modes.map((m) => <Badge key={m.key} label={m.label} />)}</View>
                ) : null}
                {g.description ? <HeroText>{g.description}</HeroText> : null}
                {g.verified ? <HeroText variant="label" weight="semibold">{tr('gaming.group.record', { w: g.record.wins, d: g.record.draws, l: g.record.losses })}</HeroText> : null}
              </Hero>

              <View style={{ gap: t.space[2] }}>
                {state === 'signIn' ? <SignInNote text={invite ? tr('gaming.group.invitedSignIn', { name: g.name }) : tr('gaming.group.signInToJoin')} /> : null}
                {state === 'member' ? (
                  <>
                    <Button label={tr(isGuild ? 'gaming.group.openGuildChat' : 'gaming.group.openTeamChat')} onPress={() => (v?.conversationId ? go(paths.chat(v.conversationId)) : go('/chats'))} testID="gaming-group-chat" />
                    <Text variant="caption" tone="muted" center>{tr('gaming.group.you', { role: v?.roleLabel ?? '' })}</Text>
                    {v?.role !== 'OWNER' ? (
                      <Button
                        label={tr('gaming.group.leave')}
                        variant="ghost"
                        disabled={busy}
                        onPress={async () => (await confirm(tr('gaming.group.leaveAsk', { name: g.name }), tr('gaming.group.leave'), tr('common.cancel'), true)) && run(() => client.post(`/gaming/groups/${encodeURIComponent(slug)}/leave`), tr('gaming.group.left')).then(reload)}
                      />
                    ) : null}
                  </>
                ) : null}
                {state === 'acceptInvite' || state === 'inviteLink' ? <Button label={tr(state === 'acceptInvite' ? 'gaming.group.acceptInvite' : 'gaming.group.joinWithLink')} loading={busy} onPress={() => void joinWithTransfer()} testID="gaming-group-join" /> : null}
                {state === 'pending' ? (
                  <Card>
                    <Text>{tr(isGuild ? 'gaming.group.pendingLeader' : 'gaming.group.pendingOwner')}</Text>
                    <Button label={tr('gaming.group.withdraw')} variant="secondary" disabled={busy} onPress={() => run(() => client.post(`/gaming/groups/${encodeURIComponent(slug)}/leave`), tr('gaming.group.withdrawn')).then(reload)} />
                  </Card>
                ) : null}
                {state === 'join' || state === 'apply' || state === 'notRecruiting' ? (
                  <Button label={tr(`gaming.group.${state}`)} disabled={state === 'notRecruiting'} loading={busy} onPress={() => void joinWithTransfer()} testID="gaming-group-join" />
                ) : null}
                {state === 'inviteOnly' ? <Text tone="muted" center>{tr('gaming.group.inviteOnly')}</Text> : null}
                {g.gameSlug ? <Button label={tr('gaming.group.gameHub', { game: g.game ?? '' })} variant="secondary" onPress={() => go(paths.game(g.gameSlug!))} /> : null}
              </View>

              <ActionNote note={note} />

              {v?.canInvite ? <RecruitPanel d={d} onChange={reload} /> : null}

              {d.requests.length > 0 ? (
                <Card>
                  <Text variant="heading">{tr('gaming.group.requests')}</Text>
                  {d.requests.map((r) => (
                    <View key={r.userId} style={{ flexDirection: 'row', alignItems: 'center', gap: t.space[2] }}>
                      <Text weight="semibold" style={{ flex: 1 }}>{r.name}</Text>
                      <Pill label={tr('gaming.group.accept')} on onPress={() => void run(() => client.post(`/gaming/groups/${encodeURIComponent(slug)}/members/${r.userId}`, { action: 'approve' }), tr('gaming.group.isIn', { name: r.name })).then(reload)} />
                      <Pill label={tr('gaming.group.decline')} on={false} onPress={() => void run(() => client.post(`/gaming/groups/${encodeURIComponent(slug)}/members/${r.userId}`, { action: 'decline' })).then(reload)} />
                    </View>
                  ))}
                </Card>
              ) : null}

              {v?.canCompete && g.verified ? <ChallengePanel slug={slug} gameName={g.game} modes={g.gameModes} /> : null}

              {signedIn && d.members.length > 0 ? <MembersPanel d={d} busy={busy} run={run} reload={reload} /> : null}

              {isGuild && g.squads.length > 0 ? (
                <View style={{ gap: t.space[2] }}>
                  <Text variant="heading">{tr('gaming.group.squads')}</Text>
                  {g.squads.map((s) => <ListRow key={s.slug} title={s.name} onPress={() => go(paths.group(s.slug))} />)}
                </View>
              ) : null}

              {v?.isLeader ? <Button label={tr(isGuild ? 'gaming.group.guildSettings' : 'gaming.group.settings')} variant="secondary" onPress={() => setSettings(true)} testID="gaming-group-settings" /> : null}

              {d.history.length > 0 ? (
                <Card>
                  <Text variant="heading">{tr('gaming.group.history')}</Text>
                  {d.history.map((h, i) => (
                    <View key={i} style={{ flexDirection: 'row', gap: t.space[2], justifyContent: 'space-between' }}>
                      <Text variant="caption" style={{ flex: 1 }}>
                        {`${h.member} ${tr(`gaming.group.action.${h.action}`, { defaultValue: h.action.toLowerCase() })}${h.by && h.by !== h.member ? ` (${tr('gaming.group.by', { name: h.by })})` : ''}`}
                      </Text>
                      <Text variant="caption" tone="muted">{new Date(h.at).toLocaleDateString(i18n.language)}</Text>
                    </View>
                  ))}
                </Card>
              ) : null}

              {v?.isLeader ? <SettingsSheet visible={settings} d={d} onClose={() => setSettings(false)} onSaved={(m) => { setSettings(false); setNote({ text: m, tone: 'info' }); void reload(); }} /> : null}
            </>
          );
        }}
      </Loading>
    </GamingPage>
  );
}

type Run = ReturnType<typeof useAction>['run'];

function MembersPanel({ d, busy, run, reload }: { d: GroupDetail; busy: boolean; run: Run; reload: () => Promise<unknown> }) {
  const t = useTheme();
  const { t: tr } = useTranslation();
  const g = d.group;
  const v = d.viewer;
  const isGuild = g.kind === 'GUILD';
  const elder = tr(isGuild ? 'gaming.group.elder' : 'gaming.group.captain');
  const post = (userId: string, body: object, done?: string) => run(() => client.post(`/gaming/groups/${encodeURIComponent(g.slug)}/members/${userId}`, body), done).then(reload);

  const manage = (m: GroupDetail['members'][number]) => {
    const options: { text: string; style?: 'destructive' | 'cancel'; onPress?: () => void }[] = [];
    if (v?.isLeader) {
      options.push({ text: m.role === 'CAPTAIN' ? tr('gaming.group.makeMember') : tr('gaming.group.makeElder', { role: elder }), onPress: () => void post(m.userId, { action: m.role === 'CAPTAIN' ? 'member' : 'captain' }) });
      options.push({
        text: tr('gaming.group.handOver'),
        onPress: async () => {
          if (await confirm(tr('gaming.group.handOverAsk', { name: g.name, member: m.name, role: elder }), tr('gaming.group.handOver'), tr('common.cancel'))) void run(() => client.post(`/gaming/groups/${encodeURIComponent(g.slug)}/leader`, { userId: m.userId }), tr('gaming.group.handedOver')).then(reload);
        },
      });
    }
    if (v?.isLeader || (v?.canMembers && m.role === 'MEMBER'))
      options.push({
        text: tr('gaming.group.remove'),
        style: 'destructive',
        onPress: async () => {
          if (await confirm(tr('gaming.group.removeAsk', { name: m.name }), tr('gaming.group.remove'), tr('common.cancel'), true)) void post(m.userId, { action: 'remove' }, tr('gaming.group.removed', { name: m.name }));
        },
      });
    options.push({ text: tr('common.cancel'), style: 'cancel' });
    Alert.alert(m.name, m.roleLabel, options);
  };

  return (
    <Card>
      <Text variant="heading">{tr('gaming.group.members')}</Text>
      {d.members.map((m) => {
        const canManage = m.role !== 'OWNER' && (v?.isLeader || v?.canMembers) && !busy;
        return (
          <View key={m.userId} style={{ gap: 6, paddingVertical: 4, borderBottomWidth: 1, borderBottomColor: t.colors.border }}>
            <Pressable disabled={!canManage} onPress={() => manage(m)} accessibilityRole={canManage ? 'button' : undefined} style={{ flexDirection: 'row', alignItems: 'center', gap: t.space[3], minHeight: 44 }}>
              <Avatar uri={m.avatarUrl} name={m.name} size={36} />
              <Text weight="semibold" style={{ flex: 1 }} numberOfLines={1}>{m.name}</Text>
              <Badge label={`${m.role === 'OWNER' ? '👑 ' : ''}${m.roleLabel}`} tone={m.role === 'OWNER' ? 'gold' : 'plain'} />
              {canManage ? <Ionicons name="ellipsis-horizontal" size={18} color={t.colors.textMuted} /> : null}
            </Pressable>
            {v?.isLeader && m.role === 'CAPTAIN' && g.verified ? (
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
                {PERMS.map((p) => {
                  const on = m.permissions?.includes(p) ?? false;
                  return (
                    <Pill
                      key={p}
                      label={tr(`gaming.group.perm.${p}`)}
                      on={on}
                      onPress={() => void post(m.userId, { action: 'permissions', permissions: on ? (m.permissions ?? []).filter((x) => x !== p) : [...(m.permissions ?? []), p] }, tr('gaming.group.permsSaved'))}
                    />
                  );
                })}
              </View>
            ) : null}
          </View>
        );
      })}
    </Card>
  );
}

/** Recruit members: the invite link, adding players by name or gaming card, and open invitations. */
function RecruitPanel({ d, onChange }: { d: GroupDetail; onChange: () => Promise<unknown> }) {
  const t = useTheme();
  const { t: tr } = useTranslation();
  const g = d.group;
  const slug = g.slug;
  const [tab, setTab] = useState<'link' | 'add' | 'invited'>('link');
  const [text, setText] = useState('');
  const term = useDebounced(text.trim().replace(/^@/, ''), 300);
  const [statuses, setStatuses] = useState<Record<string, string>>({});
  const { busy, note, setNote, run } = useAction();
  const found = useQuery({
    queryKey: ['gaming', 'find-players', slug, term],
    queryFn: () => client.get<{ items: FoundPlayer[] }>(`/gaming/groups/${encodeURIComponent(slug)}/find-players${qs({ q: term })}`).then((r) => r.items),
    enabled: term.length >= 2,
  });
  const code = d.inviteCode ?? null;
  const url = code ? `${WEBSITE_URL}/experiences/gaming/groups/${slug}?invite=${code}` : null;
  const invited = d.invited ?? [];
  const isGuild = g.kind === 'GUILD';
  const linkAction = (action: 'create' | 'reset' | 'off', done: string) => run(() => client.post(`/gaming/groups/${encodeURIComponent(slug)}/invite-link`, { action }), done).then(onChange);
  const add = async (body: { userId?: string; username?: string }) => {
    const r = await run(() => client.post<{ status: string; name: string }>(`/gaming/groups/${encodeURIComponent(slug)}/invite`, body), (x) => (x.status === 'ACTIVE' ? tr('gaming.recruit.already', { name: x.name }) : tr('gaming.recruit.invitedNote', { name: x.name })));
    if (r && body.userId) setStatuses((s) => ({ ...s, [body.userId!]: r.status }));
    void onChange();
  };

  return (
    <Card>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: t.space[2] }}>
        <View style={{ flex: 1 }}>
          <Kicker>{tr('gaming.recruit.kicker')}</Kicker>
          <Text variant="heading">{tr(isGuild ? 'gaming.recruit.growGuild' : 'gaming.recruit.growTeam')}</Text>
        </View>
        {d.viewer?.isLeader && g.verified ? (
          <Pill label={g.recruiting ? `● ${tr('gaming.recruiting')}` : tr('gaming.group.notRecruiting')} on={g.recruiting} onPress={() => void run(() => client.post(`/gaming/groups/${encodeURIComponent(slug)}/settings`, { recruiting: !g.recruiting }), g.recruiting ? tr('gaming.recruit.nowNot') : tr('gaming.recruit.nowOn')).then(onChange)} />
        ) : null}
      </View>
      <Segment label={tr('gaming.recruit.kicker')} value={tab} onChange={setTab} items={[['link', tr('gaming.recruit.link')], ['add', tr('gaming.recruit.add')], ['invited', tr('gaming.recruit.invited', { count: invited.length })]]} />
      {tab === 'link' ? (
        <View style={{ gap: t.space[2] }}>
          <Text variant="label" tone="muted">{tr('gaming.recruit.linkNote', { name: g.name })}</Text>
          {url ? (
            <>
              <View style={{ borderRadius: 12, borderWidth: 1, borderColor: t.colors.highlight, padding: t.space[2] }}>
                <Text variant="caption" numberOfLines={1} selectable>{url}</Text>
              </View>
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: t.space[2] }}>
                <Pill label={tr('gaming.recruit.copy')} on onPress={() => void Clipboard.setStringAsync(url).then(() => setNote({ text: tr('gaming.recruit.copied'), tone: 'info' }))} />
                <Pill label={tr('common.share')} on={false} onPress={() => void Share.share({ message: tr('gaming.recruit.shareText', { name: g.name, url }) }).catch(() => undefined)} />
                <Pill label={tr('gaming.recruit.newLink')} on={false} onPress={async () => (await confirm(tr('gaming.recruit.newLinkAsk'), tr('gaming.recruit.newLink'), tr('common.cancel'))) && void linkAction('reset', tr('gaming.recruit.newReady'))} />
                <Pill label={tr('gaming.recruit.turnOff')} on={false} onPress={() => void linkAction('off', tr('gaming.recruit.off'))} />
              </View>
            </>
          ) : (
            <Button label={tr('gaming.recruit.create')} loading={busy} onPress={() => void linkAction('create', tr('gaming.recruit.ready'))} />
          )}
        </View>
      ) : null}
      {tab === 'add' ? (
        <View style={{ gap: t.space[2] }}>
          <SearchBox value={text} onChange={setText} placeholder={tr('gaming.recruit.findPlaceholder')} onSubmit={() => term.length >= 2 && void add({ username: term.toLowerCase() })} />
          {term.length < 2 ? (
            <Text variant="caption" tone="muted">{tr('gaming.recruit.findHint')}</Text>
          ) : (found.data ?? []).length === 0 && !found.isFetching ? (
            <View style={{ gap: t.space[2] }}>
              <Text variant="caption" tone="muted">{tr('gaming.recruit.noneFound')}</Text>
              <Button label={tr('gaming.recruit.inviteUsername', { username: term.toLowerCase() })} variant="secondary" onPress={() => void add({ username: term.toLowerCase() })} />
            </View>
          ) : (
            (found.data ?? []).map((p) => {
              const st = statuses[p.userId] ?? p.status;
              return (
                <View key={p.userId} style={{ flexDirection: 'row', alignItems: 'center', gap: t.space[3] }}>
                  <Avatar uri={p.avatarUrl} name={p.name} size={36} />
                  <View style={{ flex: 1 }}>
                    <Text weight="semibold" numberOfLines={1}>{p.name}</Text>
                    {p.card ? <Text variant="caption" tone="muted" numberOfLines={1}>{p.card}</Text> : null}
                  </View>
                  {st === 'ACTIVE' ? <Badge label={tr('gaming.recruit.member')} /> : st === 'INVITED' ? <Badge label={tr('gaming.recruit.invitedBadge')} /> : <Pill label={tr('gaming.recruit.addOne')} on onPress={() => void add({ userId: p.userId })} />}
                </View>
              );
            })
          )}
        </View>
      ) : null}
      {tab === 'invited' ? (
        invited.length === 0 ? (
          <Text tone="muted">{tr('gaming.recruit.noInvites')}</Text>
        ) : (
          invited.map((p) => (
            <View key={p.userId} style={{ flexDirection: 'row', alignItems: 'center', gap: t.space[3] }}>
              <Avatar uri={p.avatarUrl} name={p.name} size={32} />
              <Text style={{ flex: 1 }} numberOfLines={1}>{p.name}</Text>
              <Text variant="caption" tone="muted">{tr('gaming.recruit.waiting')}</Text>
              <Pill label={tr('common.cancel')} on={false} onPress={() => void run(() => client.post(`/gaming/groups/${encodeURIComponent(slug)}/members/${p.userId}`, { action: 'uninvite' }), tr('gaming.recruit.cancelled')).then(onChange)} />
            </View>
          ))
        )
      ) : null}
      <ActionNote note={note} />
    </Card>
  );
}

/** Challenge another verified guild of the same game; then both sides pick players and agree the time. */
function ChallengePanel({ slug, gameName, modes }: { slug: string; gameName: string | null; modes: { key: string; label: string }[] }) {
  const t = useTheme();
  const { t: tr } = useTranslation();
  const mine = useMyMatches();
  const matches = (mine.data ?? []).filter((m) => m.kind === 'GUILD' && (m.home?.slug === slug || m.away?.slug === slug)).slice(0, 6);
  const [text, setText] = useState('');
  const term = useDebounced(text.trim(), 300);
  const [target, setTarget] = useState<{ slug: string; name: string } | null>(null);
  const [mode, setMode] = useState(modes[0]?.key ?? '');
  const [day, setDay] = useState('');
  const [time, setTime] = useState('');
  const [message, setMessage] = useState('');
  const { busy, note, run } = useAction();
  const results = useQuery({
    queryKey: ['gaming', 'guild-search', term],
    queryFn: () => client.get<{ items: { slug: string; name: string; logoUrl: string | null; game: { name: string } | null }[] }>(`/public/gaming/guilds${qs({ q: term })}`).then((r) => r.items),
    enabled: term.length >= 2,
  });
  const shown = (results.data ?? []).filter((x) => x.slug !== slug && (!gameName || x.game?.name === gameName));

  return (
    <Card>
      <Text variant="heading">{tr('gaming.challenge.title')}</Text>
      {matches.map((m) => <MatchCard key={m.id} m={m} />)}
      <Text variant="label" tone="muted">{tr('gaming.challenge.intro', { game: gameName ?? '' })}</Text>
      {!target ? (
        <>
          <SearchBox value={text} onChange={setText} placeholder={tr('gaming.challenge.search')} />
          {shown.map((r) => <ListRow key={r.slug} title={r.name} left={<Avatar uri={r.logoUrl} name={r.name} size={32} />} onPress={() => setTarget(r)} />)}
        </>
      ) : (
        <View style={{ gap: t.space[3] }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: t.space[2] }}>
            <Text style={{ flex: 1 }}>{tr('gaming.challenge.target', { name: target.name })}</Text>
            <Pill label={tr('gaming.challenge.change')} on={false} onPress={() => setTarget(null)} />
          </View>
          {modes.length ? <Pills items={modes.map((m) => [m.key, m.label] as [string, string])} value={mode} onChange={setMode} /> : null}
          <Text variant="label" weight="semibold">{tr('gaming.challenge.proposedTime')}</Text>
          <WhenPicker day={day} time={time} onDay={setDay} onTime={setTime} />
          <Input value={message} onChangeText={setMessage} maxLength={300} placeholder={tr('gaming.challenge.message')} />
          <Button
            label={`⚔️ ${tr('gaming.challenge.send')}`}
            loading={busy}
            onPress={async () => {
              const r = await run(() => client.post<{ id: string }>('/gaming/challenges', { kind: 'GUILD', homeGuild: slug, awayGuild: target.slug, mode, proposedAt: localIso(day, time), message }));
              if (r) go(paths.match(r.id));
            }}
          />
        </View>
      )}
      <ActionNote note={note} />
    </Card>
  );
}

function SettingsSheet({ visible, d, onClose, onSaved }: { visible: boolean; d: GroupDetail; onClose: () => void; onSaved: (msg: string) => void }) {
  const { t: tr } = useTranslation();
  const g = d.group;
  const [form, setForm] = useState({ description: g.description ?? '', recruiting: g.recruiting, joinMode: g.joinMode, privacy: g.privacy, modes: g.modes.map((m) => m.key), logoUrl: g.logoUrl ?? '' });
  const { busy, note, run } = useAction();
  return (
    <Sheet
      visible={visible}
      title={tr(g.kind === 'GUILD' ? 'gaming.group.guildSettings' : 'gaming.group.settings')}
      onClose={onClose}
      footer={<Button label={tr('gaming.group.saveSettings')} loading={busy} onPress={async () => { const ok = await run(() => client.post(`/gaming/groups/${encodeURIComponent(g.slug)}/settings`, form).then(() => true)); if (ok) onSaved(tr('gaming.group.saved')); }} />}
    >
      <Field label={tr('gaming.group.about')}>
        <Input value={form.description} onChangeText={(s) => setForm({ ...form, description: s })} multiline maxLength={1000} />
      </Field>
      <Field label={tr('gaming.group.whoCanJoin')}>
        <RadioCard title={tr('gaming.group.privacyPublic')} body={tr('gaming.group.privacyPublicNote')} on={form.privacy === 'PUBLIC'} onPress={() => setForm({ ...form, privacy: 'PUBLIC' })} />
        <RadioCard title={tr('gaming.group.privacyInvite')} body={tr('gaming.group.privacyInviteNote')} on={form.privacy === 'INVITE'} onPress={() => setForm({ ...form, privacy: 'INVITE' })} />
      </Field>
      <Field label={tr('gaming.group.whenJoin')}>
        <RadioCard title={tr('gaming.group.instant')} body={tr('gaming.group.instantNote')} on={form.joinMode === 'INSTANT'} onPress={() => setForm({ ...form, joinMode: 'INSTANT' })} />
        <RadioCard title={tr('gaming.group.approval')} body={tr('gaming.group.approvalNote')} on={form.joinMode === 'APPROVAL'} onPress={() => setForm({ ...form, joinMode: 'APPROVAL' })} />
      </Field>
      {g.verified ? <ToggleRow label={tr('gaming.group.recruitingToggle')} value={form.recruiting} onChange={(v) => setForm({ ...form, recruiting: v })} /> : null}
      {g.gameModes.length ? (
        <Field label={tr('gaming.group.modes')}>
          <Pills items={g.gameModes.map((m) => [m.key, m.label] as [string, string])} value={form.modes} onChange={(k) => setForm({ ...form, modes: form.modes.includes(k) ? form.modes.filter((x) => x !== k) : [...form.modes, k] })} />
        </Field>
      ) : null}
      <UploadButton kind="GAMING_CARD" label={form.logoUrl ? tr('gaming.group.replaceLogo') : tr('gaming.group.uploadLogo')} onDone={(f) => setForm((v) => ({ ...v, logoUrl: f.url ?? '' }))} />
      {form.logoUrl ? <Avatar uri={form.logoUrl} name={g.name} size={64} /> : null}
      <ActionNote note={note} />
    </Sheet>
  );
}

/* ----------------------------- Guild registration ---------------------------- */

type Evidence = { assetId: string; format: string; name: string; kind: 'GUILD' | 'PROFILE' | 'OTHER' };
type Invitee = { username: string; name: string | null; found: boolean | null };
const MONTHS = Array.from({ length: 12 }, (_, i) => i + 1);

/** Register an existing in-game guild in four short steps; the gaming team approves it. */
export function GuildRegisterScreen({ gameId }: { gameId?: string }) {
  const t = useTheme();
  const { t: tr, i18n } = useTranslation();
  const { status } = useSession();
  const qc = useQueryClient();
  const games = useHubGames();
  const guildGames = (games.data ?? []).filter((g) => g.supportsGuilds);
  const [step, setStep] = useState(1);
  const [form, setForm] = useState({ gameId: gameId ?? '', guildName: '', gameGuildId: '', applicantPlayerId: '', applicantUsername: '', applicantRole: 'LEADER' as 'LEADER' | 'ELDER', country: '', city: '', modes: [] as string[], foundedOn: '', logoUrl: '', note: '' });
  const [evidence, setEvidence] = useState<Evidence[]>([]);
  const [members, setMembers] = useState<Invitee[]>([]);
  const [memberText, setMemberText] = useState('');
  const [sheet, setSheet] = useState<null | 'country' | 'year' | 'month'>(null);
  const [done, setDone] = useState(false);
  const { busy, note, run } = useAction();
  const game = guildGames.find((g) => g.id === form.gameId);
  const set = <K extends keyof typeof form>(k: K, v: (typeof form)[K]) => setForm((f) => ({ ...f, [k]: v }));
  const year = form.foundedOn ? Number(form.foundedOn.slice(0, 4)) : null;
  const month = form.foundedOn ? Number(form.foundedOn.slice(5, 7)) : null;
  const thisYear = new Date().getFullYear();

  const addMembers = (raw: string) => {
    const fresh = parseUsernames(raw, members.map((m) => m.username));
    if (!fresh.length) return;
    setMembers((list) => [...list, ...fresh.map((username) => ({ username, name: null, found: null }))]);
    setMemberText('');
    for (const username of fresh) {
      client
        .get<{ name?: string; displayName?: string }>(`/public/u/${encodeURIComponent(username)}`)
        .then((p) => setMembers((list) => list.map((m) => (m.username === username ? { ...m, found: true, name: p.displayName ?? p.name ?? null } : m))))
        .catch(() => setMembers((list) => list.map((m) => (m.username === username ? { ...m, found: false } : m))));
    }
  };

  if (status !== 'signedIn') return <GamingPage title={tr('gaming.register.title')} testID="gaming-register"><SignInNote text={tr('gaming.register.signIn')} /></GamingPage>;
  if (done)
    return (
      <GamingPage title={tr('gaming.register.title')} testID="gaming-register">
        <Hero>
          <HeroText variant="heading" weight="bold">{tr('gaming.register.sent')}</HeroText>
          <HeroText muted>{tr('gaming.register.sentNote')}</HeroText>
        </Hero>
        <Button label={tr('gaming.register.myApplications')} onPress={() => go(paths.me({ tab: 'guilds' }))} />
        <Button label={tr('gaming.gdir.title')} variant="secondary" onPress={() => go(paths.guilds())} />
      </GamingPage>
    );

  const step1 = guildDetailsOk(form);
  const step2 = guildEvidenceOk(evidence);
  const submit = async () => {
    const r = await run(() =>
      client.post('/gaming/guild-applications', {
        ...form,
        countryCode: COUNTRIES.find((c) => c.name === form.country)?.code ?? '',
        evidence,
        inviteUsernames: members.filter((m) => m.found !== false).map((m) => m.username),
      }).then(() => true),
    );
    if (r) {
      void qc.invalidateQueries({ queryKey: ['gaming', 'my-applications'] });
      setDone(true);
    }
  };

  return (
    <GamingPage title={tr('gaming.register.title')} testID="gaming-register">
      <Steps step={step} labels={[tr('gaming.register.steps.details'), tr('gaming.register.steps.verify'), tr('gaming.register.steps.members'), tr('gaming.register.steps.review')]} />
      {step === 1 ? (
        <View style={{ gap: t.space[4] }}>
          <Notice text={tr('gaming.register.who')} />
          <Field label={tr('gaming.register.game')}>
            {games.isPending ? <Text tone="muted">{tr('common.loading')}</Text> : <Pills items={guildGames.map((g) => [g.id, g.name] as [string, string])} value={form.gameId} onChange={(k) => setForm((f) => ({ ...f, gameId: k, modes: [] }))} testPrefix="gaming-register-game" />}
          </Field>
          <Field label={tr('gaming.register.guildName')}>
            <Input value={form.guildName} onChangeText={(s) => set('guildName', s)} maxLength={60} testID="gaming-register-name" />
          </Field>
          <Field label={tr('gaming.register.guildId', { label: game?.guildIdLabel ?? tr('gaming.register.guildIdDefault') })}>
            <Input value={form.gameGuildId} onChangeText={(s) => set('gameGuildId', s)} maxLength={40} autoCapitalize="none" testID="gaming-register-guildid" />
          </Field>
          <Field label={tr('gaming.register.yourId', { label: game?.playerIdLabel ?? tr('gaming.register.playerIdDefault') })}>
            <Input value={form.applicantPlayerId} onChangeText={(s) => set('applicantPlayerId', s)} maxLength={40} autoCapitalize="none" testID="gaming-register-playerid" />
          </Field>
          <Field label={tr('gaming.register.yourName')}>
            <Input value={form.applicantUsername} onChangeText={(s) => set('applicantUsername', s)} maxLength={40} />
          </Field>
          <Field label={tr('gaming.register.role')}>
            <RadioCard title={tr('gaming.register.leader')} body={tr('gaming.register.leaderNote')} on={form.applicantRole === 'LEADER'} onPress={() => set('applicantRole', 'LEADER')} />
            <RadioCard title={tr('gaming.register.elder')} body={tr('gaming.register.elderNote')} on={form.applicantRole === 'ELDER'} onPress={() => set('applicantRole', 'ELDER')} />
          </Field>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: t.space[2] }}>
            <FilterChip label={tr('gaming.register.country')} value={form.country || undefined} onPress={() => setSheet('country')} />
            <FilterChip label={tr('gaming.register.foundedYear')} value={year ? String(year) : undefined} onPress={() => setSheet('year')} />
            <FilterChip label={tr('gaming.register.foundedMonth')} value={month ? new Date(2000, month - 1, 1).toLocaleDateString(i18n.language, { month: 'long' }) : undefined} onPress={() => setSheet('month')} />
          </View>
          <Field label={tr('gaming.register.city')}>
            <Input value={form.city} onChangeText={(s) => set('city', s)} maxLength={80} />
          </Field>
          {game?.modes.length ? (
            <Field label={tr('gaming.group.modes')}>
              <Pills items={game.modes.map((m) => [m.key, m.label] as [string, string])} value={form.modes} onChange={(k) => set('modes', form.modes.includes(k) ? form.modes.filter((x) => x !== k) : [...form.modes, k])} />
            </Field>
          ) : null}
          <UploadButton kind="GAMING_CARD" label={form.logoUrl ? tr('gaming.register.replaceLogo') : tr('gaming.register.uploadLogo')} onDone={(f) => set('logoUrl', f.url ?? '')} />
          {form.logoUrl ? <Avatar uri={form.logoUrl} name={form.guildName || '?'} size={56} /> : null}
          <Button label={tr('gaming.ui.next')} disabled={!step1} onPress={() => setStep(2)} testID="gaming-register-next1" />
        </View>
      ) : null}

      {step === 2 ? (
        <View style={{ gap: t.space[4] }}>
          <Text variant="heading">{tr('gaming.register.shots')}</Text>
          <Text tone="muted">{tr('gaming.register.shotsPrivate')}</Text>
          {(['GUILD', 'PROFILE', 'OTHER'] as const).map((kind) => (
            <Card key={kind}>
              <Text weight="semibold">{tr(`gaming.register.shot.${kind}`)}</Text>
              <Text variant="caption" tone="muted">{tr(`gaming.register.shot.${kind}Hint`)}</Text>
              <UploadButton kind="GAMING_EVIDENCE" label={tr('gaming.register.upload')} onDone={(f: PickedFile) => setEvidence((list) => [...list, { assetId: f.assetId, format: f.format, name: f.name.slice(0, 120), kind }])} />
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
                {evidence.filter((e) => e.kind === kind).map((e) => <Pill key={e.assetId} label={`✓ ${e.name.slice(0, 24)}  ✕`} on onPress={() => setEvidence((list) => list.filter((x) => x.assetId !== e.assetId))} />)}
              </View>
            </Card>
          ))}
          <View style={{ flexDirection: 'row', gap: t.space[2] }}>
            <View style={{ flex: 1 }}><Button label={tr('gaming.ui.back')} variant="secondary" onPress={() => setStep(1)} /></View>
            <View style={{ flex: 1 }}><Button label={tr('gaming.ui.next')} disabled={!step2} onPress={() => setStep(3)} /></View>
          </View>
        </View>
      ) : null}

      {step === 3 ? (
        <View style={{ gap: t.space[4] }}>
          <Text variant="heading">{tr('gaming.register.membersTitle')}</Text>
          <Text tone="muted">{tr('gaming.register.membersNote')}</Text>
          <View style={{ flexDirection: 'row', gap: t.space[2], alignItems: 'center' }}>
            <View style={{ flex: 1 }}>
              <Input value={memberText} onChangeText={(s) => (/[\s,;]/.test(s.trim()) ? addMembers(s) : setMemberText(s))} onSubmitEditing={() => addMembers(memberText)} placeholder={tr('gaming.register.memberPlaceholder')} autoCapitalize="none" autoCorrect={false} />
            </View>
            <IconButton icon="add" label={tr('gaming.register.addMember')} onPress={() => addMembers(memberText)} />
          </View>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
            {members.map((m) => (
              <Pill
                key={m.username}
                on={!!m.found}
                label={`@${m.username} · ${m.found === null ? '…' : m.found ? `✓ ${m.name ?? ''}` : tr('gaming.register.notOnEnhakkore')}  ✕`}
                onPress={() => setMembers((list) => list.filter((x) => x.username !== m.username))}
              />
            ))}
          </View>
          {members.some((m) => m.found === false) ? <Text variant="caption" tone="muted">{tr('gaming.register.notFoundNote')}</Text> : null}
          <View style={{ flexDirection: 'row', gap: t.space[2] }}>
            <View style={{ flex: 1 }}><Button label={tr('gaming.ui.back')} variant="secondary" onPress={() => setStep(2)} /></View>
            <View style={{ flex: 1 }}><Button label={members.length ? tr('gaming.ui.next') : tr('gaming.register.skip')} onPress={() => setStep(4)} /></View>
          </View>
        </View>
      ) : null}

      {step === 4 ? (
        <View style={{ gap: t.space[4] }}>
          <Text variant="heading">{tr('gaming.register.review')}</Text>
          <Card>
            {(
              [
                [tr('gaming.register.game'), game?.name],
                [tr('gaming.register.guildName'), form.guildName],
                [game?.guildIdLabel ?? tr('gaming.register.guildIdDefault'), form.gameGuildId],
                [tr('gaming.register.role'), form.applicantRole === 'LEADER' ? tr('gaming.register.leader') : tr('gaming.register.elder')],
                [tr('gaming.register.yourIdShort'), form.applicantPlayerId],
                [tr('gaming.register.country'), [form.city, form.country].filter(Boolean).join(', ') || '—'],
                [tr('gaming.group.modes'), form.modes.map((k) => game?.modes.find((m) => m.key === k)?.label ?? k).join(', ') || '—'],
                [tr('gaming.register.screenshots'), String(evidence.length)],
                [tr('gaming.register.toInvite'), String(members.filter((m) => m.found !== false).length)],
              ] as [string, string | undefined][]
            ).map(([k, v]) => (
              <View key={k} style={{ flexDirection: 'row', justifyContent: 'space-between', gap: t.space[2] }}>
                <Text tone="muted">{k}</Text>
                <Text weight="semibold" style={{ flexShrink: 1, textAlign: 'right' }}>{v ?? '—'}</Text>
              </View>
            ))}
          </Card>
          <Field label={tr('gaming.register.note')}>
            <Input value={form.note} onChangeText={(s) => set('note', s)} multiline maxLength={1500} />
          </Field>
          <ActionNote note={note} />
          <View style={{ flexDirection: 'row', gap: t.space[2] }}>
            <View style={{ flex: 1 }}><Button label={tr('gaming.ui.back')} variant="secondary" onPress={() => setStep(3)} /></View>
            <View style={{ flex: 1 }}><Button label={tr('gaming.register.submit')} loading={busy} onPress={() => void submit()} testID="gaming-register-submit" /></View>
          </View>
        </View>
      ) : null}

      <PickSheet visible={sheet === 'country'} title={tr('gaming.register.country')} search={tr('gaming.ui.searchCountry')} value={form.country} onClose={() => setSheet(null)} onPick={(k) => set('country', k)} items={[{ key: '', label: '—' }, ...COUNTRIES.map((c) => ({ key: c.name, label: c.name }))]} />
      <PickSheet visible={sheet === 'year'} title={tr('gaming.register.foundedYear')} value={year ? String(year) : ''} onClose={() => setSheet(null)} onPick={(k) => set('foundedOn', k ? monthValue(Number(k), month ?? 1) : '')} items={[{ key: '', label: '—' }, ...Array.from({ length: 25 }, (_, i) => String(thisYear - i)).map((y) => ({ key: y, label: y }))]} />
      <PickSheet visible={sheet === 'month'} title={tr('gaming.register.foundedMonth')} value={month ? String(month) : ''} onClose={() => setSheet(null)} onPick={(k) => k && set('foundedOn', monthValue(year ?? thisYear, Number(k)))} items={MONTHS.map((m) => ({ key: String(m), label: new Date(2000, m - 1, 1).toLocaleDateString(i18n.language, { month: 'long' }) }))} />
    </GamingPage>
  );
}

