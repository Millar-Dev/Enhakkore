import { useLocalSearchParams } from 'expo-router';
import { GamingCommunitiesScreen } from '@/features/gaming/GamingScreens';

const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) || undefined;

export default function GamingCommunities() {
  const params = useLocalSearchParams<{ game?: string; genre?: string; q?: string }>();
  return <GamingCommunitiesScreen initial={{ game: one(params.game), genre: one(params.genre), q: one(params.q) }} />;
}
