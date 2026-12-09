import { useLocalSearchParams } from 'expo-router';
import { MatchScreen } from '@/features/predictions/MatchScreen';

export default function Match() {
  const { id } = useLocalSearchParams<{ id: string }>();
  return <MatchScreen key={id} id={String(id)} />;
}
