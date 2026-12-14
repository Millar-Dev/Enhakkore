import { useLocalSearchParams } from 'expo-router';
import { GroupScreen } from '@/features/gaming/GuildScreens';
import { one } from '@/features/gaming/logic';

export default function GamingGroup() {
  const params = useLocalSearchParams<{ slug: string; invite?: string }>();
  const slug = one(params.slug) ?? '';
  return <GroupScreen key={slug} slug={slug} invite={one(params.invite)} />;
}
