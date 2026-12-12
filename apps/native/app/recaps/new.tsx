import { useLocalSearchParams } from 'expo-router';
import { NewRecapScreen } from '@/features/recaps/NewRecapScreen';

export default function NewRecapRoute() {
  const { activity, title } = useLocalSearchParams<{ activity: string; title?: string }>();
  return <NewRecapScreen key={activity} activityId={String(activity)} title={title ? String(title) : undefined} />;
}
