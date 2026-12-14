import { useLocalSearchParams } from 'expo-router';
import { one } from '@/features/gaming/logic';
import { SuggestScreen } from '@/features/suggest/SuggestScreen';

export default function Suggest() {
  const params = useLocalSearchParams<{ section?: string; scope?: string; interest?: string }>();
  return <SuggestScreen section={one(params.section)?.toUpperCase()} scope={one(params.scope)} interest={one(params.interest)} />;
}
