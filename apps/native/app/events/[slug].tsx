import { useLocalSearchParams } from 'expo-router';
import { EventScreen } from '@/features/happenings/EventScreen';

export default function Event() {
  const { slug, tab } = useLocalSearchParams<{ slug: string; tab?: string }>();
  return <EventScreen key={slug} slug={String(slug)} initialTab={tab} />;
}
