/**
 * The six Experiences categories, in the order the Experiences page shows
 * them, with their subcategories. Records keep pointing at Category rows;
 * Category.experienceSection says which of these six a category belongs to.
 */
export const EXPERIENCE_CATEGORIES = [
  {
    key: 'SPORTS',
    label: 'Sports & Fitness',
    short: 'Sports',
    blurb: 'Stay active, join communities, find teams and take part in exciting activities.',
    accent: '#16a34a',
    gradient: 'from-[#0f9d58] to-[#0b6b3a]',
    subcategories: ['Football', 'Running & Jogging', 'Basketball', 'Tennis', 'Gym & Fitness', 'Cycling', 'Volleyball', 'Swimming', 'Badminton', 'Athletics', 'Boxing', 'Hiking & Outdoors', 'Other Sports'],
  },
  {
    key: 'ENTERTAINMENT',
    label: 'Entertainment',
    short: 'Entertainment',
    blurb: 'Movies, anime, music, comedy, esports and live shows.',
    accent: '#e11d74',
    gradient: 'from-[#ff2d7a] to-[#c2185b]',
    subcategories: ['Movies & Cinema', 'Anime & Manga', 'Animation & Cartoons', 'Music & Live Shows', 'Comedy & Theatre', 'Esports & Spectator Entertainment', 'Live Performance & Shows', 'TV & Digital Entertainment'],
  },
  {
    key: 'ARTS',
    label: 'Arts & Creativity',
    short: 'Arts',
    blurb: 'Paint, shoot, dance, write and make things together.',
    accent: '#7c3aed',
    gradient: 'from-[#8b5cf6] to-[#5b21b6]',
    subcategories: ['Painting & Drawing', 'Photography', 'Music Making', 'Dance', 'Crafts & Design', 'Writing & Poetry', 'Theatre & Acting', 'Exhibitions'],
  },
  {
    key: 'LEARNING',
    label: 'Learning & Skills',
    short: 'Learning',
    blurb: 'Study groups, languages, tech, careers and workshops.',
    accent: '#0284c7',
    gradient: 'from-[#0ea5e9] to-[#1d4ed8]',
    subcategories: ['Study Groups', 'Languages', 'Tech & Coding', 'Business & Careers', 'Workshops', 'Book Clubs', 'Talks & Seminars'],
  },
  {
    key: 'EVENTS',
    label: 'Events',
    short: 'Events',
    blurb: 'Concerts, awards, festivals, conferences, rallies and more.',
    accent: '#f97316',
    gradient: 'from-[#fb923c] to-[#ea580c]',
    subcategories: ['Music & Live Shows', 'Awards & Recognition', 'Government & Official', 'Tourism & Travel Events', 'Private & Social Events', 'Corporate & Business', 'Sports Events', 'Motorsport & Rallies', 'Culture & Lifestyle'],
  },
  {
    key: 'NIGHTLIFE',
    label: 'Social & Nightlife',
    short: 'Nightlife',
    blurb: 'Make plans, meet people and experience the vibe.',
    accent: '#a21caf',
    gradient: 'from-[#c026d3] to-[#581c87]',
    subcategories: ['House Parties', 'Club Nights', 'Rooftop Parties', 'Lounges', 'Brunches', 'Social Meetups', 'Pool Parties', 'Beach Parties', 'Birthday Parties', 'Game Nights', 'Karaoke Nights', 'Boat Parties'],
  },
] as const;

export type ExperienceCategoryKey = (typeof EXPERIENCE_CATEGORIES)[number]['key'];
export const EXPERIENCE_CATEGORY_KEYS = EXPERIENCE_CATEGORIES.map((c) => c.key) as ExperienceCategoryKey[];

/** Social & Nightlife: the seven shown on the main screen; the rest sit under "More". */
export const NIGHTLIFE_MAIN = ['House Parties', 'Club Nights', 'Rooftop Parties', 'Lounges', 'Brunches', 'Social Meetups', 'Pool Parties'] as const;

/** Event categories live as EVENT-kind categories so events keep one record each. */
export const EVENT_CATEGORY_NAMES = EXPERIENCE_CATEGORIES.find((c) => c.key === 'EVENTS')!.subcategories;

/**
 * The national communities Enhakkore creates in every supported country
 * (owned by the Enhakkore account), each with a group per state or region.
 * `name` gets the country appended: "Football Tanzania", "Movies Kenya".
 */
export const DEFAULT_COMMUNITIES = [
  { key: 'football', section: 'SPORTS', category: 'Football', name: 'Football', photo: 'football match' },
  { key: 'running', section: 'SPORTS', category: 'Running & Jogging', name: 'Running & Jogging', photo: 'marathon runners' },
  { key: 'basketball', section: 'SPORTS', category: 'Basketball', name: 'Basketball', photo: 'basketball game' },
  { key: 'tennis', section: 'SPORTS', category: 'Tennis', name: 'Tennis', photo: 'tennis court match' },
  { key: 'volleyball', section: 'SPORTS', category: 'Volleyball', name: 'Volleyball', photo: 'volleyball match' },
  { key: 'cycling', section: 'SPORTS', category: 'Cycling', name: 'Cycling', photo: 'cycling race road' },
  { key: 'swimming', section: 'SPORTS', category: 'Swimming', name: 'Swimming', photo: 'swimming pool race' },
  { key: 'gym', section: 'SPORTS', category: 'Gym & Fitness', name: 'Gym & Fitness', photo: 'gym fitness training' },
  { key: 'movies', section: 'ENTERTAINMENT', category: 'Movies & Cinema', name: 'Movies', photo: 'cinema audience screen' },
] as const;

/** Countries that get the default communities until the team changes the list. */
export const DEFAULT_COMMUNITY_COUNTRIES = ['TZ', 'KE', 'UG', 'RW', 'NG', 'GB'] as const;

/** Leagues and competitions for the football club filters (names only; clubs are added and verified by the team). */
export const FOOTBALL_LEAGUES = [
  { slug: 'premier-league', name: 'Premier League', shortName: 'EPL', country: 'GB', level: 'DOMESTIC' },
  { slug: 'bundesliga', name: 'Bundesliga', shortName: 'Bundesliga', country: 'DE', level: 'DOMESTIC' },
  { slug: 'la-liga', name: 'La Liga', shortName: 'La Liga', country: 'ES', level: 'DOMESTIC' },
  { slug: 'serie-a', name: 'Serie A', shortName: 'Serie A', country: 'IT', level: 'DOMESTIC' },
  { slug: 'ligue-1', name: 'Ligue 1', shortName: 'Ligue 1', country: 'FR', level: 'DOMESTIC' },
  { slug: 'tanzania-premier-league', name: 'Tanzania Premier League', shortName: 'NBC PL', country: 'TZ', level: 'DOMESTIC' },
  { slug: 'kenyan-premier-league', name: 'Kenyan Premier League', shortName: 'KPL', country: 'KE', level: 'DOMESTIC' },
  { slug: 'uganda-premier-league', name: 'Uganda Premier League', shortName: 'UPL', country: 'UG', level: 'DOMESTIC' },
  { slug: 'nigeria-premier-football-league', name: 'Nigeria Premier Football League', shortName: 'NPFL', country: 'NG', level: 'DOMESTIC' },
  { slug: 'south-african-premiership', name: 'South African Premiership', shortName: 'PSL', country: 'ZA', level: 'DOMESTIC' },
  { slug: 'caf-champions-league', name: 'CAF Champions League', shortName: 'CAF CL', country: null, level: 'CONTINENTAL' },
  { slug: 'caf-confederation-cup', name: 'CAF Confederation Cup', shortName: 'CAF CC', country: null, level: 'CONTINENTAL' },
  { slug: 'uefa-champions-league', name: 'UEFA Champions League', shortName: 'UCL', country: null, level: 'CONTINENTAL' },
  { slug: 'uefa-europa-league', name: 'UEFA Europa League', shortName: 'UEL', country: null, level: 'CONTINENTAL' },
  { slug: 'tff-championship', name: 'TFF Championship', shortName: 'Championship', country: 'TZ', level: 'DOMESTIC' },
  { slug: 'fa-cup', name: 'FA Cup', shortName: 'FA Cup', country: 'GB', level: 'CUP' },
  { slug: 'copa-del-rey', name: 'Copa del Rey', shortName: 'Copa del Rey', country: 'ES', level: 'CUP' },
  { slug: 'coppa-italia', name: 'Coppa Italia', shortName: 'Coppa Italia', country: 'IT', level: 'CUP' },
  { slug: 'dfb-pokal', name: 'DFB-Pokal', shortName: 'DFB-Pokal', country: 'DE', level: 'CUP' },
  { slug: 'coupe-de-france', name: 'Coupe de France', shortName: 'Coupe de France', country: 'FR', level: 'CUP' },
  { slug: 'tanzania-fa-cup', name: 'Tanzania FA Cup', shortName: 'Federation Cup', country: 'TZ', level: 'CUP' },
  { slug: 'fifa-world-cup', name: 'FIFA World Cup', shortName: 'World Cup', country: null, level: 'INTERNATIONAL' },
  { slug: 'africa-cup-of-nations', name: 'Africa Cup of Nations', shortName: 'AFCON', country: null, level: 'INTERNATIONAL' },
  { slug: 'fifa-club-world-cup', name: 'FIFA Club World Cup', shortName: 'Club World Cup', country: null, level: 'INTERNATIONAL' },
] as const;

/** All Leagues filter: International, Continental, National (domestic leagues). Cups are under Competitions. */
export const LEAGUE_LEVEL_LABEL: Record<string, string> = { INTERNATIONAL: 'International', CONTINENTAL: 'Continental', DOMESTIC: 'National', CUP: 'Cup' };

/**
 * Topic groups made inside each national community, besides the regional
 * groups ("Local groups"). `{s}` is the sport or interest name.
 */
export const DEFAULT_TOPIC_GROUPS: Record<string, { name: string; summary: string }[]> = {
  team: [
    { name: 'Matchmaking', summary: 'Find opponents, teammates and friendly games near you.' },
    { name: 'Players Network', summary: 'Meet {s} players, share contacts and form teams.' },
    { name: 'Training & Tips', summary: 'Drills, fitness, coaching tips and training sessions.' },
    { name: 'General {s}', summary: 'Everything {s}: news, chat and questions.' },
    { name: 'Leagues & Tournaments', summary: 'Local leagues, cups and tournaments — announcements and entries.' },
  ],
  endurance: [
    { name: 'Training Partners', summary: 'Find people to train with at your pace.' },
    { name: 'Training & Tips', summary: 'Plans, technique, kit and recovery tips.' },
    { name: 'General {s}', summary: 'Everything {s}: news, chat and questions.' },
    { name: 'Races & Events', summary: 'Upcoming races, sportives and events.' },
  ],
  gym: [
    { name: 'Workout Partners', summary: 'Find a training buddy near you.' },
    { name: 'Training & Tips', summary: 'Programmes, form checks, nutrition and recovery.' },
    { name: 'General {s}', summary: 'Everything fitness: news, chat and questions.' },
    { name: 'Challenges', summary: 'Monthly challenges and progress check-ins.' },
  ],
  movies: [
    { name: 'General Movies', summary: 'Talk about anything film and TV.' },
    { name: 'Reviews & Recommendations', summary: 'What to watch next, and what to skip.' },
    { name: 'Movie Nights & Screenings', summary: 'Screenings, premieres and watch parties near you.' },
    { name: 'Filmmakers & Creators', summary: 'Local filmmakers, actors and creators.' },
  ],
};
export const TOPIC_KIND: Record<string, string> = { football: 'team', basketball: 'team', volleyball: 'team', tennis: 'team', running: 'endurance', cycling: 'endurance', swimming: 'endurance', gym: 'gym', movies: 'movies' };
