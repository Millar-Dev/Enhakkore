import type { PredictionMatch, PredictionStatus } from '@enhakkore/api-client';
import { Image } from 'expo-image';
import { useTranslation } from 'react-i18next';
import { View } from 'react-native';
import { Text, useTheme, statusColours } from '@/ui';
import { matchPhase, scoreLine, statusKey, statusTone } from './data';

const TONES = { won: 'success', lost: 'danger', neutral: 'muted', pending: 'warning' } as const;

/** A pick's result: Pending, Won, Lost, Void… */
export function StatusPill({ status }: { status: PredictionStatus }) {
  const { t: tr } = useTranslation();
  const tone = statusColours(useTheme(), TONES[statusTone(status)]);
  return (
    <View style={{ alignSelf: 'flex-start', borderRadius: 999, paddingHorizontal: 9, paddingVertical: 2, backgroundColor: tone.bg }}>
      <Text variant="caption" weight="bold" style={{ color: tone.fg }}>{tr(statusKey(status))}</Text>
    </View>
  );
}

function Crest({ uri }: { uri: string | null }) {
  const t = useTheme();
  return uri ? (
    <Image source={{ uri }} style={{ width: 22, height: 22 }} contentFit="contain" />
  ) : (
    <View style={{ width: 22, height: 22, borderRadius: 11, backgroundColor: t.colors.surfaceRaised }} />
  );
}

/** Home and away with crests, and the score or the live marker. */
export function Teams({ match, large }: { match: PredictionMatch; large?: boolean }) {
  const t = useTheme();
  const { t: tr } = useTranslation();
  const phase = matchPhase(match);
  const score = scoreLine(match);
  const team = (name: string, logo: string | null, side: 'home' | 'away') => (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: t.space[2] }}>
      <Crest uri={logo} />
      <Text variant={large ? 'heading' : 'body'} weight="semibold" style={{ flex: 1 }} numberOfLines={1}>{name}</Text>
      {score ? <Text variant={large ? 'heading' : 'body'} weight="bold">{String(side === 'home' ? match.score.home : match.score.away)}</Text> : null}
    </View>
  );
  return (
    <View style={{ gap: 6 }}>
      {team(match.home.name, match.home.logo, 'home')}
      {team(match.away.name, match.away.logo, 'away')}
      {phase === 'live' ? (
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
          <View style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: t.colors.danger }} />
          <Text variant="caption" weight="bold" style={{ color: t.colors.danger }}>{tr('predictions.liveNow')}</Text>
        </View>
      ) : phase === 'finished' ? (
        <Text variant="caption" tone="muted">{tr('predictions.fullTime')}</Text>
      ) : null}
    </View>
  );
}
