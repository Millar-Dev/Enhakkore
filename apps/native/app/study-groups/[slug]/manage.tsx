import { useLocalSearchParams } from 'expo-router';
import { ManageStudyGroupScreen } from '@/features/studyGroups/ManageStudyGroupScreen';

export default function ManageStudyGroup() {
  const { slug } = useLocalSearchParams<{ slug: string }>();
  return <ManageStudyGroupScreen key={slug} slug={String(slug ?? '')} />;
}
