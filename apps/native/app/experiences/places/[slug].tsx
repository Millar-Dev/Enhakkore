import { useLocalSearchParams } from 'expo-router';
import { PlaceScreen } from '@/features/experiences/PlaceScreen';

export default function Place() {
  const { slug, tab } = useLocalSearchParams<{ slug: string; tab?: string }>();
  return <PlaceScreen key={slug} slug={String(slug)} initialTab={tab} />;
}
