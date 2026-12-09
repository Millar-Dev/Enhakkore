import { useLocalSearchParams } from 'expo-router';
import { ThreadScreen } from '@/features/chats/ThreadScreen';

export default function DirectChat() {
  const { id } = useLocalSearchParams<{ id: string }>();
  return <ThreadScreen key={id} kind="direct" id={String(id)} />;
}
