import { useLocalSearchParams } from 'expo-router';
import { ClubMatchScreen } from '@/features/predictions/ClubsScreens';

export default function ClubMatch() {
  const { id } = useLocalSearchParams<{ id: string }>();
  return <ClubMatchScreen key={id} id={String(id)} />;
}
