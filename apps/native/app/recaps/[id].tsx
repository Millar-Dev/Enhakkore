import { useLocalSearchParams } from 'expo-router';
import { RecapScreen } from '@/features/recaps/RecapScreen';

export default function RecapRoute() {
  const { id, activity } = useLocalSearchParams<{ id: string; activity?: string }>();
  return <RecapScreen key={id} id={String(id)} activity={activity ? String(activity) : undefined} />;
}
