import { redirect } from 'next/navigation';

/** Trip group chats now live in Chats (the bottom bar). Old links land there. */
export default function OldTripGroups() {
  redirect('/chats?tab=groups');
}
