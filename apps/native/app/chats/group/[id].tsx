import { useLocalSearchParams } from 'expo-router';
import { ThreadScreen } from '@/features/chats/ThreadScreen';

export default function GroupChat() {
  const { id } = useLocalSearchParams<{ id: string }>();
  return <ThreadScreen key={id} kind="group" id={String(id)} />;
}
