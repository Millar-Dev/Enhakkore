import { useLocalSearchParams } from 'expo-router';
import { SessionsScreen } from '@/features/gaming/SessionScreens';
import { one } from '@/features/gaming/logic';

export default function GamingSessions() {
  const params = useLocalSearchParams<{ create?: string }>();
  return <SessionsScreen create={one(params.create) === '1'} />;
}
