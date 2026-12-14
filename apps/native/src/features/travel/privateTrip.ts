import { client } from '@/core/api';

/**
 * Private and custom trip requests, as the website's /private-trips form:
 * a demand-capture request (not a booking) sent to POST /community/enquiries
 * with type PRIVATE_TRIP, so it lands in the team's Enquiries inbox.
 */

export const TRIP_ACTIVITIES = ['Game drives', 'Walking safari', 'Beach & swimming', 'Snorkelling or diving', 'Trekking', 'Cultural visits', 'Food & cooking', 'Photography', 'Birdwatching', 'Hot air balloon', 'Kitesurfing', 'Wellness & rest'] as const;
export const TRIP_STAYS = ['Camping', 'Guesthouse', 'Mid-range lodge', 'Luxury lodge or camp', 'Beach hotel', 'Mixed — advise me'] as const;
export const TRIP_STYLES = ['BUDGET', 'COMFORT', 'LUXURY'] as const;
export const TRIP_NIGHTS = [2, 3, 4, 5, 7, 10, 14] as const;

export type TripStyle = (typeof TRIP_STYLES)[number];

export interface PrivateTripForm {
  destination: string;
  /** yyyy-mm-dd, or '' when the dates are open. */
  startDate: string;
  nights: number | null;
  travellers: number;
  budget: string;
  style: TripStyle;
  accommodation: string;
  activities: string[];
  notes: string;
  name: string;
  email: string;
  phone: string;
}

/** yyyy-mm-dd for a local date. */
export function isoDate(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/** The first day of this month and the next ones, to pick when to travel. */
export function monthsAhead(now = new Date(), count = 12): Date[] {
  return Array.from({ length: count }, (_, i) => new Date(now.getFullYear(), now.getMonth() + i, 1));
}

/** The days of a month that are still ahead (from today). */
export function daysLeftIn(month: Date, now = new Date()): Date[] {
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const last = new Date(month.getFullYear(), month.getMonth() + 1, 0).getDate();
  return Array.from({ length: last }, (_, i) => new Date(month.getFullYear(), month.getMonth(), i + 1)).filter((d) => d >= today);
}

export function endDateOf(startDate: string, nights: number | null): string {
  if (!startDate || !nights) return '';
  const [y, m, d] = startDate.split('-').map(Number);
  return isoDate(new Date(y!, m! - 1, d! + nights));
}

/** The first thing to fix before sending (the server checks again). */
export function privateTripProblem(f: PrivateTripForm): 'destination' | 'travellers' | 'name' | 'contact' | 'email' | 'phone' | null {
  if (f.destination.trim().length < 2) return 'destination';
  if (!(f.travellers >= 1 && f.travellers <= 60)) return 'travellers';
  if (f.name.trim().length < 2) return 'name';
  if (!f.email.trim() && !f.phone.trim()) return 'contact';
  if (f.email.trim() && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(f.email.trim())) return 'email';
  if (f.phone.trim() && !/^[+\d][\d\s()-]{6,}$/.test(f.phone.trim())) return 'phone';
  return null;
}

/** The body the website sends, so the team sees app requests exactly like web ones. */
export function privateTripBody(f: PrivateTripForm) {
  const details: Record<string, string> = {
    Destination: f.destination.trim(),
    Style: f.style,
    ...(f.budget.trim() ? { Budget: f.budget.trim() } : {}),
    ...(f.accommodation ? { Accommodation: f.accommodation } : {}),
    ...(f.activities.length ? { Activities: f.activities.join(', ') } : {}),
  };
  return {
    type: 'PRIVATE_TRIP' as const,
    subjectTitle: f.destination.trim().slice(0, 200),
    name: f.name.trim(),
    email: f.email.trim(),
    phone: f.phone.trim(),
    startDate: f.startDate,
    endDate: endDateOf(f.startDate, f.nights),
    people: f.travellers || null,
    message: f.notes.trim() || `Private trip request: ${f.destination.trim()}`,
    details,
    website: '',
  };
}

export const sendPrivateTrip = (f: PrivateTripForm) => client.post<{ reference: string; message?: string; duplicate?: boolean }>('/community/enquiries', privateTripBody(f));
