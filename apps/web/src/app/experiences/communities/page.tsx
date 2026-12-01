import type { Metadata } from 'next';
import { CommunitiesScreen } from '@/components/xp/DirectoryPages';

export const metadata: Metadata = { title: 'Communities', description: 'Every community on Enhakkore: national communities run by Enhakkore, with groups for every area and interest.' };
export const revalidate = 60;

export default function Page() {
  return <CommunitiesScreen back="/experiences" />;
}
