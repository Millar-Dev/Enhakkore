import { useLocalSearchParams } from 'expo-router';
import { LeagueScreen } from '@/features/predictions/ClubsScreens';

export default function ClubLeague() {
  const { slug } = useLocalSearchParams<{ slug: string }>();
  return <LeagueScreen key={slug} slug={String(slug)} />;
}
