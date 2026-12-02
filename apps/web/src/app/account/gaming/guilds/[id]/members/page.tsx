import { redirect } from 'next/navigation';

/** Guild member management (promote to elder, remove, history) is on the guild's own page for its leaders. */
export default async function GuildMembers({ params }: { params: Promise<{ id: string }> }) {
  redirect(`/experiences/gaming/groups/${(await params).id}#members`);
}
