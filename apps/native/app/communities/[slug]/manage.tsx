import { useLocalSearchParams } from 'expo-router';
import { ManageCommunityScreen } from '@/features/communities/ManageCommunityScreen';

export default function ManageCommunity() {
  const { slug } = useLocalSearchParams<{ slug: string }>();
  return <ManageCommunityScreen key={slug} slug={String(slug)} />;
}
