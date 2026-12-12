import { useLocalSearchParams } from 'expo-router';
import { TripApplyScreen } from '@/features/travel/TripApplyScreen';

export default function TripApply() {
  const { slug } = useLocalSearchParams<{ slug: string }>();
  return <TripApplyScreen key={slug} slug={String(slug)} />;
}
