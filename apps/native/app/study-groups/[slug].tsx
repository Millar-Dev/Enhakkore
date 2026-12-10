import { useLocalSearchParams } from 'expo-router';
import { StudyGroupScreen } from '@/features/studyGroups/StudyGroupScreen';

export default function StudyGroup() {
  const { slug } = useLocalSearchParams<{ slug: string }>();
  return <StudyGroupScreen key={slug} slug={String(slug ?? '')} />;
}
