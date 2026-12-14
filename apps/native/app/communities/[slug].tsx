import { useLocalSearchParams } from 'expo-router';
import { CommunityScreen } from '@/features/communities/CommunityScreen';

export default function Community() {
  const { slug, invite } = useLocalSearchParams<{ slug: string; invite?: string }>();
  return <CommunityScreen key={slug} slug={String(slug)} invite={typeof invite === 'string' ? invite : null} />;
}
