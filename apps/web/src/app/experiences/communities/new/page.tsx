import { redirect } from 'next/navigation';

/**
 * Main communities are created by Enhakkore. Members create groups inside a
 * community, or suggest a new community for the team to review.
 */
export default function NewCommunity() {
  redirect('/experiences/suggest');
}
