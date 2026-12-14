import { useLocalSearchParams } from 'expo-router';
import { SessionScreen } from '@/features/gaming/SessionScreens';
import { one } from '@/features/gaming/logic';

export default function GamingSession() {
  const params = useLocalSearchParams<{ slug: string }>();
  const slug = one(params.slug) ?? '';
  return <SessionScreen key={slug} slug={slug} />;
}
