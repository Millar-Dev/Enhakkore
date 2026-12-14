import { useLocalSearchParams } from 'expo-router';
import { TournamentScreen } from '@/features/gaming/TournamentScreens';
import { one } from '@/features/gaming/logic';

export default function GamingTournament() {
  const params = useLocalSearchParams<{ slug: string }>();
  const slug = one(params.slug) ?? '';
  return <TournamentScreen key={slug} slug={slug} />;
}
