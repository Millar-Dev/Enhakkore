import { redirect } from 'next/navigation';

/** Voting lives in Explore → Events → Voting. */
export default function VotingIndex() {
  redirect('/?tab=events&view=voting');
}
