import { GAMING_PLATFORMS, GAMING_SESSION_TYPES } from '@enhakkore/shared';
import { useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { View } from 'react-native';
import { client } from '@/core/api';
import { useSession } from '@/core/session/SessionProvider';
import { Button, Card, Text, useTheme } from '@/ui';
import { Field, Input, Pills, Segment, Sheet, Stepper } from '../host/parts';
import { go, longWhen, openSubjectChat, sessionKey, shortWhen, useGamingSession, useSessions } from './data';
import { localIso, paths } from './logic';
import { Empty } from './parts';
import { ActionNote, Badge, ChipRow, GamingPage, Hero, HeroText, IconButton, Kicker, ListRow, Loading, Notice, SearchBox, SignInNote, WhenPicker, confirm, failMessage, useAction, useDebounced } from './ui';

const MODES = ['', 'ONLINE', 'PHYSICAL'] as const;

/** Casual matches, practice, training and meet-ups — separate from tournaments. */
export function SessionsScreen({ create }: { create?: boolean }) {
  const t = useTheme();
  const { t: tr, i18n } = useTranslation();
  const [mode, setMode] = useState<(typeof MODES)[number]>('');
  const [text, setText] = useState('');
  const game = useDebounced(text.trim(), 300);
  const [creating, setCreating] = useState(!!create);
  const list = useSessions(mode, game);
  return (
    <GamingPage title={tr('gaming.sessions')} testID="gaming-sessions" refresh={list.refetch} right={<IconButton icon="add" label={tr('gaming.session.organise')} onPress={() => setCreating(true)} testID="gaming-sessions-create" />}>
      <Text tone="muted">{tr('gaming.session.intro')}</Text>
      <SearchBox value={text} onChange={setText} placeholder={tr('gaming.session.filterGame')} />
      <ChipRow label={tr('gaming.session.where')} value={mode} onChange={setMode} items={MODES.map((m) => [m, tr(`gaming.session.mode.${m || 'all'}`)] as [(typeof MODES)[number], string])} />
      <Loading query={list}>
        {() =>
          list.data!.length ? (
            <View style={{ gap: t.space[3] }}>
              {list.data!.map((s) => (
                <ListRow
                  key={s.slug}
                  testID={`gaming-session-${s.slug}`}
                  onPress={() => go(paths.session(s.slug))}
                  title={s.title}
                  sub={[
                    `${tr(`gaming.session.type.${s.sessionType}`, { defaultValue: s.sessionType })} · ${tr(`gaming.session.mode.${s.mode}`, { defaultValue: s.mode })}`,
                    `${s.game} · ${s.platform}`,
                    shortWhen(s.startsAt, i18n.language),
                    `${s.spotsLeft > 0 ? tr('gaming.session.left', { count: s.spotsLeft }) : tr('gaming.session.full')}${s.organiser ? ` · ${tr('gaming.session.by', { name: s.organiser })}` : ''}`,
                  ].filter(Boolean).join('\n')}
                />
              ))}
            </View>
          ) : (
            <Empty text={tr('gaming.session.none')} />
          )
        }
      </Loading>
      <Button label={`+ ${tr('gaming.session.organise')}`} variant="secondary" onPress={() => setCreating(true)} />
      {creating ? <CreateSessionSheet onClose={() => setCreating(false)} /> : null}
    </GamingPage>
  );
}

function CreateSessionSheet({ onClose }: { onClose: () => void }) {
  const t = useTheme();
  const { t: tr } = useTranslation();
  const { status } = useSession();
  const qc = useQueryClient();
  const [f, setF] = useState({ title: '', game: '', platform: 'Mobile', mode: 'ONLINE', sessionType: 'CASUAL', capacity: 4 as number | null, location: '', onlinePlatform: '', description: '' });
  const [day, setDay] = useState('');
  const [time, setTime] = useState('');
  const { busy, note, run } = useAction();
  const set = <K extends keyof typeof f>(k: K, v: (typeof f)[K]) => setF((x) => ({ ...x, [k]: v }));
  const ready = f.title.trim().length >= 3 && f.game.trim() && localIso(day, time) && (f.mode !== 'PHYSICAL' || f.location.trim());
  return (
    <Sheet
      visible
      title={tr('gaming.session.organise')}
      onClose={onClose}
      footer={
        status === 'signedIn' ? (
          <Button
            label={tr('gaming.session.publish')}
            loading={busy}
            disabled={!ready}
            onPress={async () => {
              const r = await run(() => client.post<{ slug: string }>('/gaming/sessions', { ...f, capacity: f.capacity ?? 2, startsAt: localIso(day, time) }));
              if (r) {
                void qc.invalidateQueries({ queryKey: ['gaming', 'sessions'] });
                void qc.invalidateQueries({ queryKey: ['gaming', 'my-sessions'] });
                onClose();
                go(paths.session(r.slug));
              }
            }}
            testID="gaming-session-publish"
          />
        ) : undefined
      }
    >
      {status !== 'signedIn' ? (
        <SignInNote text={tr('gaming.session.signInOrganise')} />
      ) : (
        <>
          <Field label={tr('gaming.session.titleField')}>
            <Input value={f.title} onChangeText={(s) => set('title', s)} maxLength={120} testID="gaming-session-title" />
          </Field>
          <Field label={tr('gaming.session.gameField')}>
            <Input value={f.game} onChangeText={(s) => set('game', s)} maxLength={80} />
          </Field>
          <Field label={tr('gaming.session.platform')}>
            <Pills items={GAMING_PLATFORMS.map((p) => [p, tr(`gaming.platform.${p.replace(/\s/g, '')}`, { defaultValue: p })] as [string, string])} value={f.platform} onChange={(k) => set('platform', k)} />
          </Field>
          <Field label={tr('gaming.session.typeField')}>
            <Pills items={GAMING_SESSION_TYPES.map((x) => [x.key, tr(`gaming.session.type.${x.key}`, { defaultValue: x.label })] as [string, string])} value={f.sessionType} onChange={(k) => set('sessionType', k)} />
          </Field>
          <Field label={tr('gaming.session.where')}>
            <Segment label={tr('gaming.session.where')} value={f.mode as 'ONLINE' | 'PHYSICAL'} onChange={(k) => set('mode', k)} items={[['ONLINE', tr('gaming.session.mode.ONLINE')], ['PHYSICAL', tr('gaming.session.mode.PHYSICALVenue')]]} />
          </Field>
          <Field label={tr('gaming.session.starts')}>
            <WhenPicker day={day} time={time} onDay={setDay} onTime={setTime} />
          </Field>
          <Field label={tr('gaming.session.players')}>
            <Stepper value={f.capacity} onChange={(v) => set('capacity', v == null ? 2 : Math.max(2, Math.min(200, v)))} min={2} max={200} placeholder="4" label={tr('gaming.session.players')} />
          </Field>
          {f.mode === 'PHYSICAL' ? (
            <Field label={tr('gaming.session.venue')} hint={tr('gaming.session.venueHint')}>
              <Input value={f.location} onChangeText={(s) => set('location', s)} maxLength={200} />
            </Field>
          ) : (
            <Field label={tr('gaming.session.room')}>
              <Input value={f.onlinePlatform} onChangeText={(s) => set('onlinePlatform', s)} maxLength={200} />
            </Field>
          )}
          <Field label={tr('gaming.session.description')}>
            <Input value={f.description} onChangeText={(s) => set('description', s)} multiline maxLength={2000} />
          </Field>
          <View style={{ height: t.space[2] }} />
          <ActionNote note={note} />
        </>
      )}
    </Sheet>
  );
}

/** One gaming session: join, leave, the players' chat, or cancel for the organiser. */
export function SessionScreen({ slug }: { slug: string }) {
  const t = useTheme();
  const { t: tr, i18n } = useTranslation();
  const { status } = useSession();
  const qc = useQueryClient();
  const query = useGamingSession(slug);
  const { busy, note, setNote, run } = useAction();
  const reload = () => {
    void qc.invalidateQueries({ queryKey: ['gaming', 'my-sessions'] });
    return qc.invalidateQueries({ queryKey: sessionKey(slug) });
  };
  const path = (p: string) => `/gaming/sessions/${encodeURIComponent(slug)}/${p}`;
  return (
    <GamingPage title={query.data?.session.title ?? tr('gaming.sessions')} testID="gaming-session" refresh={query.refetch}>
      <Loading query={query} empty={<><Empty text={tr('gaming.session.missing')} /><Button label={tr('gaming.session.others')} variant="secondary" onPress={() => go(paths.sessions())} /></>}>
        {() => {
          const s = query.data!.session;
          const players = query.data!.players;
          return (
            <>
              <Hero>
                <Kicker>{[tr(`gaming.session.type.${s.sessionType}`, { defaultValue: s.sessionType }), s.game, s.platform].join(' · ')}</Kicker>
                <HeroText variant="heading" weight="bold">{s.title}</HeroText>
                <HeroText>{`${longWhen(s.startsAt, i18n.language) ?? ''} · ${s.mode === 'ONLINE' ? tr('gaming.session.mode.ONLINE') : s.location ?? ''}`}</HeroText>
                <HeroText variant="caption" muted>{[tr('gaming.seats', { players: s.joined, capacity: s.capacity }), s.organiser ? tr('gaming.session.organisedBy', { name: s.organiser }) : null].filter(Boolean).join(' · ')}</HeroText>
                {s.status !== 'OPEN' ? <Badge label={tr(`gaming.session.status.${s.status}`, { defaultValue: s.status.toLowerCase() })} /> : null}
              </Hero>
              {s.description ? <Text>{s.description}</Text> : null}
              {s.onlinePlatform ? <Notice text={tr('gaming.session.forPlayers', { info: s.onlinePlatform })} /> : null}
              <ActionNote note={note} />
              {status !== 'signedIn' ? (
                <SignInNote text={tr('gaming.session.signInJoin')} />
              ) : s.mine ? (
                s.status !== 'CANCELLED' ? (
                  <Button label={tr('gaming.session.cancel')} variant="danger" disabled={busy} onPress={async () => (await confirm(tr('gaming.session.cancelAsk'), tr('gaming.session.cancel'), tr('common.back'), true)) && void run(() => client.post(path('cancel'))).then(reload)} />
                ) : null
              ) : s.joinedByMe ? (
                <Button label={tr('gaming.session.leave')} variant="secondary" disabled={busy} onPress={() => void run(() => client.post(path('leave'))).then(reload)} />
              ) : s.status === 'OPEN' ? (
                <Button
                  label={tr('gaming.session.join')}
                  loading={busy}
                  testID="gaming-session-join"
                  onPress={async () => {
                    const r = await run(() => client.post<{ chatId?: string | null }>(path('join')));
                    await reload();
                    if (r?.chatId) go(paths.chat(r.chatId));
                  }}
                />
              ) : (
                <Text tone="muted">{tr('gaming.session.notTaking')}</Text>
              )}
              {status === 'signedIn' && (s.mine || s.joinedByMe) && s.id && s.status !== 'CANCELLED' ? (
                <Button label={`💬 ${tr('gaming.session.chat')}`} variant="secondary" onPress={() => void openSubjectChat('GAMING_SESSION', s.id!).catch((e) => setNote({ text: failMessage(e), tone: 'error' }))} />
              ) : null}
              {players.length ? (
                <Card>
                  <Text variant="heading">{tr('gaming.session.playersTitle')}</Text>
                  <Text tone="muted">{players.join(', ')}</Text>
                </Card>
              ) : null}
              <View style={{ height: t.space[2] }} />
            </>
          );
        }}
      </Loading>
    </GamingPage>
  );
}

