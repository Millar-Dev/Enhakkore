import { useLocalSearchParams } from 'expo-router';
import { GuildRegisterScreen } from '@/features/gaming/GuildScreens';
import { one } from '@/features/gaming/logic';

export default function GamingGuildRegister() {
  const params = useLocalSearchParams<{ game?: string }>();
  return <GuildRegisterScreen gameId={one(params.game)} />;
}
