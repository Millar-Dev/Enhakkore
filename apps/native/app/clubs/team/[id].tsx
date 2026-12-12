import { useLocalSearchParams } from 'expo-router';
import { TeamScreen } from '@/features/predictions/ClubsScreens';

export default function ClubTeam() {
  const { id } = useLocalSearchParams<{ id: string }>();
  return <TeamScreen key={id} id={String(id)} />;
}
