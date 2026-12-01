import { redirect } from 'next/navigation';

/** Club supporter communities live in Communities (filter: Teams & Clubs); sporting info lives in Teams & Clubs. */
export default async function OldClubPage({ params }: { params: Promise<{ slug: string }> }) {
  redirect(`/experiences/communities?club=${(await params).slug}`);
}
