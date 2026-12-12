import { useLocalSearchParams } from 'expo-router';
import { PassScreen } from '@/features/bookings/PassScreens';

export default function PassRoute() {
  const { reference } = useLocalSearchParams<{ reference: string }>();
  return <PassScreen key={reference} reference={String(reference)} />;
}
