import { useLocalSearchParams } from 'expo-router';
import { GuildDirectoryScreen } from '@/features/gaming/GuildScreens';
import { one } from '@/features/gaming/logic';

export default function GamingGuilds() {
  const params = useLocalSearchParams<{ game?: string; q?: string; mode?: string; country?: string; city?: string; age?: string; sort?: string }>();
  return <GuildDirectoryScreen initial={{ game: one(params.game), q: one(params.q), mode: one(params.mode), country: one(params.country), city: one(params.city), age: one(params.age), sort: one(params.sort) }} />;
}
