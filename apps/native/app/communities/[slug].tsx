import { useLocalSearchParams } from 'expo-router';
import { CommunityScreen } from '@/features/communities/CommunityScreen';

export default function Community() {
  const { slug } = useLocalSearchParams<{ slug: string }>();
  return <CommunityScreen key={slug} slug={String(slug)} />;
}
