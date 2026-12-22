import Ionicons from '@expo/vector-icons/Ionicons';
import type { GamingCommunityCard, GamingGameTile, GamingGuildCard, GamingLeaderRow, GamingMatchCard, GamingSessionCard, GamingTournamentCard } from '@enhakkore/api-client';
import { Image } from 'expo-image';
import { sized } from '@/core/images';
import { type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Pressable, View } from 'react-native';
import { Card, Text, useTheme } from '@/ui';
import { Badge } from '../experiences/ExperiencesScreen';
import { absolute } from '../impact/data';
import { go, matchTitle, openCommunity, openGame, shortWhen } from './data';
import { counted, paths } from './logic';

/** A section title with an optional "See all". */
export function Section({ title, more, onMore, children }: { title: string; more?: string; onMore?: () => void; children: ReactNode }) {
  const t = useTheme();
  return (
    <View style={{ gap: t.space[3] }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: t.space[2] }}>
        <Text variant="heading" weight="bold" accessibilityRole="header" style={{ flex: 1 }}>{title}</Text>
        {more && onMore ? (
          <Pressable onPress={onMore} accessibilityRole="link" hitSlop={10} style={{ minHeight: 44, justifyContent: 'center' }}>
            <Text weight="semibold" style={{ color: t.colors.primary }}>{`${more} ›`}</Text>
          </Pressable>
        ) : null}
      </View>
      {children}
    </View>
  );
}

export function Empty({ text }: { text: string }) {
  return (
    <Card>
      <Text tone="muted">{text}</Text>
    </Card>
  );
}

function Thumb({ uri, size = 56, round }: { uri: string | null | undefined; size?: number; round?: boolean }) {
  const t = useTheme();
  const src = absolute(uri);
  return src ? (
    <Image source={{ uri: sized(src, size) }} style={{ width: size, height: size, borderRadius: round ? size / 2 : 12 }} contentFit="cover" accessibilityIgnoresInvertColors />
  ) : (
    <View style={{ width: size, height: size, borderRadius: round ? size / 2 : 12, backgroundColor: t.colors.header, alignItems: 'center', justifyContent: 'center' }}>
      <Ionicons name="game-controller-outline" size={size * 0.45} color={t.colors.headerAccent} />
    </View>
  );
}

function Row({ onPress, testID, children, label }: { onPress: () => void; testID?: string; children: ReactNode; label: string }) {
  const t = useTheme();
  return (
    <Pressable onPress={onPress} accessibilityRole="button" accessibilityLabel={label} testID={testID}>
      <Card style={{ flexDirection: 'row', alignItems: 'center', gap: t.space[3] }}>
        {children}
        <Ionicons name="chevron-forward" size={18} color={t.colors.textMuted} />
      </Card>
    </Pressable>
  );
}

export function CommunityRow({ c }: { c: GamingCommunityCard }) {
  const { t: tr } = useTranslation();
  const lines = [c.game?.name, tr('gaming.members', { count: c.members }), c.groups ? tr('gaming.groups', { count: c.groups }) : null, c.place].filter(Boolean).join(' · ');
  return (
    <Row onPress={() => openCommunity(c.slug)} label={c.name} testID={`gaming-community-${c.slug}`}>
      <Thumb uri={c.coverImage} />
      <View style={{ flex: 1, gap: 2 }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
          <Text weight="semibold" numberOfLines={1} style={{ flexShrink: 1 }}>{c.name}</Text>
          {c.official ? <Badge label={tr('gaming.official')} verified /> : null}
        </View>
        <Text variant="caption" tone="muted" numberOfLines={1}>{lines}</Text>
        {c.joinMode === 'APPROVAL' ? <Text variant="caption" tone="muted">{tr('gaming.approval')}</Text> : null}
      </View>
    </Row>
  );
}

/** A square game tile for the "Popular games" row. */
export function GameTile({ game, width }: { game: GamingGameTile; width: number }) {
  const t = useTheme();
  const { t: tr } = useTranslation();
  const src = absolute(game.coverImage);
  return (
    <Pressable onPress={() => openGame(game.slug)} accessibilityRole="button" accessibilityLabel={game.name} testID={`gaming-game-${game.slug}`} style={{ width }}>
      <View style={{ width, height: width * 1.25, borderRadius: t.radius.card, overflow: 'hidden', backgroundColor: t.colors.header, justifyContent: 'flex-end' }}>
        {src ? <Image source={{ uri: src }} style={{ position: 'absolute', inset: 0, width: '100%', height: '100%' }} contentFit="cover" accessibilityIgnoresInvertColors /> : null}
        <View style={{ padding: t.space[2], backgroundColor: 'rgba(7,9,15,0.72)' }}>
          <Text weight="bold" numberOfLines={2} style={{ color: '#fff' }}>{game.name}</Text>
          {game.players ? <Text variant="caption" style={{ color: 'rgba(255,255,255,0.8)' }}>{tr('gaming.players', { count: game.players })}</Text> : null}
        </View>
      </View>
    </Pressable>
  );
}

export function GuildRow({ g }: { g: GamingGuildCard }) {
  const { t: tr } = useTranslation();
  const lines = [g.game?.name, tr('gaming.members', { count: g.members }), [g.city, g.country].filter(Boolean).join(', ') || null].filter(Boolean).join(' · ');
  return (
    <Row onPress={() => go(paths.group(g.slug))} label={g.name} testID={`gaming-guild-${g.slug}`}>
      <Thumb uri={g.logoUrl} size={48} round />
      <View style={{ flex: 1, gap: 2 }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
          <Text weight="semibold" numberOfLines={1} style={{ flexShrink: 1 }}>{g.name}</Text>
          {g.verified ? <Badge label={tr('gaming.verified')} verified /> : null}
          {g.recruiting ? <Badge label={tr('gaming.recruiting')} /> : null}
        </View>
        <Text variant="caption" tone="muted" numberOfLines={1}>{lines}</Text>
        {g.position ? <Text variant="caption" tone="muted">{tr('gaming.rank', { position: g.position, points: g.points ?? 0 })}</Text> : null}
      </View>
    </Row>
  );
}

export function MatchRow({ m }: { m: GamingMatchCard }) {
  const { t: tr, i18n } = useTranslation();
  return (
    <Row onPress={() => go(paths.match(m.id))} label={matchTitle(m, tr('gaming.tbc'))} testID={`gaming-match-${m.id}`}>
      <View style={{ flex: 1, gap: 2 }}>
        <Text weight="semibold">{matchTitle(m, tr('gaming.tbc'))}</Text>
        <Text variant="caption" tone="muted">{[m.game?.name, m.modeLabel, shortWhen(m.scheduledAt, i18n.language)].filter(Boolean).join(' · ')}</Text>
      </View>
    </Row>
  );
}

export function SessionRow({ s }: { s: GamingSessionCard }) {
  const { t: tr, i18n } = useTranslation();
  return (
    <Row onPress={() => go(paths.session(s.slug))} label={s.title} testID={`gaming-session-${s.slug}`}>
      <View style={{ flex: 1, gap: 2 }}>
        <Text weight="semibold">{s.title}</Text>
        <Text variant="caption" tone="muted">{[s.game, s.platform, shortWhen(s.startsAt, i18n.language)].filter(Boolean).join(' · ')}</Text>
        <Text variant="caption" tone="muted">{tr('gaming.seats', { players: s.players, capacity: s.capacity })}</Text>
      </View>
    </Row>
  );
}

export function TournamentRow({ x }: { x: GamingTournamentCard }) {
  const { t: tr, i18n } = useTranslation();
  const state = x.status === 'REGISTRATION_OPEN' ? tr('gaming.tournament.open') : x.status === 'IN_PROGRESS' ? tr('gaming.tournament.live') : tr('gaming.tournament.closed');
  return (
    <Row onPress={() => go(paths.tournament(x.slug))} label={x.title} testID={`gaming-tournament-${x.slug}`}>
      <Thumb uri={x.coverImage} />
      <View style={{ flex: 1, gap: 2 }}>
        <Text weight="semibold" numberOfLines={2}>{x.title}</Text>
        <Text variant="caption" tone="muted">
          {[x.game?.name, shortWhen(x.startsAt, i18n.language) ?? tr('gaming.tournament.tba'), tr('gaming.tournament.entries', { entries: x.entries, slots: x.slots ? `/${x.slots}` : '' })].filter(Boolean).join(' · ')}
        </Text>
        <Badge label={state} />
      </View>
    </Row>
  );
}

export function LeaderRow({ r }: { r: GamingLeaderRow }) {
  const t = useTheme();
  const { t: tr } = useTranslation();
  return (
    <Pressable onPress={() => go(paths.group(r.guild.slug))} accessibilityRole="button" accessibilityLabel={`${r.position}. ${r.guild.name}`}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: t.space[3], paddingVertical: t.space[2], borderBottomWidth: 1, borderBottomColor: t.colors.border, minHeight: 44 }}>
        <Text weight="bold" style={{ width: 24, textAlign: 'center', color: t.colors.highlightText }}>{r.position}</Text>
        <Text weight="semibold" numberOfLines={1} style={{ flex: 1 }}>{r.guild.name}</Text>
        {r.guild.game?.name ? <Text variant="caption" tone="muted">{r.guild.game.name}</Text> : null}
        <Text weight="bold">{tr('gaming.points', { count: r.points })}</Text>
      </View>
    </Pressable>
  );
}

/** A guild-versus-guild (or player) match card: both sides, the score once it counts, and when. */
export function MatchCard({ m }: { m: GamingMatchCard }) {
  const t = useTheme();
  const { t: tr, i18n } = useTranslation();
  const done = counted(m.resultStatus);
  const side = (s: GamingMatchCard['home']) => (
    <View style={{ flex: 1, alignItems: 'center', gap: 4 }}>
      <Thumb uri={s?.logoUrl ?? s?.avatarUrl ?? null} size={44} round />
      <Text variant="caption" weight="semibold" center numberOfLines={2} style={{ color: '#fff' }}>{s?.name ?? '—'}</Text>
    </View>
  );
  return (
    <Pressable onPress={() => go(paths.match(m.id))} accessibilityRole="button" accessibilityLabel={matchTitle(m, tr('gaming.tbc'))} testID={`gaming-matchcard-${m.id}`}>
      <View style={{ backgroundColor: t.colors.header, borderRadius: t.radius.card, padding: t.space[3], gap: t.space[2] }}>
        <Text variant="caption" weight="bold" center style={{ color: t.colors.headerAccent, textTransform: 'uppercase', letterSpacing: 1 }}>{[m.game?.name, m.modeLabel].filter(Boolean).join(' · ') || ' '}</Text>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: t.space[2] }}>
          {side(m.home)}
          <View style={{ borderRadius: 10, paddingHorizontal: 10, paddingVertical: 4, backgroundColor: 'rgba(0,0,0,0.3)' }}>
            <Text variant="heading" weight="bold" style={{ color: t.colors.headerAccent }}>{done ? `${m.homeScore}–${m.awayScore}` : 'VS'}</Text>
          </View>
          {side(m.away)}
        </View>
        <Text variant="caption" center style={{ color: 'rgba(255,255,255,0.72)' }}>
          {done ? tr(m.resultStatus === 'VERIFIED' ? 'gaming.match.state.verified' : 'gaming.match.state.confirmed') : shortWhen(m.scheduledAt, i18n.language) ?? tr('gaming.match.state.unscheduled')}
        </Text>
      </View>
    </Pressable>
  );
}
