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
    blurb: 'Movies, anime, music, comedy and live shows.',
    accent: '#e11d74',
    gradient: 'from-[#ff2d7a] to-[#c2185b]',
    subcategories: ['Movies & Cinema', 'Anime & Manga', 'Animation & Cartoons', 'Music & Live Shows', 'Comedy & Theatre', 'Live Performance & Shows', 'TV & Digital Entertainment'],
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
    subcategories: ['Study Groups', 'Health Courses', 'Business Courses', 'Languages', 'Tech & Coding', 'Business & Careers', 'Workshops', 'Book Clubs', 'Talks & Seminars'],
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

/** Sports with scores (TheSportsDB covers them all); people pick the ones they follow on the scores board. */
export const SCORE_SPORTS = [
  { key: 'football', label: 'Football', emoji: '⚽' },
  { key: 'basketball', label: 'Basketball', emoji: '🏀' },
  { key: 'american-football', label: 'American Football', emoji: '🏈' },
  { key: 'baseball', label: 'Baseball', emoji: '⚾' },
  { key: 'hockey', label: 'Ice Hockey', emoji: '🏒' },
  { key: 'rugby', label: 'Rugby', emoji: '🏉' },
  { key: 'cricket', label: 'Cricket', emoji: '🏏' },
  { key: 'volleyball', label: 'Volleyball', emoji: '🏐' },
  { key: 'handball', label: 'Handball', emoji: '🤾' },
] as const;
export type ScoreSport = (typeof SCORE_SPORTS)[number]['key'];
/** What the scores board shows before someone picks their own sports. */
export const DEFAULT_SCORE_SPORTS: ScoreSport[] = ['football', 'basketball'];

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

/**
 * The subcategories inside each category (Movies & Cinema → Action & Thrillers,
 * Comedy, Horror…). A category's page shows these as chips. A chip lists the
 * groups and communities whose name or description matches one of its words,
 * so it only ever shows what really exists.
 */
export interface CategoryTopic { label: string; match: string[] }
export const CATEGORY_TOPICS: Record<string, CategoryTopic[]> = {
  'Movies & Cinema': [
    { label: 'New Releases', match: ['new release', 'trailer'] },
    { label: 'Reviews', match: ['review', 'recommendation'] },
    { label: 'Action & Thrillers', match: ['action', 'thriller'] },
    { label: 'Comedy', match: ['comedy', 'vichekesho'] },
    { label: 'Horror', match: ['horror'] },
    { label: 'Sci-Fi & Fantasy', match: ['sci-fi', 'science fiction', 'fantasy'] },
    { label: 'Documentaries', match: ['documentar'] },
    { label: 'Bongo Movies', match: ['bongo movie', 'filamu', 'swahili'] },
    { label: 'Hollywood', match: ['hollywood'] },
    { label: 'Bollywood', match: ['bollywood'] },
    { label: 'Nollywood', match: ['nollywood'] },
    { label: 'Watch Parties', match: ['watch together', 'watch part', 'screening'] },
  ],
  'Anime & Manga': [
    { label: 'Shōnen', match: ['shōnen', 'shonen'] },
    { label: 'Seinen', match: ['seinen'] },
    { label: 'Isekai & Fantasy', match: ['isekai', 'fantasy'] },
    { label: 'Romance & Slice of Life', match: ['romance', 'slice of life'] },
    { label: 'Manga', match: ['manga reader', 'chapter'] },
    { label: 'Cosplay & Fan Art', match: ['cosplay', 'fan art'] },
    { label: 'New Seasons', match: ['new release', 'season'] },
    { label: 'Reviews', match: ['review', 'recommendation'] },
  ],
  'Animation & Cartoons': [
    { label: 'Animated Films', match: ['animated film'] },
    { label: 'Cartoons & Kids Shows', match: ['cartoon', 'kids'] },
    { label: 'Animators & Creators', match: ['animator', 'creator'] },
    { label: 'Reviews', match: ['review', 'recommendation'] },
  ],
  'Music & Live Shows': [
    { label: 'New Music', match: ['new music', 'new song'] },
    { label: 'Afrobeats & Amapiano', match: ['afrobeat', 'amapiano'] },
    { label: 'Bongo Flava', match: ['bongo flava', 'singeli', 'taarab'] },
    { label: 'Hip Hop & R&B', match: ['hip hop', 'r&b', 'rap'] },
    { label: 'Gospel', match: ['gospel', 'worship'] },
    { label: 'Concerts', match: ['concert', 'live show'] },
    { label: 'Playlists', match: ['playlist'] },
  ],
  'Comedy & Theatre': [
    { label: 'Stand-up', match: ['stand-up', 'stand up', 'open mic'] },
    { label: 'Theatre & Plays', match: ['theatre', 'play', 'musical'] },
    { label: 'Shows & Tickets', match: ['show', 'ticket'] },
  ],
  'Live Performance & Shows': [
    { label: 'Concerts', match: ['concert'] },
    { label: 'Festivals', match: ['festival'] },
    { label: 'Dance Shows', match: ['dance'] },
    { label: 'Magic & Circus', match: ['magic', 'circus', 'acrobat'] },
  ],
  'TV & Digital Entertainment': [
    { label: 'Drama Series', match: ['drama'] },
    { label: 'K-Drama & Asian Series', match: ['k-drama', 'asian', 'korean'] },
    { label: 'Telenovelas', match: ['telenovela', 'soap'] },
    { label: 'Reality TV', match: ['reality'] },
    { label: 'YouTube & Streaming', match: ['youtube', 'stream', 'podcast'] },
    { label: 'Reviews', match: ['review', 'recommendation'] },
  ],
  'Painting & Drawing': [
    { label: 'Painting', match: ['paint'] }, { label: 'Drawing & Sketching', match: ['draw', 'sketch'] }, { label: 'Digital Art', match: ['digital'] }, { label: 'Beginners', match: ['beginner'] },
  ],
  Photography: [
    { label: 'Portraits', match: ['portrait'] }, { label: 'Street', match: ['street'] }, { label: 'Wildlife & Nature', match: ['wildlife', 'nature', 'landscape'] }, { label: 'Phone Photography', match: ['phone', 'mobile'] }, { label: 'Photo Walks', match: ['photo walk', 'walk'] },
  ],
  'Music Making': [
    { label: 'Producers & Beats', match: ['producer', 'beat'] }, { label: 'Singers', match: ['sing', 'vocal'] }, { label: 'Instruments', match: ['guitar', 'piano', 'drum', 'instrument'] }, { label: 'Songwriting', match: ['songwrit', 'lyric'] },
  ],
  Dance: [
    { label: 'Afro Dance', match: ['afro'] }, { label: 'Hip Hop', match: ['hip hop'] }, { label: 'Salsa & Latin', match: ['salsa', 'latin', 'bachata'] }, { label: 'Traditional', match: ['traditional', 'ngoma'] },
  ],
  'Crafts & Design': [
    { label: 'Fashion & Tailoring', match: ['fashion', 'tailor', 'sew'] }, { label: 'Beadwork & Jewellery', match: ['bead', 'jewel'] }, { label: 'Graphic Design', match: ['graphic'] }, { label: 'Woodwork', match: ['wood'] },
  ],
  'Writing & Poetry': [
    { label: 'Poetry & Spoken Word', match: ['poet', 'spoken word'] }, { label: 'Fiction', match: ['fiction', 'story', 'novel'] }, { label: 'Blogging', match: ['blog'] },
  ],
  'Theatre & Acting': [
    { label: 'Acting', match: ['acting', 'actor'] }, { label: 'Auditions', match: ['audition', 'casting'] }, { label: 'Plays', match: ['play'] },
  ],
  Exhibitions: [
    { label: 'Galleries', match: ['galler'] }, { label: 'Art Fairs', match: ['fair', 'market'] },
  ],
  Languages: [
    { label: 'English', match: ['english'] }, { label: 'Kiswahili', match: ['swahili'] }, { label: 'French', match: ['french', 'français'] }, { label: 'Chinese', match: ['chinese', 'mandarin'] }, { label: 'Arabic', match: ['arabic'] }, { label: 'Conversation Practice', match: ['conversation', 'practice'] },
  ],
  'Tech & Coding': [
    { label: 'Web Development', match: ['web'] }, { label: 'Mobile Apps', match: ['mobile', 'android', 'ios'] }, { label: 'Data & AI', match: ['data', ' ai', 'machine learning'] }, { label: 'Cyber Security', match: ['cyber', 'security'] }, { label: 'Beginners', match: ['beginner'] },
  ],
  'Business & Careers': [
    { label: 'Entrepreneurs', match: ['entrepreneur', 'startup', 'business'] }, { label: 'Jobs & Internships', match: ['job', 'internship', 'career'] }, { label: 'Personal Finance', match: ['finance', 'invest', 'saving'] }, { label: 'Marketing', match: ['marketing'] },
  ],
  'Book Clubs': [
    { label: 'Fiction', match: ['fiction', 'novel'] }, { label: 'Non-fiction', match: ['non-fiction', 'self-help'] }, { label: 'African Writers', match: ['african'] },
  ],
};
