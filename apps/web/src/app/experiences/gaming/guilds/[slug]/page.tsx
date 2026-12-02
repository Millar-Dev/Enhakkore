import { redirect } from 'next/navigation';

/** Guild detail lives at /experiences/gaming/groups/{slug}. */
export default async function GuildAlias({ params }: { params: Promise<{ slug: string }> }) {
  redirect(`/experiences/gaming/groups/${(await params).slug}`);
}
