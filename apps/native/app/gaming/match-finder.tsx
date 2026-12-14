import { useLocalSearchParams } from 'expo-router';
import { MatchFinderScreen } from '@/features/gaming/MatchScreens';
import { one } from '@/features/gaming/logic';

export default function GamingMatchFinder() {
  const params = useLocalSearchParams<{ game?: string }>();
  return <MatchFinderScreen initialGame={one(params.game)} />;
}
