import { useLocalSearchParams } from 'expo-router';
import { ActivityScreen } from '@/features/happenings/ActivityScreen';

export default function Activity() {
  const { slug } = useLocalSearchParams<{ slug: string }>();
  return <ActivityScreen key={slug} slug={String(slug)} />;
}
