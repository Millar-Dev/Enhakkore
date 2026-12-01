import type { Metadata } from 'next';
import { CommunitiesScreen } from '@/components/xp/DirectoryPages';

export const metadata: Metadata = { title: 'Communities' };
export const revalidate = 60;

export default function Page() {
  return <CommunitiesScreen />;
}
