import { useLocalSearchParams } from 'expo-router';
import { DonateScreen } from '@/features/impact/DonateScreen';

export default function Donate() {
  const { project } = useLocalSearchParams<{ project?: string }>();
  return <DonateScreen projectSlug={project ? String(project) : undefined} />;
}
