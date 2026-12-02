import { redirect } from 'next/navigation';

/** Tournament detail lives at /experiences/gaming/{slug}; this address is kept for links. */
export default async function TournamentAlias({ params }: { params: Promise<{ slug: string }> }) {
  redirect(`/experiences/gaming/${(await params).slug}`);
}
