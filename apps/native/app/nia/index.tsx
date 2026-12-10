import { useLocalSearchParams } from 'expo-router';
import { NiaScreen } from '@/features/nia/NiaScreen';

export default function Nia() {
  const { c } = useLocalSearchParams<{ c?: string }>();
  const id = c ? String(c) : undefined;
  return <NiaScreen key={id ?? 'new'} conversationId={id} />;
}
