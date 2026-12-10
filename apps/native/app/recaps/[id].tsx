import { useLocalSearchParams } from 'expo-router';
import { RecapScreen } from '@/features/recaps/RecapScreen';

export default function RecapRoute() {
  const { id } = useLocalSearchParams<{ id: string }>();
  return <RecapScreen key={id} id={String(id)} />;
}
