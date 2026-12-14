import { useLocalSearchParams } from 'expo-router';
import { MatchScreen } from '@/features/gaming/MatchScreens';
import { one } from '@/features/gaming/logic';

export default function GamingMatch() {
  const params = useLocalSearchParams<{ id: string }>();
  const id = one(params.id) ?? '';
  return <MatchScreen key={id} id={id} />;
}
