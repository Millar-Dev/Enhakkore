import { useLocalSearchParams } from 'expo-router';
import { MyGamingScreen } from '@/features/gaming/MyGamingScreen';
import { myTab, one } from '@/features/gaming/logic';

export default function MyGaming() {
  const params = useLocalSearchParams<{ tab?: string; new?: string; game?: string }>();
  return <MyGamingScreen tab={myTab(one(params.tab))} newCard={one(params.new) === '1'} game={one(params.game)} />;
}
