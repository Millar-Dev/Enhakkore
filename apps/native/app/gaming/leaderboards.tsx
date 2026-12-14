import { useLocalSearchParams } from 'expo-router';
import { LeaderboardsScreen } from '@/features/gaming/TournamentScreens';
import { one } from '@/features/gaming/logic';

export default function GamingLeaderboards() {
  const params = useLocalSearchParams<{ game?: string }>();
  return <LeaderboardsScreen initialGame={one(params.game)} />;
}
