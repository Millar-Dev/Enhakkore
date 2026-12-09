import { useLocalSearchParams } from 'expo-router';
import { TripScreen } from '@/features/travel/TripScreen';

export default function Trip() {
  const { slug } = useLocalSearchParams<{ slug: string }>();
  return <TripScreen key={slug} slug={String(slug)} />;
}
