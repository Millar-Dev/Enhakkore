import type { Metadata } from 'next';
import { ActivitiesScreen } from '@/components/xp/DirectoryPages';

export const metadata: Metadata = { title: 'Activities' };
export const revalidate = 30;

export default function Page() {
  return <ActivitiesScreen />;
}
