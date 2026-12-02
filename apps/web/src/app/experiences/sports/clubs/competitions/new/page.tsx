import { redirect } from 'next/navigation';

/** Members no longer create competitions: matches and results come from the live data service. */
export default function Page() {
  redirect('/experiences/sports/clubs/competitions');
}
