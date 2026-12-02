import { redirect } from 'next/navigation';

/** Gaming chats are in the one Chats inbox, filtered to gaming (guild, tournament, competition, match, community, session). */
export default function GamingChats({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  void searchParams;
  redirect('/chats?section=GAMING');
}
