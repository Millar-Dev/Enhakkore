import { useLocalSearchParams } from 'expo-router';
import { PrivateTripScreen } from '@/features/travel/PrivateTripScreen';

export default function PrivateTrips() {
  const { destination } = useLocalSearchParams<{ destination?: string }>();
  return <PrivateTripScreen destination={typeof destination === 'string' ? destination.slice(0, 200) : undefined} />;
}
