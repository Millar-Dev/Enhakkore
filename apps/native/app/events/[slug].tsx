import { useLocalSearchParams } from 'expo-router';
import { EventScreen } from '@/features/happenings/EventScreen';

export default function Event() {
  const { slug } = useLocalSearchParams<{ slug: string }>();
  return <EventScreen key={slug} slug={String(slug)} />;
}
