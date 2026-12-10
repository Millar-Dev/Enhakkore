import { useLocalSearchParams } from 'expo-router';
import { MemberScreen } from '@/features/members/MemberScreen';

export default function Member() {
  const { username } = useLocalSearchParams<{ username: string }>();
  return <MemberScreen key={username} username={String(username)} />;
}
