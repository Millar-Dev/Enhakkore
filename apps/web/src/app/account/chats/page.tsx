import { redirect } from 'next/navigation';

/** Group chats now live in Chats (the bottom bar). Old links land there. */
export default function OldGroupChats() {
  redirect('/chats?tab=groups');
}
