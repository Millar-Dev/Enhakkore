/**
 * Enhakkore's worldwide communities (one per interest, for everyone) and the
 * Tanzanian course communities for college students. Each starts empty: no
 * members, messages or activity are invented. Members join, and create more
 * groups inside.
 */

export interface GlobalGroupSpec { name: string; summary: string }
export interface GlobalCommunitySpec {
  key: string;
  name: string;
  /** The Category row it belongs to (matched by name or slug). */
  category: string;
  summary: string;
  /** Words for the cover-photo search on Wikimedia Commons. */
  photo: string;
  tags: string[];
  groups: GlobalGroupSpec[];
}


/**
 * Entertainment: exactly one worldwide community per Entertainment category,
 * like the Gaming Hub's one community per game. No groups: members talk in
 * the community itself. Older communities and groups in these categories
 * are merged into these (their members are added) and hidden.
 */
export const GLOBAL_ENTERTAINMENT: GlobalCommunitySpec[] = [
  { key: 'movies', name: 'Movie and TV Series Community', category: 'Movies & Cinema', photo: 'cinema audience screen', tags: ['movies', 'film', 'cinema', 'tv', 'series', 'bongo movies'], summary: 'Film and series lovers worldwide: new releases, reviews, recommendations and watch parties.', groups: [] },
  { key: 'anime', name: 'Anime and Manga Community', category: 'Anime & Manga', photo: 'anime convention cosplay', tags: ['anime', 'manga'], summary: 'Anime fans and manga readers worldwide: seasons, chapters, recommendations and meetups.', groups: [] },
  { key: 'animation', name: 'Animation and Cartoons Community', category: 'Animation & Cartoons', photo: 'animation studio drawing', tags: ['animation', 'cartoons'], summary: 'Animated films, cartoons and the people who make them.', groups: [] },
  { key: 'music', name: 'Music and Live Shows Community', category: 'Music & Live Shows', photo: 'concert crowd stage lights', tags: ['music', 'concerts', 'bongo flava'], summary: 'Music fans worldwide: new songs, artists, concerts and playlists.', groups: [] },
  { key: 'comedy', name: 'Comedy and Theatre Community', category: 'Comedy & Theatre', photo: 'theatre stage performance', tags: ['comedy', 'theatre', 'stand-up'], summary: 'Stand-up, sketches, theatre and the shows that make us laugh.', groups: [] },
  { key: 'live-performance', name: 'Live Performance and Shows Community', category: 'Live Performance & Shows', photo: 'live performance festival stage', tags: ['live shows', 'festivals', 'performances'], summary: 'Festivals, dance shows, circus and live performances worldwide.', groups: [] },
  { key: 'tv-series', name: 'TV and Digital Entertainment Community', category: 'TV & Digital Entertainment', photo: 'television series watching', tags: ['tv', 'series', 'streaming', 'youtube'], summary: 'TV shows, streaming, online creators and digital entertainment.', groups: [] },
];
/** Entertainment communities take no groups. */
export const isEntertainmentKey = (defaultKey: string | null | undefined) => !!defaultKey && defaultKey.startsWith('GLOBAL:ENT:');

/** The groups every game's worldwide community starts with. */
export const GAME_COMMUNITY_GROUPS: GlobalGroupSpec[] = [
  { name: 'General Chat', summary: 'Say hello and talk about the game.' },
  { name: 'Find Teammates', summary: 'Find a squad, duo partner or friendly opponent.' },
  { name: 'Tips & Strategies', summary: 'Builds, loadouts, tactics and how to improve.' },
  { name: 'Clips & Highlights', summary: 'Share your best moments.' },
  { name: 'Updates & News', summary: 'Patches, events and new seasons.' },
];

/** The groups every course community starts with; members add one per college or year. */
export const COURSE_COMMUNITY_GROUPS: GlobalGroupSpec[] = [
  { name: 'General Chat', summary: 'Meet students of this course across Tanzania.' },
  { name: 'Notes & Past Papers', summary: 'Share notes, summaries and past papers you have the right to share.' },
  { name: 'Exam Preparation', summary: 'Revise together before tests and exams.' },
  { name: 'Internships & Careers', summary: 'Field attachments, internships and first jobs.' },
];

/**
 * Courses studied at Tanzanian universities and colleges, by sector. One
 * community per course, for students of every college. Which college offers
 * which course is not claimed here: students say their college when they
 * create or join a group.
 */
export const TZ_COURSE_SECTORS: { key: string; label: string; icon: string; courses: string[] }[] = [
  { key: 'health', label: 'Health & Medicine', icon: '🩺', courses: ['Medicine (MD)', 'Nursing & Midwifery', 'Pharmacy', 'Clinical Medicine', 'Medical Laboratory Sciences', 'Dental Surgery', 'Public Health', 'Radiography & Imaging', 'Physiotherapy', 'Environmental Health'] },
  { key: 'engineering', label: 'Engineering & Built Environment', icon: '🏗️', courses: ['Civil Engineering', 'Mechanical Engineering', 'Electrical Engineering', 'Computer Engineering', 'Chemical & Process Engineering', 'Mining Engineering', 'Telecommunications Engineering', 'Petroleum Engineering', 'Architecture', 'Quantity Surveying', 'Land Management & Valuation', 'Urban & Regional Planning'] },
  { key: 'ict', label: 'ICT & Computing', icon: '💻', courses: ['Computer Science', 'Information Technology', 'Software Engineering', 'Information Systems', 'Cyber Security', 'Data Science'] },
  { key: 'business', label: 'Business, Finance & Economics', icon: '📊', courses: ['Accounting', 'Banking & Finance', 'Business Administration', 'Procurement & Supply Chain', 'Marketing', 'Human Resource Management', 'Economics', 'Tax Management', 'Insurance & Risk Management', 'Entrepreneurship'] },
  { key: 'law', label: 'Law', icon: '⚖️', courses: ['Law (LLB)'] },
  { key: 'education', label: 'Education', icon: '🍎', courses: ['Education (Arts)', 'Education (Science)', 'Early Childhood Education', 'Special Needs Education'] },
  { key: 'agriculture', label: 'Agriculture, Environment & Wildlife', icon: '🌱', courses: ['Agriculture General', 'Agribusiness', 'Animal Science', 'Veterinary Medicine', 'Food Science & Technology', 'Forestry', 'Environmental Science', 'Wildlife Management'] },
  { key: 'social', label: 'Social Sciences & Humanities', icon: '🌍', courses: ['Sociology', 'Social Work', 'Political Science & Public Administration', 'Development Studies', 'Psychology', 'International Relations', 'History', 'Geography', 'Kiswahili', 'Languages & Linguistics'] },
  { key: 'media', label: 'Media, Arts & Design', icon: '🎨', courses: ['Mass Communication & Journalism', 'Fine & Performing Arts', 'Film & Television', 'Graphic Design'] },
  { key: 'science', label: 'Natural Sciences & Mathematics', icon: '🔬', courses: ['Mathematics', 'Statistics', 'Actuarial Science', 'Physics', 'Chemistry', 'Biology', 'Geology'] },
  { key: 'tourism', label: 'Tourism & Hospitality', icon: '🏨', courses: ['Tourism Management', 'Hospitality & Hotel Management'] },
  { key: 'transport', label: 'Transport & Logistics', icon: '🚚', courses: ['Logistics & Transport Management', 'Aviation', 'Maritime Studies'] },
];

/** Universities and colleges in Tanzania, offered when a student creates a group for their college. */
export const TZ_INSTITUTIONS: { name: string; short: string }[] = [
  { name: 'University of Dar es Salaam', short: 'UDSM' },
  { name: 'Muhimbili University of Health and Allied Sciences', short: 'MUHAS' },
  { name: 'Sokoine University of Agriculture', short: 'SUA' },
  { name: 'University of Dodoma', short: 'UDOM' },
  { name: 'Ardhi University', short: 'ARU' },
  { name: 'Mzumbe University', short: 'MU' },
  { name: 'Open University of Tanzania', short: 'OUT' },
  { name: 'Nelson Mandela African Institution of Science and Technology', short: 'NM-AIST' },
  { name: 'Mbeya University of Science and Technology', short: 'MUST' },
  { name: 'Dar es Salaam Institute of Technology', short: 'DIT' },
  { name: 'Moshi Co-operative University', short: 'MoCU' },
  { name: 'State University of Zanzibar', short: 'SUZA' },
  { name: 'Mwalimu Nyerere Memorial Academy', short: 'MNMA' },
  { name: 'Dar es Salaam University College of Education', short: 'DUCE' },
  { name: 'Mkwawa University College of Education', short: 'MUCE' },
  { name: 'St. Augustine University of Tanzania', short: 'SAUT' },
  { name: 'Tumaini University Makumira', short: 'TUMA' },
  { name: 'Kilimanjaro Christian Medical University College', short: 'KCMUCo' },
  { name: 'Catholic University of Health and Allied Sciences', short: 'CUHAS' },
  { name: "St. John's University of Tanzania", short: 'SJUT' },
  { name: 'Hubert Kairuki Memorial University', short: 'HKMU' },
  { name: 'International Medical and Technological University', short: 'IMTU' },
  { name: 'Muslim University of Morogoro', short: 'MUM' },
  { name: 'Zanzibar University', short: 'ZU' },
  { name: 'University of Arusha', short: 'UoA' },
  { name: 'Teofilo Kisanji University', short: 'TEKU' },
  { name: 'Ruaha Catholic University', short: 'RUCU' },
  { name: 'Mwenge Catholic University', short: 'MWECAU' },
  { name: 'University of Iringa', short: 'UoI' },
  { name: 'Jordan University College', short: 'JUCo' },
  { name: 'Stefano Moshi Memorial University College', short: 'SMMUCo' },
  { name: 'Kampala International University in Tanzania', short: 'KIUT' },
  { name: 'Abdulrahman Al-Sumait University', short: 'SUMAIT' },
  { name: 'Institute of Finance Management', short: 'IFM' },
  { name: 'College of Business Education', short: 'CBE' },
  { name: 'Institute of Accountancy Arusha', short: 'IAA' },
  { name: 'Tanzania Institute of Accountancy', short: 'TIA' },
  { name: 'Institute of Rural Development Planning', short: 'IRDP' },
  { name: 'Institute of Social Work', short: 'ISW' },
  { name: 'Arusha Technical College', short: 'ATC' },
  { name: 'National Institute of Transport', short: 'NIT' },
  { name: 'Eastern Africa Statistical Training Centre', short: 'EASTC' },
  { name: 'College of African Wildlife Management, Mweka', short: 'CAWM' },
  { name: 'Water Institute', short: 'WI' },
  { name: 'Tanzania Public Service College', short: 'TPSC' },
  { name: 'Local Government Training Institute', short: 'LGTI' },
  { name: 'National College of Tourism', short: 'NCT' },
  { name: 'Dar es Salaam Maritime Institute', short: 'DMI' },
  { name: 'Institute of Judicial Administration, Lushoto', short: 'IJA' },
  { name: 'Law School of Tanzania', short: 'LST' },
];

/** Stable keys: worldwide communities and Tanzanian course communities. */
export const globalKey = (kind: 'GAME' | 'ENT' | 'COURSE', key: string) => `GLOBAL:${kind}:${key}`;
export const courseKey = (course: string) => `COURSE:TZ:${course.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')}`;

/**
 * What new members pick after sign-up (Get Started → interests). The names
 * are saved as the member's interests and matched against communities,
 * activities and events for Recommended and Upcoming. `match` words find a
 * real community cover photo for the tile.
 */
export const ONBOARDING_INTERESTS: { title: string; items: { name: string; emoji: string; tone: string; match: string[] }[] }[] = [
  { title: 'Entertainment', items: [
    { name: 'Movies', emoji: '🎬', tone: '#7c2d12', match: ['movies'] },
    { name: 'TV Series', emoji: '📺', tone: '#1e3a8a', match: ['tv series'] },
    { name: 'Anime', emoji: '🍥', tone: '#831843', match: ['anime'] },
    { name: 'Animation', emoji: '🎞️', tone: '#4c1d95', match: ['animation'] },
    { name: 'Music', emoji: '🎵', tone: '#9d174d', match: ['music'] },
    { name: 'Comedy', emoji: '😂', tone: '#a16207', match: ['comedy'] },
    { name: 'Bongo Movies', emoji: '🇹🇿', tone: '#065f46', match: ['bongo', 'swahili'] },
  ] },
  { title: 'Gaming', items: [
    { name: 'Gaming', emoji: '🎮', tone: '#312e81', match: ['gaming'] },
    { name: 'eFootball', emoji: '⚽', tone: '#0c4a6e', match: ['efootball'] },
    { name: 'Free Fire', emoji: '🔥', tone: '#9a3412', match: ['free fire'] },
    { name: 'PUBG Mobile', emoji: '🪂', tone: '#3f3f46', match: ['pubg'] },
    { name: 'Call of Duty', emoji: '🎯', tone: '#1f2937', match: ['call of duty'] },
    { name: 'EA SPORTS FC', emoji: '🏟️', tone: '#14532d', match: ['ea sports fc'] },
  ] },
  { title: 'Sports & fitness', items: [
    { name: 'Football', emoji: '⚽', tone: '#166534', match: ['football'] },
    { name: 'Basketball', emoji: '🏀', tone: '#9a3412', match: ['basketball'] },
    { name: 'Running', emoji: '🏃', tone: '#0f766e', match: ['running'] },
    { name: 'Fitness', emoji: '💪', tone: '#3730a3', match: ['gym', 'fitness'] },
    { name: 'Cycling', emoji: '🚴', tone: '#155e75', match: ['cycling'] },
    { name: 'Swimming', emoji: '🏊', tone: '#1d4ed8', match: ['swimming'] },
  ] },
  { title: 'Going out', items: [
    { name: 'Parties', emoji: '🎉', tone: '#86198f', match: ['party', 'parties'] },
    { name: 'Concerts', emoji: '🎤', tone: '#be185d', match: ['concert', 'music'] },
    { name: 'Birthdays', emoji: '🎂', tone: '#b45309', match: ['birthday'] },
    { name: 'Food', emoji: '🍲', tone: '#9a3412', match: ['food', 'restaurant'] },
    { name: 'Travel', emoji: '✈️', tone: '#0e7490', match: ['travel', 'trip'] },
    { name: 'Safari', emoji: '🦁', tone: '#854d0e', match: ['safari'] },
  ] },
  { title: 'Learning & giving back', items: [
    { name: 'Study groups', emoji: '📚', tone: '#1e40af', match: ['study', 'students'] },
    { name: 'Medicine & health', emoji: '🩺', tone: '#0f766e', match: ['medicine', 'nursing'] },
    { name: 'Engineering', emoji: '🏗️', tone: '#57534e', match: ['engineering'] },
    { name: 'Business', emoji: '💼', tone: '#334155', match: ['business', 'accounting'] },
    { name: 'Tech & coding', emoji: '💻', tone: '#0f172a', match: ['computer', 'tech', 'coding'] },
    { name: 'Volunteering', emoji: '🤝', tone: '#15803d', match: ['volunteer', 'impact'] },
  ] },
];

/**
 * Learning & Skills → Health Courses and Business Courses: one worldwide
 * community per course, for students and graduates everywhere. They start
 * with no groups; members create the groups they need (a college, a year,
 * an exam).
 */
export const GLOBAL_COURSES: { category: 'Health Courses' | 'Business Courses'; photo: string; courses: string[] }[] = [
  {
    category: 'Health Courses',
    photo: 'medical students',
    courses: ['Medicine', 'Nursing & Midwifery', 'Pharmacy', 'Clinical Medicine', 'Medical Laboratory Sciences', 'Dentistry', 'Public Health', 'Radiography & Medical Imaging', 'Physiotherapy', 'Environmental Health', 'Nutrition & Dietetics', 'Optometry', 'Anaesthesia', 'Health Records & Information'],
  },
  {
    category: 'Business Courses',
    photo: 'business students lecture',
    courses: ['Accounting', 'Banking & Finance', 'Business Administration', 'Procurement & Supply Chain', 'Marketing', 'Digital Marketing', 'Human Resource Management', 'Economics', 'Tax Management', 'Insurance & Risk Management', 'Entrepreneurship', 'Project Management', 'Actuarial Science', 'Office Management & Secretarial'],
  },
];

/** The most played games: their communities are listed first in the Gaming Hub, in this order. */
export const TOP_GAME_SLUGS = ['minecraft', 'roblox', 'fortnite'];

/** Game communities with Minecraft, Roblox and Fortnite first; everything else keeps its order. */
export function topGamesFirst<T>(rows: T[], slugOf: (row: T) => string | null | undefined): T[] {
  const rank = (r: T) => { const i = TOP_GAME_SLUGS.indexOf(slugOf(r) ?? ''); return i < 0 ? TOP_GAME_SLUGS.length : i; };
  return rows.map((r, i) => ({ r, i })).sort((a, b) => rank(a.r) - rank(b.r) || a.i - b.i).map((x) => x.r);
}
