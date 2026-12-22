import { themeBootScript } from '@enhakkore/design-tokens/redesign';
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { Lab } from '@/components/redesign/lab';
import '../redesign.css';

export const metadata: Metadata = { title: 'Shared parts', robots: { index: false, follow: false } };

/**
 * The redesign's private test page. Not linked from anywhere, and "not found" on
 * the live site: it opens only while developing, on a preview build, or when
 * a production build is made with DESIGN_LAB=1.
 */
const allowed = process.env.NODE_ENV !== 'production' || process.env.VERCEL_ENV === 'preview' || process.env.DESIGN_LAB === '1';

export default function DesignLabPage() {
  if (!allowed) notFound();
  return <><script dangerouslySetInnerHTML={{ __html: themeBootScript }} /><Lab photos={{ feature: '/packages/arusha/napuru-waterfalls.webp', one: '/packages/arusha/cultural-heritage-centre.webp', two: '/packages/arusha/mount-meru.webp' }} /></>;
}
