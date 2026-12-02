/**
 * Explore listings (hotels, lodges, restaurants, bars, venues, attractions):
 * one form whose sections change with the kind of place, and the shapes of
 * rooms and details stored on a place.
 */

export type ListingKind = 'STAY' | 'FOOD' | 'NIGHTLIFE' | 'VENUE' | 'ATTRACTION' | 'OTHER';

const KIND_WORDS: [ListingKind, RegExp][] = [
  ['STAY', /hotel|lodge|guest ?house|resort|hostel|apartment|villa|camp|motel|b ?& ?b|bed and breakfast|inn|bungalow|cottage|stay|accommodation|airbnb|homestay|chalet|tented/i],
  ['NIGHTLIFE', /bar|lounge|club|pub|nightlife|rooftop|beer|wine|cocktail/i],
  ['FOOD', /restaurant|caf[eé]|coffee|food|eatery|bakery|grill|kitchen|dining|fast food|pizza|bistro|takeaway|canteen/i],
  ['VENUE', /venue|hall|conference|event space|wedding|banquet|garden venue|auditorium|meeting/i],
  ['ATTRACTION', /beach|park|museum|attraction|landmark|gallery|zoo|waterfall|island|market|monument|hidden gem|reserve|forest|mountain|lake|viewpoint|sanctuary|cave|historic|spa|gym|church|mosque|temple/i],
];

/** Which form sections a category gets, from its name (and its section, as a fallback). */
export function listingKindOf(category: { name?: string | null; slug?: string | null; section?: string | null } | null | undefined): ListingKind {
  const text = `${category?.name ?? ''} ${category?.slug ?? ''}`;
  for (const [kind, re] of KIND_WORDS) if (re.test(text)) return kind;
  const section = String(category?.section ?? '').toUpperCase();
  if (section === 'STAY' || section === 'STAYS') return 'STAY';
  if (section === 'FOOD') return 'FOOD';
  if (section === 'NIGHTLIFE') return 'NIGHTLIFE';
  return text.trim() ? 'ATTRACTION' : 'OTHER';
}

export const LISTING_KIND_LABEL: Record<ListingKind, string> = {
  STAY: 'Place to stay',
  FOOD: 'Restaurant or café',
  NIGHTLIFE: 'Bar, lounge or club',
  VENUE: 'Event venue',
  ATTRACTION: 'Attraction or outdoors',
  OTHER: 'Place',
};

export const ROOM_KINDS = [
  { value: 'SINGLE', label: 'Single room' },
  { value: 'DOUBLE', label: 'Double room' },
  { value: 'TWIN', label: 'Twin room' },
  { value: 'TRIPLE', label: 'Triple room' },
  { value: 'FAMILY', label: 'Family room' },
  { value: 'SUITE', label: 'Suite' },
  { value: 'STUDIO', label: 'Studio / apartment' },
  { value: 'DORM', label: 'Dormitory bed' },
  { value: 'TENT', label: 'Tent / banda' },
  { value: 'VILLA', label: 'Villa / cottage' },
  { value: 'OTHER', label: 'Other' },
] as const;

export interface Room {
  name?: string;
  kind?: string;
  /** e.g. "1 large double bed", "2 single beds". */
  beds?: string;
  guests?: number | null;
  sizeM2?: number | null;
  price?: number | null;
  currency?: string;
  /** What the price covers: per night, per night with breakfast… */
  priceNote?: string;
  count?: number | null;
  amenities?: string[];
  photos?: string[];
}

/** Rooms as stored (older rows hold plain names). */
export function roomsOf(value: unknown): Room[] {
  const list = Array.isArray(value) ? value : typeof value === 'string' ? safeParse(value, []) : [];
  return (list as unknown[]).map((r) => (typeof r === 'string' ? { name: r } : (r as Room))).filter((r) => r && (r.name || r.kind || r.price));
}

export function detailsOf(value: unknown): Record<string, unknown> {
  if (value && typeof value === 'object' && !Array.isArray(value)) return value as Record<string, unknown>;
  if (typeof value === 'string') return safeParse(value, {}) as Record<string, unknown>;
  return {};
}

function safeParse(value: string, fallback: unknown): unknown {
  try {
    return JSON.parse(value);
  } catch {
    return fallback;
  }
}

export const STAY_FACILITIES = ['Free Wi-Fi', 'Parking', 'Swimming pool', 'Restaurant', 'Bar', 'Breakfast available', 'Room service', '24-hour front desk', 'Airport shuttle', 'Air conditioning', 'Fitness centre', 'Spa', 'Beachfront', 'Garden', 'Terrace', 'Family rooms', 'Non-smoking rooms', 'Laundry', 'Generator / backup power', 'Security', 'Wheelchair accessible', 'Pet friendly', 'Conference room', 'Kids’ play area'];
export const ROOM_AMENITIES = ['Private bathroom', 'Shower', 'Bathtub', 'Hot water', 'Air conditioning', 'Fan', 'Mosquito net', 'TV', 'Free Wi-Fi', 'Desk', 'Wardrobe', 'Minibar', 'Fridge', 'Kettle', 'Balcony', 'Sea view', 'Garden view', 'Kitchenette', 'Safe', 'Towels', 'Toiletries'];
export const FOOD_FEATURES = ['Reservations', 'Outdoor seating', 'Takeaway', 'Delivery', 'Free Wi-Fi', 'Parking', 'Kids friendly', 'Wheelchair accessible', 'Live music', 'Serves alcohol', 'Vegetarian options', 'Vegan options', 'Halal', 'Card payments', 'Mobile money', 'Private dining'];
export const CUISINES = ['Tanzanian', 'Swahili', 'East African', 'Indian', 'Chinese', 'Italian', 'Pizza', 'Seafood', 'Grill / BBQ', 'Fast food', 'Continental', 'Middle Eastern', 'Ethiopian', 'Japanese', 'Thai', 'Café / coffee', 'Bakery', 'Desserts', 'Healthy', 'Fusion'];
export const MEALS = ['Breakfast', 'Brunch', 'Lunch', 'Dinner', 'Late night', 'Drinks'];
export const NIGHTLIFE_FEATURES = ['Live music', 'DJ', 'Dance floor', 'Rooftop', 'Sports screening', 'Karaoke', 'Hookah / shisha', 'Outdoor area', 'VIP area', 'Cocktails', 'Food served', 'Parking', 'Security', 'Card payments', 'Mobile money'];
export const VENUE_FEATURES = ['Sound system', 'Projector / screen', 'Stage', 'Lighting', 'Catering', 'Decor service', 'Tables & chairs', 'Air conditioning', 'Generator / backup power', 'Parking', 'Changing rooms', 'Outdoor space', 'Wi-Fi', 'Security'];
export const VENUE_EVENTS = ['Weddings', 'Conferences', 'Birthdays', 'Corporate events', 'Concerts', 'Exhibitions', 'Graduations', 'Private parties', 'Workshops'];
export const ATTRACTION_FEATURES = ['Guided tours', 'Toilets', 'Parking', 'Food nearby', 'Swimming', 'Hiking', 'Photography', 'Family friendly', 'Wheelchair accessible', 'Shade', 'Changing rooms', 'Lifeguard', 'Picnic area'];
export const PLACE_PAYMENT_METHODS = ['Cash', 'Visa / Mastercard', 'M-Pesa', 'Airtel Money', 'Tigo Pesa / Mixx', 'Bank transfer', 'US dollars accepted'];
export const LANGUAGES = ['English', 'Swahili', 'French', 'Arabic', 'German', 'Italian', 'Chinese', 'Hindi'];

/** The ready message sent to the place's own WhatsApp when someone taps Reserve. */
export function reserveMessage(placeName: string, kind: ListingKind, extra?: { room?: string; date?: string; guests?: number }) {
  const what = kind === 'STAY' ? 'book a room' : kind === 'FOOD' ? 'reserve a table' : kind === 'NIGHTLIFE' ? 'make a reservation' : kind === 'VENUE' ? 'ask about booking your venue' : 'ask about a visit';
  const parts = [`Hello ${placeName}, I saw you on Enhakkore Travel & Impact and would like to ${what}.`];
  if (extra?.room) parts.push(`Room: ${extra.room}.`);
  if (extra?.date) parts.push(`Date: ${extra.date}.`);
  if (extra?.guests) parts.push(`Guests: ${extra.guests}.`);
  return parts.join(' ');
}

export function placeWhatsappLink(number: string, text: string) {
  return `https://wa.me/${number.replace(/\D/g, '')}?text=${encodeURIComponent(text)}`;
}
