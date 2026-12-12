import type { SportsFixture, SportsStandingRow, SportsUnavailable } from '@enhakkore/api-client';
import Ionicons from '@expo/vector-icons/Ionicons';
import { Image } from 'expo-image';
import { router } from 'expo-router';
import { useMemo, type ReactElement, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { ActivityIndicator, Pressable, RefreshControl, ScrollView, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { errorMessage } from '@/core/errors';
import { Button, Card, OfflineBanner, Text, useTheme } from '@/ui';
import { usePullRefresh } from '@/ui/usePullRefresh';
import { byLeague, goalDiff, hasMatchPage, matchState } from './clubs';

/** Shared pieces of Teams & Clubs: match rows, tables, crests, loading and "not connected" states. */

export const openMatch = (id: string | number) => router.push(`/clubs/match/${encodeURIComponent(String(id))}`);
export const openTeam = (id: string | number) => router.push(`/clubs/team/${encodeURIComponent(String(id))}`);
export const openLeague = (slug: string) => router.push(`/clubs/league/${encodeURIComponent(slug)}`);

export interface AnswerQuery<T> {
  data: ({ available: true } & T) | SportsUnavailable | undefined;
  isError: boolean;
  error: unknown;
  refetch: () => Promise<unknown>;
}

/** Loading, error with retry, "not connected", or the content. Saved data shows while a refresh runs. */
export function Answer<T>({ q, children }: { q: AnswerQuery<T>; children: (d: T) => ReactElement }) {
  const { t: tr } = useTranslation();
  if (q.data) {
    if (q.data.available) return children(q.data as unknown as T);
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

export function Spinner() {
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

export function Empty({ text }: { text: string }) {
  return (
    <Card>
      <Text tone="muted">{text}</Text>
    </Card>
  );
}

export function SectionTitle({ children }: { children: ReactNode }) {
  return <Text variant="heading" weight="bold" accessibilityRole="header">{children}</Text>;
}

export function Crest({ uri, size = 20 }: { uri: string | null | undefined; size?: number }) {
  const t = useTheme();
  return uri ? (
    <Image source={{ uri }} style={{ width: size, height: size }} contentFit="contain" />
  ) : (
    <View style={{ width: size, height: size, borderRadius: size / 2, backgroundColor: t.colors.surfaceRaised }} />
  );
}

/** A rounded box with an optional grey header row. */
export function Panel({ title, logo, onTitlePress, children }: { title?: string; logo?: string | null; onTitlePress?: () => void; children: ReactNode }) {
  const t = useTheme();
  return (
    <View style={{ borderRadius: 16, borderWidth: 1, borderColor: t.colors.border, backgroundColor: t.colors.surface, overflow: 'hidden' }}>
      {title ? (
        <Pressable
          disabled={!onTitlePress}
          onPress={onTitlePress}
          accessibilityRole={onTitlePress ? 'link' : undefined}
          style={{ flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: t.space[3], paddingVertical: t.space[2], backgroundColor: t.colors.surfaceRaised }}
        >
          {logo !== undefined ? <Crest uri={logo} size={18} /> : null}
          <Text weight="bold" numberOfLines={1} style={{ flex: 1 }}>{title}</Text>
          {onTitlePress ? <Ionicons name="chevron-forward" size={16} color={t.colors.textFaint} /> : null}
        </Pressable>
      ) : null}
      {children}
    </View>
  );
}

/** Matches grouped by competition; a followed competition's header opens its page. */
export function MatchList({ items, empty, followed, grouped = true, showDate = false }: { items: SportsFixture[]; empty: string; followed?: Set<string>; grouped?: boolean; showDate?: boolean }) {
  const t = useTheme();
  const groups = useMemo(() => (grouped ? byLeague(items) : [{ league: null, rows: items }]), [items, grouped]);
  if (!items.length) return <Empty text={empty} />;
  return (
    <View style={{ gap: t.space[3] }}>
      {groups.map((g, gi) => {
        const slug = g.league?.slug;
        return (
          <Panel
            key={g.league ? String(g.league.id) : gi}
            title={g.league?.name}
            logo={g.league ? g.league.logo : undefined}
            onTitlePress={slug && followed?.has(slug) ? () => openLeague(slug) : undefined}
          >
            {g.rows.map((f, i) => <MatchRow key={String(f.id)} f={f} first={i === 0} showDate={showDate} />)}
          </Panel>
        );
      })}
    </View>
  );
}

const LIVE = '#dc2626';

export function MatchRow({ f, first, showDate }: { f: SportsFixture; first: boolean; showDate?: boolean }) {
  const t = useTheme();
  const { tr, locale } = useLocale();
  const state = matchState(f, locale);
  const h = Number(f.score.home ?? 0);
  const a = Number(f.score.away ?? 0);
  const opens = hasMatchPage(f);
  const side = (team: SportsFixture['home'], score: SportsFixture['score']['home'], won: boolean) => (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
      <Crest uri={team.logo} />
      <Text weight={won ? 'bold' : 'regular'} numberOfLines={1} style={{ flex: 1 }}>{team.name}</Text>
      <Text weight="bold" style={{ minWidth: 20, textAlign: 'right', color: f.live ? LIVE : t.colors.text }}>{score == null ? '' : String(score)}</Text>
    </View>
  );
  return (
    <Pressable
      disabled={!opens}
      onPress={() => openMatch(f.id)}
      accessibilityRole={opens ? 'link' : undefined}
      accessibilityLabel={`${f.home.name} ${f.score.home ?? ''} – ${f.score.away ?? ''} ${f.away.name}, ${state.text}${opens ? `. ${tr('clubs.openMatch')}` : ''}`}
      testID="clubs-match"
      style={({ pressed }) => ({ flexDirection: 'row', alignItems: 'center', gap: t.space[3], paddingHorizontal: t.space[3], paddingVertical: 10, borderTopWidth: first ? 0 : 1, borderTopColor: t.colors.border, opacity: pressed ? 0.7 : 1 })}
    >
      <View style={{ width: 48, alignItems: 'center' }}>
        {showDate ? <Text variant="caption" tone="muted" style={{ fontSize: 11 }}>{new Date(f.date).toLocaleDateString(locale, { day: 'numeric', month: 'short' })}</Text> : null}
        <Text variant="caption" weight={state.kind === 'live' ? 'bold' : 'regular'} style={{ textAlign: 'center', color: state.kind === 'live' ? LIVE : state.kind === 'done' ? t.colors.textFaint : t.colors.text }}>
          {state.text}
        </Text>
      </View>
      <View style={{ flex: 1, gap: 6 }}>
        {side(f.home, f.score.home, f.finished && h > a)}
        {side(f.away, f.score.away, f.finished && a > h)}
      </View>
    </Pressable>
  );
}

/** A league table; each team opens its page. `highlight` marks teams (the two in a match). */
export function StandingsTable({ rows, highlight }: { rows: SportsStandingRow[]; highlight?: Set<string> }) {
  const t = useTheme();
  const { tr } = useLocale();
  const num = { width: 26, textAlign: 'center' as const };
  const head = (label: string, wide = false) => <Text variant="caption" tone="muted" style={{ ...num, width: wide ? 32 : 26 }}>{label}</Text>;
  return (
    <Panel>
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
      {rows.map((r) => {
        const on = highlight?.has(String(r.team.id));
        return (
          <Pressable
            key={String(r.team.id)}
            onPress={() => openTeam(r.team.id)}
            accessibilityRole="link"
            accessibilityLabel={`${r.rank}. ${r.team.name}, ${r.points} ${tr('clubs.col.points')}`}
            testID="clubs-table-row"
            style={({ pressed }) => ({ flexDirection: 'row', alignItems: 'center', paddingHorizontal: t.space[2], paddingVertical: 8, borderTopWidth: 1, borderTopColor: t.colors.border, backgroundColor: on ? 'rgba(217,180,106,0.16)' : undefined, opacity: pressed ? 0.7 : 1 })}
          >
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
          </Pressable>
        );
      })}
    </Panel>
  );
}

/** Tables, one per group (a group's name only shows when there are several). */
export function Tables({ groups, empty, highlight }: { groups: { name: string; rows: SportsStandingRow[] }[]; empty: string; highlight?: Set<string> }) {
  const t = useTheme();
  if (!groups.length) return <Empty text={empty} />;
  return (
    <View style={{ gap: t.space[4] }}>
      {groups.map((g) => (
        <View key={g.name} style={{ gap: 6 }}>
          {groups.length > 1 ? <Text weight="bold">{g.name}</Text> : null}
          <StandingsTable rows={g.rows} highlight={highlight} />
        </View>
      ))}
    </View>
  );
}

/** A tappable row with a crest: a team or a league in a list. */
export function LinkRow({ logo, title, subtitle, onPress, first, testID }: { logo: string | null | undefined; title: string; subtitle?: string | null; onPress: () => void; first: boolean; testID?: string }) {
  const t = useTheme();
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="link"
      accessibilityLabel={subtitle ? `${title}, ${subtitle}` : title}
      testID={testID}
      style={({ pressed }) => ({ flexDirection: 'row', alignItems: 'center', gap: t.space[3], paddingHorizontal: t.space[3], paddingVertical: 12, borderTopWidth: first ? 0 : 1, borderTopColor: t.colors.border, opacity: pressed ? 0.7 : 1 })}
    >
      <Crest uri={logo} size={26} />
      <View style={{ flex: 1 }}>
        <Text weight="semibold" numberOfLines={1}>{title}</Text>
        {subtitle ? <Text variant="caption" tone="muted" numberOfLines={1}>{subtitle}</Text> : null}
      </View>
      <Ionicons name="chevron-forward" size={18} color={t.colors.textFaint} />
    </Pressable>
  );
}

/** A full screen for a league, team or match: back button, title, pull to refresh. */
export function DetailFrame({ title, onRefresh, children, testID }: { title: string; onRefresh: () => Promise<unknown>; children: ReactNode; testID?: string }) {
  const t = useTheme();
  const { tr } = useLocale();
  const pull = usePullRefresh(onRefresh);
  const back = () => (router.canGoBack() ? router.back() : router.replace('/predictions'));
  return (
    <SafeAreaView edges={['top', 'bottom']} style={{ flex: 1, backgroundColor: t.colors.background }} testID={testID}>
      <OfflineBanner />
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: t.space[3], paddingHorizontal: t.space[4], paddingVertical: t.space[2] }}>
        <Pressable onPress={back} accessibilityRole="button" accessibilityLabel={tr('common.back')} hitSlop={10}>
          <Ionicons name="chevron-back" size={26} color={t.colors.text} />
        </Pressable>
        <Text variant="heading" weight="bold" style={{ flex: 1 }} numberOfLines={1}>{title}</Text>
      </View>
      <ScrollView contentContainerStyle={{ padding: t.space[4], paddingTop: t.space[2], gap: t.space[3] }} refreshControl={<RefreshControl {...pull} tintColor={t.colors.primary} />}>
        {children}
      </ScrollView>
    </SafeAreaView>
  );
}

export function useLocale() {
  const { t: tr, i18n } = useTranslation();
  return { tr, locale: i18n.language === 'sw' ? 'sw-TZ' : 'en-GB' };
}
