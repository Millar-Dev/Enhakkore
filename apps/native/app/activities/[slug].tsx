import { useLocalSearchParams } from 'expo-router';
import { ActivityScreen } from '@/features/happenings/ActivityScreen';

export default function Activity() {
  const { slug, tab } = useLocalSearchParams<{ slug: string; tab?: string }>();
  return <ActivityScreen key={slug} slug={String(slug)} initialTab={tab} />;
}
