import { useLocalSearchParams } from 'expo-router';
import { LegalDocScreen } from '@/features/settings/LegalScreens';

export default function LegalDoc() {
  const { doc } = useLocalSearchParams<{ doc: string }>();
  return <LegalDocScreen key={doc} doc={String(doc)} />;
}
