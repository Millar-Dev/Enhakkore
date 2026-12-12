import { useLocalSearchParams } from 'expo-router';
import { GameScreen } from '@/features/gaming/GamingScreens';

export default function Game() {
  const { slug } = useLocalSearchParams<{ slug: string }>();
  return <GameScreen key={String(slug)} slug={String(slug ?? '')} />;
}
