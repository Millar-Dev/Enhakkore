import { redirect } from 'next/navigation';

/** The old eight sections now live in the six Experiences categories. Old links land in the right one. */
const TO: Record<string, string> = { parties: '/experiences/nightlife', sports: '/experiences/sports', outdoor: '/experiences/sports', gaming: '/experiences/gaming', arts: '/experiences/arts', learning: '/experiences/learning', communities: '/experiences/communities', other: '/experiences' };

export default async function OldSection({ params }: { params: Promise<{ section: string }> }) {
  const { section } = await params;
  redirect(TO[section.toLowerCase()] ?? '/experiences');
}
