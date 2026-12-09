import { useLocalSearchParams } from 'expo-router';
import { ProjectScreen } from '@/features/impact/ProjectScreen';

export default function Project() {
  const { slug } = useLocalSearchParams<{ slug: string }>();
  return <ProjectScreen key={slug} slug={String(slug)} />;
}
