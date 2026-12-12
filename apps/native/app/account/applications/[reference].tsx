import { useLocalSearchParams } from 'expo-router';
import { TripBookingScreen } from '@/features/bookings/TripBookingScreen';

export default function TripBookingRoute() {
  const { reference } = useLocalSearchParams<{ reference: string }>();
  return <TripBookingScreen key={reference} reference={String(reference)} />;
}
