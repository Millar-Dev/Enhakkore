/**
 * Bootstrap — the real starting content, loaded on every deploy.
 *
 * Unlike seed.ts (fictional demonstration data for development), everything
 * here is genuine: the countries list, the categories the owner asked for,
 * Enhakkore's own trips as they were published in the site's content files,
 * the Mkuranga outreach with its photographs, the donation account supplied,
 * and the site's own logos and media registered in the library.
 *
 * It is safe to run any number of times. Each block runs once — recorded by a
 * marker in PlatformSetting — and only creates what is missing, so it never
 * overwrites an edit the owner has made in the control centre, and never
 * brings back something the owner deliberately deleted.
 *
 * It also creates the owner's account from OWNER_EMAIL / OWNER_PASSWORD when
 * those are set and no real owner exists yet.
 */
import crypto from 'node:crypto';
import bcrypt from 'bcryptjs';
import { PrismaClient } from '@prisma/client';
import { retireSampleOwner } from '../src/lib/sampleOwner';
import { ensureOwnerEverywhere } from '../src/services/ownerPresence';
import { seedEventTaxonomy } from '../src/services/eventTaxonomy';
import { ensureBanners } from '../src/services/experienceBanners';
import { COUNTRIES, DEFAULT_ROLES, EXPERIENCE_CATEGORIES, EXPERIENCE_SUBCATEGORIES, EXPLORE_SECTIONS, FOOTBALL_LEAGUES, slugify } from '@enhakkore/shared';

const prisma = new PrismaClient();

/**
 * WSC is part of Enhakkore Impact, not a separate organisation. Rewrites the
 * earlier wording in records already in the database — only where the text is
 * still exactly what the bootstrap wrote, so the owner's own edits are kept.
 */
async function wscWording() {
  const replacements: [string, string][] = [
    ['This was Enhakkore’s own community outreach, carried out with the people who travel with us and with WSC.', 'This was Enhakkore’s own community outreach through WSC — We Save Children, part of Enhakkore Impact — carried out with the people who travel with us.'],
  ];
  for (const project of await prisma.impactProject.findMany({ select: { id: true, description: true, partnerNote: true } })) {
    let description = project.description;
    for (const [from, to] of replacements) description = description.replace(from, to);
    const partnerNote = project.partnerNote === 'Carried out together with WSC. WSC is its own charity group, not a part of Enhakkore.' ? 'WSC — We Save Children is an initiative within Enhakkore Impact.' : project.partnerNote;
    if (description !== project.description || partnerNote !== project.partnerNote) await prisma.impactProject.update({ where: { id: project.id }, data: { description, partnerNote } });
  }
  for (const trip of await prisma.trip.findMany({ select: { id: true, summary: true, description: true } })) {
    const fix = (text: string) => text.replace('Built for a group of twenty-eight, and run by Enhakkore together with WSC.', 'Built for a group of twenty-eight, and run by Enhakkore.');
    if (fix(trip.summary) !== trip.summary || fix(trip.description) !== trip.description) await prisma.trip.update({ where: { id: trip.id }, data: { summary: fix(trip.summary), description: fix(trip.description) } });
  }
  // Saved settings that still hold the old default wording.
  const oldIntro = 'WSC — We Save Children — is a charity group working so that no child grows up in poverty. Enhakkore’s impact work is carried out together with WSC. WSC is its own organisation, not a part of Enhakkore.';
  const impactRow = await prisma.platformSetting.findUnique({ where: { key: 'site.impact' } });
  if (impactRow?.value.includes(oldIntro.slice(0, 60))) {
    const value = JSON.parse(impactRow.value) as Record<string, unknown>;
    if (value.wscIntro === oldIntro) {
      value.wscIntro = 'WSC — We Save Children — is an initiative within Enhakkore Impact, working so that no child grows up in poverty.';
      await prisma.platformSetting.update({ where: { key: 'site.impact' }, data: { value: JSON.stringify(value) } });
    }
  }
  const heroRow = await prisma.platformSetting.findUnique({ where: { key: 'site.homepage' } });
  if (heroRow) {
    const value = JSON.parse(heroRow.value) as { hero?: Record<string, string> };
    if (value.hero && value.hero.title === 'Travel Further. Connect Deeper. Create Impact.' && value.hero.primaryLabel === 'Explore the World') {
      value.hero = { ...value.hero, eyebrow: 'Travel · Experiences · Community · Impact', title: 'Explore Experiences. Create Impact.', subtitle: 'Discover remarkable places, join activities, travel with purpose and connect with people across Tanzania and beyond.', primaryLabel: 'Explore Now', secondaryLabel: 'Discover Experiences', secondaryHref: '/experiences' };
      await prisma.platformSetting.update({ where: { key: 'site.homepage' }, data: { value: JSON.stringify(value) } });
    }
  }
  const homeRow = await prisma.platformSetting.findUnique({ where: { key: 'site.homepage' } });
  if (homeRow?.value.includes('Community projects with WSC — We Save Children.')) {
    await prisma.platformSetting.update({ where: { key: 'site.homepage' }, data: { value: homeRow.value.replace('Community projects with WSC — We Save Children.', 'Enhakkore Impact — including WSC, We Save Children.') } });
  }
}

async function once(key: string, work: () => Promise<void>) {
  const marker = `bootstrap.${key}`;
  if (await prisma.platformSetting.findUnique({ where: { key: marker } })) return;
  await work();
  await prisma.platformSetting.upsert({ where: { key: marker }, create: { key: marker, value: new Date().toISOString() }, update: {} });
  console.log(`› bootstrap: ${key}`);
}

/* ------------------------------- Geography -------------------------------- */

async function countries() {
  const existing = new Set((await prisma.country.findMany({ select: { code: true } })).map((row) => row.code));
  for (const country of COUNTRIES) {
    if (existing.has(country.code)) continue;
    await prisma.country.create({
      data: {
        code: country.code,
        name: country.name,
        slug: slugify(country.name) || country.code.toLowerCase(),
        region: country.region || null,
        currency: country.currency,
        timezone: country.timezone,
        latitude: country.latitude,
        longitude: country.longitude,
        featured: country.code === 'TZ',
        status: 'PUBLISHED',
      },
    });
  }
}

const CITIES = [
  { country: 'TZ', name: 'Dar es Salaam', latitude: -6.79, longitude: 39.21, featured: true, summary: 'Where the Enhakkore community starts: the coast, the city and everything happening in it.' },
  { country: 'TZ', name: 'Arusha', latitude: -3.37, longitude: 36.68, featured: true, summary: null },
  { country: 'TZ', name: 'Mkuranga', latitude: -7.12, longitude: 39.2, featured: false, summary: null },
];

async function cities() {
  for (const city of CITIES) {
    const country = await prisma.country.findUnique({ where: { code: city.country } });
    if (!country) continue;
    const slug = slugify(city.name);
    const found = await prisma.city.findUnique({ where: { countryId_slug: { countryId: country.id, slug } } });
    if (found) continue;
    await prisma.city.create({
      data: { countryId: country.id, name: city.name, slug, latitude: city.latitude, longitude: city.longitude, featured: city.featured, summary: city.summary },
    });
  }
}

/* -------------------------------- Categories ------------------------------- */

type CategorySeed = { kind: string; group: string | null; name: string; icon?: string; featured?: boolean };

const CATEGORIES: CategorySeed[] = [
  // Sports first, with basketball as a main category of its own.
  { kind: 'ACTIVITY', group: 'Sports', name: 'Basketball', icon: '🏀', featured: true },
  { kind: 'ACTIVITY', group: 'Sports', name: 'Football', icon: '⚽', featured: true },
  { kind: 'ACTIVITY', group: 'Sports', name: 'Tennis', icon: '🎾' },
  { kind: 'ACTIVITY', group: 'Sports', name: 'Volleyball', icon: '🏐' },
  { kind: 'ACTIVITY', group: 'Sports', name: 'Badminton', icon: '🏸' },
  { kind: 'ACTIVITY', group: 'Sports', name: 'Swimming', icon: '🏊' },
  { kind: 'ACTIVITY', group: 'Sports', name: 'Other sports', icon: '🏅' },
  { kind: 'ACTIVITY', group: 'Fitness & outdoors', name: 'Running', icon: '🏃', featured: true },
  { kind: 'ACTIVITY', group: 'Fitness & outdoors', name: 'Jogging', icon: '👟' },
  { kind: 'ACTIVITY', group: 'Fitness & outdoors', name: 'Walking', icon: '🚶' },
  { kind: 'ACTIVITY', group: 'Fitness & outdoors', name: 'Roller skating', icon: '🛼' },
  { kind: 'ACTIVITY', group: 'Fitness & outdoors', name: 'Cycling', icon: '🚴', featured: true },
  { kind: 'ACTIVITY', group: 'Fitness & outdoors', name: 'Hiking', icon: '🥾', featured: true },
  { kind: 'ACTIVITY', group: 'Fitness & outdoors', name: 'Outdoor workouts', icon: '💪' },
  { kind: 'ACTIVITY', group: 'Console gaming', name: 'PlayStation', icon: '🎮', featured: true },
  { kind: 'ACTIVITY', group: 'Console gaming', name: 'EA SPORTS FC', icon: '🎮' },
  { kind: 'ACTIVITY', group: 'Console gaming', name: 'FIFA', icon: '🎮' },
  { kind: 'ACTIVITY', group: 'Console gaming', name: 'eFootball', icon: '🎮' },
  { kind: 'ACTIVITY', group: 'Console gaming', name: 'Mortal Kombat', icon: '🎮' },
  { kind: 'ACTIVITY', group: 'Console gaming', name: 'Call of Duty', icon: '🎮' },
  { kind: 'ACTIVITY', group: 'Console gaming', name: 'Other multiplayer games', icon: '🕹️' },
  { kind: 'ACTIVITY', group: 'Online & mobile gaming', name: 'PUBG Mobile', icon: '📱', featured: true },
  { kind: 'ACTIVITY', group: 'Online & mobile gaming', name: 'Call of Duty Mobile', icon: '📱' },
  { kind: 'ACTIVITY', group: 'Online & mobile gaming', name: 'Mobile Legends', icon: '📱' },
  { kind: 'ACTIVITY', group: 'Online & mobile gaming', name: 'eFootball Mobile', icon: '📱' },
  { kind: 'ACTIVITY', group: 'Online & mobile gaming', name: 'Other mobile games', icon: '📱' },

  { kind: 'PLACE', group: 'Stay', name: 'Hotels', icon: '🏨', featured: true },
  { kind: 'PLACE', group: 'Stay', name: 'Resorts', icon: '🌴' },
  { kind: 'PLACE', group: 'Stay', name: 'Lodges', icon: '🛖' },
  { kind: 'PLACE', group: 'Stay', name: 'Guesthouses', icon: '🏡' },
  { kind: 'PLACE', group: 'Stay', name: 'Villas', icon: '🏠' },
  { kind: 'PLACE', group: 'Eat & drink', name: 'Restaurants', icon: '🍽️', featured: true },
  { kind: 'PLACE', group: 'Eat & drink', name: 'Cafés', icon: '☕' },
  { kind: 'PLACE', group: 'Eat & drink', name: 'Lounges', icon: '🛋️' },
  { kind: 'PLACE', group: 'Beaches & water', name: 'Beaches', icon: '🏖️', featured: true },
  { kind: 'PLACE', group: 'Beaches & water', name: 'Swimming pools', icon: '🏊' },
  { kind: 'PLACE', group: 'Beaches & water', name: 'Beach clubs', icon: '🍹' },
  { kind: 'PLACE', group: 'Going out', name: 'Nightlife', icon: '🌙', featured: true },
  { kind: 'PLACE', group: 'Going out', name: 'Entertainment venues', icon: '🎭' },
  { kind: 'PLACE', group: 'See & do', name: 'Attractions', icon: '📍', featured: true },
  { kind: 'PLACE', group: 'See & do', name: 'Cultural sites', icon: '🏛️' },
  { kind: 'PLACE', group: 'See & do', name: 'Shopping', icon: '🛍️' },
  { kind: 'PLACE', group: 'See & do', name: 'Hidden gems', icon: '💎', featured: true },
  { kind: 'PLACE', group: 'See & do', name: 'Other interesting places', icon: '✨' },

  { kind: 'EXPERIENCE', group: null, name: 'Cooking classes', icon: '👩‍🍳' },
  { kind: 'EXPERIENCE', group: null, name: 'Cultural experiences', icon: '🪘' },
  { kind: 'EXPERIENCE', group: null, name: 'Guided tours', icon: '🧭' },
  { kind: 'EXPERIENCE', group: null, name: 'Boat trips', icon: '⛵' },
  { kind: 'EXPERIENCE', group: null, name: 'Snorkelling', icon: '🤿' },
  { kind: 'EXPERIENCE', group: null, name: 'Hiking', icon: '🥾' },
  { kind: 'EXPERIENCE', group: null, name: 'Safaris', icon: '🦒' },
  { kind: 'EXPERIENCE', group: null, name: 'Workshops', icon: '🛠️' },
  { kind: 'EXPERIENCE', group: null, name: 'Photography tours', icon: '📷' },
  { kind: 'EXPERIENCE', group: null, name: 'Food experiences', icon: '🍲' },
  { kind: 'EXPERIENCE', group: null, name: 'Adventure activities', icon: '🧗' },
  { kind: 'EXPERIENCE', group: null, name: 'Community experiences', icon: '🤝' },

  { kind: 'EVENT', group: null, name: 'Parties', icon: '🎉' },
  { kind: 'EVENT', group: null, name: 'Silent parties', icon: '🎧' },
  { kind: 'EVENT', group: null, name: 'Halloween events', icon: '🎃' },
  { kind: 'EVENT', group: null, name: 'Costume events', icon: '🎭' },
  { kind: 'EVENT', group: null, name: 'Music events', icon: '🎵' },
  { kind: 'EVENT', group: null, name: 'Cultural festivals', icon: '🪘' },
  { kind: 'EVENT', group: null, name: 'Games', icon: '🎲' },
  { kind: 'EVENT', group: null, name: 'Social gatherings', icon: '🥂' },
  { kind: 'EVENT', group: null, name: 'Entertainment', icon: '🎤' },
  { kind: 'EVENT', group: null, name: 'Other events', icon: '📅' },
];

async function categories() {
  for (const [index, category] of CATEGORIES.entries()) {
    const slug = slugify(category.name);
    const found = await prisma.category.findUnique({ where: { kind_slug: { kind: category.kind, slug } } });
    if (found) continue;
    await prisma.category.create({
      data: {
        kind: category.kind,
        name: category.name,
        slug,
        group: category.group,
        icon: category.icon ?? null,
        featured: category.featured ?? false,
        sortOrder: index,
      },
    });
  }
}

/* --------------------------- The Enhakkore operator ------------------------- */

/**
 * Enhakkore's own trips need an operator record like any other. Its account
 * cannot sign in: the password is a random value nobody knows. The team runs
 * these trips from the control centre instead.
 */
async function enhakkoreOperator(): Promise<string> {
  const found = await prisma.organizer.findUnique({ where: { slug: 'enhakkore' } });
  if (found) return found.id;
  const user = await prisma.user.create({
    data: {
      email: 'travel@enhakkore.internal',
      name: 'Enhakkore Travel',
      passwordHash: await bcrypt.hash(crypto.randomBytes(48).toString('hex'), 10),
      role: 'ORGANIZER',
      country: 'Tanzania',
      city: 'Dar es Salaam',
      profileVisibility: 'HIDDEN',
      organizer: {
        create: {
          companyName: 'Enhakkore Travel & Impact',
          slug: 'enhakkore',
          tagline: 'Explore. Connect. Create impact.',
          country: 'Tanzania',
          city: 'Dar es Salaam',
          verificationStatus: 'VERIFIED',
          commissionRate: 0,
        },
      },
    },
    include: { organizer: true },
  });
  return user.organizer!.id;
}

async function destination(name: string, slug: string, latitude: number, longitude: number) {
  const found = await prisma.destination.findUnique({ where: { slug } });
  if (found) return found.id;
  return (await prisma.destination.create({ data: { name, slug, country: 'Tanzania', continent: 'Africa', latitude, longitude } })).id;
}

const ARUSHA_GALLERY = [
  { src: '/packages/arusha/napuru-waterfalls.webp', alt: 'Napuru Waterfalls, Arusha', credit: 'Tobias Kasambala', licence: 'CC BY-SA 4.0', source: 'https://commons.wikimedia.org/wiki/File:Napuru_waterfalls.jpg' },
  { src: '/packages/arusha/mount-meru.webp', alt: 'Mount Meru', credit: 'AmyAbroad', licence: 'CC BY-SA 4.0', source: 'https://commons.wikimedia.org/wiki/File:Mount_Meru_Tanzania_July_2025.jpg' },
  { src: '/packages/arusha/cultural-heritage-centre.webp', alt: 'Cultural Heritage Centre, Arusha', credit: 'George Lamson', licence: 'CC BY-SA 2.0', source: 'https://commons.wikimedia.org/wiki/File:Arusha_Cultural_Heritage_Centre.jpg' },
  { src: '/packages/arusha/arusha-city.webp', alt: 'Arusha', credit: 'Halidtz', licence: 'CC BY-SA 4.0', source: 'https://commons.wikimedia.org/wiki/File:Arusha_City_view.jpg' },
  { src: '/packages/arusha/chemka-1.webp', alt: 'Chemka / Kikuletwa Hot Springs', credit: 'Snomwajay', licence: 'CC BY-SA 4.0', source: 'https://commons.wikimedia.org/wiki/File:Chemka_Hot_Springs_01.jpg' },
  { src: '/packages/arusha/chemka-2.webp', alt: 'Chemka / Kikuletwa Hot Springs', credit: 'Daniel Msirikale', licence: 'CC BY-SA 4.0', source: 'https://commons.wikimedia.org/wiki/File:Chemka_Hot_Springs_6.jpg' },
];

/** Noon UTC, so a date never shifts to the day before in any time zone. */
const day = (iso: string) => new Date(`${iso}T12:00:00.000Z`);

/**
 * Arusha Escape and Napuru Gateway, moved from apps/web/src/content into the
 * database so the owner can edit them. Every detail is copied from those files
 * as they were — nothing added. Seats already taken start at zero: the team
 * sets them from the control centre if places were sold by WhatsApp or phone.
 */
async function trips() {
  const organizerId = await enhakkoreOperator();
  const tz = await prisma.country.findUnique({ where: { code: 'TZ' } });
  const arushaCity = tz ? await prisma.city.findUnique({ where: { countryId_slug: { countryId: tz.id, slug: 'arusha' } } }) : null;

  if (!(await prisma.trip.findUnique({ where: { slug: 'arusha-escape' } }))) {
    const trip = await prisma.trip.create({
      data: {
        organizerId,
        destinationId: await destination('Arusha', 'arusha-tz', -3.37, 36.68),
        countryId: tz?.id ?? null,
        cityId: arushaCity?.id ?? null,
        title: 'Arusha Escape',
        subtitle: 'Adventure, Culture & Impact',
        slug: 'arusha-escape',
        type: 'GROUP',
        status: 'PUBLISHED',
        publishedAt: new Date(),
        summary:
          'Three days away from the coast, in the green shadow of Mount Meru. A long road north with the people you will spend the weekend with, a day of waterfalls, craft and market colour in Arusha, and a last morning in the warm, impossibly clear water at Chemka before the journey home.',
        description:
          'Three days away from the coast, in the green shadow of Mount Meru. A long road north with the people you will spend the weekend with, a day of waterfalls, craft and market colour in Arusha, and a last morning in the warm, impossibly clear water at Chemka before the journey home. Built for a group of twenty-eight, and run by Enhakkore.',
        destinationLabel: 'Arusha, Tanzania',
        departureCity: 'Dar es Salaam, Tanzania',
        meetingPoint: 'Mlimani City, Dar es Salaam',
        durationDays: 3,
        durationNights: 2,
        basePrice: 270_000,
        currency: 'TZS',
        priceTiers: JSON.stringify([
          { label: 'Tanzanian resident', note: 'Residents of Tanzania', amount: 270_000, currency: 'TZS' },
          { label: 'International visitor', note: 'Non-residents', amount: 25_000, currency: 'USD' },
        ]),
        heroImage: ARUSHA_GALLERY[0]!.src,
        gallery: JSON.stringify(ARUSHA_GALLERY.map((item) => item.src)),
        galleryItems: JSON.stringify(ARUSHA_GALLERY),
        accommodation: 'Two nights in Arusha.',
        transport: 'Return road transport from Dar es Salaam, and travel between the stops.',
        includes: JSON.stringify([
          'Accommodation — two nights in Arusha',
          'Transport — return road transport from Dar es Salaam, and travel between the stops',
          'Meals across the three days',
          'Entry fees to the sites on the itinerary',
          'Guiding fees throughout the weekend',
          'Swimming at Chemka hot springs, and the group games on the last day',
        ]),
        toConfirm: JSON.stringify(['The evening at ACES — subject to confirming the venue and access arrangements.']),
        paymentInstructions:
          'Please contact the trip organiser to confirm availability and payment instructions before sending money. Submit your payment confirmation using the official booking contact.',
        paymentOptions: JSON.stringify([
          { method: 'Vodacom M-Pesa', kind: 'Lipa number', number: '58475848', name: 'Marystella Kirati' },
          { method: 'Vodacom M-Pesa', kind: 'M-Pesa number', number: '0750998996', name: 'Neema Maganga' },
        ]),
        departures: {
          create: { startDate: day('2026-12-18'), endDate: day('2026-12-20'), capacity: 28, status: 'OPEN', expectedParticipants: 28 },
        },
        itinerary: {
          create: [
            {
              dayNumber: 1,
              label: 'Friday, 18 December',
              title: 'Dar es Salaam to Arusha',
              summary: 'The group meets, the road north begins, and the weekend starts over a briefing.',
              stops: JSON.stringify([
                { name: 'Mlimani City, Dar es Salaam', detail: 'Meeting point for the group before departure.' },
                { name: 'Travel to Arusha', detail: 'The journey north, together.' },
                { name: 'Check in and trip briefing', detail: 'Settle in, rest, meet the other travellers and run through the plan for the weekend.' },
              ]),
              activities: JSON.stringify(['Mlimani City, Dar es Salaam', 'Travel to Arusha', 'Check in and trip briefing']),
            },
            {
              dayNumber: 2,
              label: 'Saturday, 19 December',
              title: 'Adventure, Culture & Arusha City',
              summary: 'Waterfalls and a nature walk in the morning, craft and market colour in the afternoon.',
              stops: JSON.stringify([
                { name: 'Meru Eco Camp', detail: 'The day starts in the green country below Mount Meru.' },
                { name: 'Napuru Waterfalls', detail: 'A nature walk and hike to the falls.' },
                { name: 'Cultural Heritage Centre', detail: 'Tanzanian art, craft and history under one roof.' },
                { name: 'Maasai Market', detail: 'Colour, cloth and beadwork — and room to bargain.' },
                { name: 'Evening at ACES', detail: 'An evening outing to finish the day. Venue and access arrangements still to be confirmed.', provisional: true },
              ]),
              activities: JSON.stringify(['Meru Eco Camp', 'Napuru Waterfalls', 'Cultural Heritage Centre', 'Maasai Market', 'Evening at ACES']),
            },
            {
              dayNumber: 3,
              label: 'Sunday, 20 December',
              title: 'Crafts, Nature & Return',
              summary: 'Artisan workshops, the clear water at Chemka, then the road home.',
              stops: JSON.stringify([
                { name: 'Shanga', detail: 'Artisan glass, beadwork and weaving, made by a workshop built around social impact.' },
                { name: 'Chemka / Kikuletwa Hot Springs', detail: 'Warm, startlingly clear water under fig roots. Swimming, photographs and nothing to rush for.' },
                { name: 'Group games and bonding', detail: 'The part of a trip people actually remember.' },
                { name: 'Return to Dar es Salaam', detail: 'The journey home.' },
              ]),
              activities: JSON.stringify(['Shanga', 'Chemka / Kikuletwa Hot Springs', 'Group games and bonding', 'Return to Dar es Salaam']),
            },
          ],
        },
      },
    });
    console.log(`  › trip ${trip.slug}`);
  }

  if (!(await prisma.trip.findUnique({ where: { slug: 'napuru-gateway' } }))) {
    const trip = await prisma.trip.create({
      data: {
        organizerId,
        destinationId: await destination('Arusha', 'arusha-tz', -3.37, 36.68),
        countryId: tz?.id ?? null,
        cityId: arushaCity?.id ?? null,
        title: 'Napuru Gateway',
        subtitle: 'A day at the waterfalls',
        slug: 'napuru-gateway',
        type: 'ADVENTURE',
        status: 'PUBLISHED',
        publishedAt: new Date(),
        summary: 'A day out to Napuru — the walk in through green country, the falls themselves, and a meal together.',
        description:
          'A day out to Napuru — the walk in through green country, the falls themselves, and a meal together. One day, one price, and a small group travelling as one.',
        destinationLabel: 'Napuru, Arusha',
        durationDays: 1,
        durationNights: 0,
        basePrice: 35_000,
        currency: 'TZS',
        // No photograph of this day was supplied; this is a licensed photograph
        // of Napuru Waterfalls, credited below. Replace it with your own.
        heroImage: ARUSHA_GALLERY[0]!.src,
        gallery: JSON.stringify([ARUSHA_GALLERY[0]!.src]),
        galleryItems: JSON.stringify([ARUSHA_GALLERY[0]]),
        includes: JSON.stringify(['Transport', 'One meal', 'The planned activity', 'Guiding fees']),
        paymentOptions: JSON.stringify([{ method: '', kind: 'Payment number', number: '255745341440', name: '' }]),
        // The number of places was never published; the date has passed, so
        // the departure is closed and its seat count is not shown anywhere.
        departures: { create: { startDate: day('2026-10-24'), endDate: day('2026-10-24'), capacity: 1, status: 'CLOSED' } },
      },
    });
    console.log(`  › trip ${trip.slug}`);
  }
}

/* --------------------------------- Impact --------------------------------- */

const MKURANGA_PHOTOS = [
  ['bus', 'Travelling down to Mkuranga together'],
  ['travelling', 'The team on the road from Dar es Salaam'],
  ['village', 'Arriving at Hoyoyo village, Mkuranga'],
  ['welcome', 'Children and volunteers gathered on arrival'],
  ['arrival-crowd', 'The group gathering at the village'],
  ['meal-served', 'Plates prepared for the shared meal'],
  ['plates', 'Sharing out the food'],
  ['meal-shared', 'The meal shared together on mats under the trees'],
  ['eating', 'Children eating together on the mats'],
  ['gathering', 'Children and volunteers under the trees'],
  ['under-trees', 'The group together under the trees'],
  ['together', 'The group during the afternoon'],
  ['afternoon', 'The afternoon at the village'],
  ['crowd-wide', 'The gathering at Hoyoyo village'],
  ['group', 'The whole group under the trees'],
  ['group-photo', 'Everyone together for a group photograph'],
  ['farewell', 'Waving at the end of the day'],
  ['waving', 'Waving as the day ends'],
] as const;

async function impact() {
  if (await prisma.impactProject.findUnique({ where: { slug: 'mkuranga-outreach' } })) return;
  await prisma.impactProject.create({
    data: {
      title: 'Mkuranga Community Outreach',
      slug: 'mkuranga-outreach',
      category: 'COMMUNITY',
      status: 'COMPLETED',
      summary:
        'A day spent with children at Hoyoyo village in Mkuranga — travelling down together, sharing a meal, and spending the afternoon with the community.',
      description: [
        'The team travelled from Dar es Salaam to Hoyoyo village in Mkuranga for the day. What had been planned on paper turned into something simpler once everyone arrived: a large group of children, a shade of trees, and an afternoon together.',
        'Food was prepared and shared on mats in the open. The children ate together, the volunteers served and sat with them, and the afternoon carried on from there — the kind of day that is easier to show in photographs than to describe.',
        'This was Enhakkore’s own community outreach through WSC — We Save Children, part of Enhakkore Impact — carried out with the people who travel with us. It is recorded here as it happened, in October 2026, without claims about how much was spent or how many people it reached.',
      ].join('\n\n'),
      beneficiaryGroup: 'Children of Hoyoyo village, Mkuranga',
      location: 'Hoyoyo village, Mkuranga, Tanzania',
      country: 'Tanzania',
      latitude: -7.12,
      longitude: 39.2,
      goal: 0,
      currency: 'TZS',
      heroImage: '/impact/mkuranga/cover.webp',
      gallery: JSON.stringify(MKURANGA_PHOTOS.map(([file]) => `/impact/mkuranga/${file}.webp`)),
      partnerName: 'WSC — We Save Children',
      partnerNote: 'WSC — We Save Children is an initiative within Enhakkore Impact.',
      featured: true,
      showFunding: false,
      isDemo: false,
    },
  });
}

/* -------------------------------- Payments -------------------------------- */

/**
 * The donation account exactly as supplied — account name and number only.
 * No bank name, branch, SWIFT code or currency is added, because none was given.
 */
async function paymentMethods() {
  const existing = await prisma.paymentMethod.findFirst({ where: { accountNumber: '0745341440' } });
  if (existing) return;
  await prisma.paymentMethod.create({
    data: {
      name: 'Donation account',
      kind: 'BANK_TRANSFER',
      accountName: 'Selcom',
      accountNumber: '0745341440',
      scopes: JSON.stringify(['DONATIONS']),
      currencies: JSON.stringify([]),
      instructions:
        'Send your donation using a transfer method your bank supports, to the account name and number above. Then send your payment confirmation to Enhakkore on WhatsApp so it can be verified and recorded.',
      referenceFormat: 'Your name, and the project you are giving to',
      isDefault: true,
      sortOrder: 0,
      status: 'ENABLED',
    },
  });
}

/* ---------------------------------- Roles --------------------------------- */

async function roles() {
  for (const role of DEFAULT_ROLES) {
    if (await prisma.adminRole.findUnique({ where: { name: role.name } })) continue;
    await prisma.adminRole.create({
      data: { name: role.name, description: role.description, permissions: JSON.stringify(role.permissions), scope: role.scope ?? 'ALL', isSystem: true },
    });
  }
}

/* ------------------------------- Media library ----------------------------- */

async function media() {
  const files = [
    { url: '/partners/enhakkore-wordmark.webp', title: 'Enhakkore logo (original)', folder: 'Brand', alt: 'Enhakkore Travel & Impact logo' },
    { url: '/partners/enhakkore-mark.webp', title: 'Enhakkore emblem (original)', folder: 'Brand', alt: 'Enhakkore emblem' },
    { url: '/partners/wsc.webp', title: 'WSC logo (original)', folder: 'Brand', alt: 'WSC — We Save Children logo' },
    { url: '/media/hero/safari-tourist-poster-v1.jpg', title: 'Homepage hero photograph', folder: 'Homepage', alt: 'A traveller in an open safari vehicle photographing a giraffe', credit: 'In Old News LLC, Pexels' },
    { url: '/media/hero/safari-tourist-720-v1.mp4', title: 'Homepage hero video', folder: 'Homepage', kind: 'VIDEO', credit: 'In Old News LLC, Pexels (Pexels License)' },
    { url: '/impact/mkuranga/cover.webp', title: 'Mkuranga outreach — cover', folder: 'Impact — Mkuranga outreach', alt: 'The outreach team and children of Hoyoyo village together' },
    ...MKURANGA_PHOTOS.map(([file, alt]) => ({ url: `/impact/mkuranga/${file}.webp`, title: alt, folder: 'Impact — Mkuranga outreach', alt })),
    ...ARUSHA_GALLERY.map((item) => ({ url: item.src, title: item.alt, folder: 'Trips — Arusha', alt: item.alt, credit: `${item.credit} (${item.licence})` })),
  ];
  for (const file of files) {
    if (await prisma.mediaAsset.findFirst({ where: { url: file.url } })) continue;
    await prisma.mediaAsset.create({
      data: { url: file.url, title: file.title, folder: file.folder, alt: file.alt ?? null, credit: (file as { credit?: string }).credit ?? null, kind: (file as { kind?: string }).kind ?? 'IMAGE', isSystem: true },
    });
  }
}

/* ---------------------------------- Owner --------------------------------- */

/**
 * Creates the owner's account from OWNER_EMAIL and OWNER_PASSWORD, once, when
 * no real (non-demonstration) owner exists. The password is used only to make
 * the hash and is never logged.
 */
async function owner() {
  const email = process.env.OWNER_EMAIL?.trim().toLowerCase();
  const password = process.env.OWNER_PASSWORD;
  if (!email || !password) return;
  const realOwner = await prisma.user.findFirst({ where: { role: 'ADMIN', isDemo: false } });
  if (realOwner) return;
  // The one-time setup has already run: never create or reset an owner again.
  if (await prisma.platformSetting.findUnique({ where: { key: 'setup.completed' } })) return;
  if (password.length < 12) {
    console.warn('› bootstrap: OWNER_PASSWORD must be at least 12 characters — owner not created.');
    return;
  }
  const existing = await prisma.user.findUnique({ where: { email } });
  const passwordHash = await bcrypt.hash(password, 12);
  if (existing) {
    await prisma.user.update({ where: { id: existing.id }, data: { role: 'ADMIN', adminRoleId: null, isDemo: false, status: 'ACTIVE', passwordHash, passwordChangedAt: new Date() } });
  } else {
    await prisma.user.create({ data: { email, name: process.env.OWNER_NAME?.trim() || 'Enhakkore owner', role: 'ADMIN', passwordHash } });
  }
  await prisma.platformSetting.upsert({ where: { key: 'setup.completed' }, create: { key: 'setup.completed', value: new Date().toISOString() }, update: {} });
  console.log(`› bootstrap: owner account ready for ${email}`);
}


/* ------------------------------ Version 2 content ---------------------------- */

/** Puts every existing category in its part of the site (Explore or Experiences). Only fills empty sections. */
async function sections() {
  const groupSection: Record<string, string> = {
    Sports: 'SPORTS',
    'Fitness & outdoors': 'SPORTS',
    'Console gaming': 'GAMING',
    'Online & mobile gaming': 'GAMING',
    Stay: 'STAYS',
    'Eat & drink': 'FOOD',
    'Beaches & water': 'ATTRACTIONS',
    'Going out': 'ATTRACTIONS',
    'See & do': 'ATTRACTIONS',
  };
  const nameSection: Record<string, string> = {
    Hiking: 'OUTDOOR',
    Cycling: 'OUTDOOR',
    Walking: 'OUTDOOR',
    Parties: 'PARTIES',
    'Silent parties': 'PARTIES',
    'Halloween events': 'PARTIES',
    'Costume events': 'PARTIES',
    'Social gatherings': 'PARTIES',
    'Music events': 'ARTS',
    'Cultural festivals': 'ARTS',
    Entertainment: 'PARTIES',
    Games: 'GAMING',
    'Other events': 'OTHER',
    'Entertainment venues': 'VENUES',
  };
  for (const category of await prisma.category.findMany({ where: { section: null, kind: { in: ['ACTIVITY', 'EVENT', 'PLACE'] } } })) {
    const section = nameSection[category.name] ?? (category.group ? groupSection[category.group] : undefined) ?? (category.kind === 'PLACE' ? 'ATTRACTIONS' : 'OTHER');
    await prisma.category.update({ where: { id: category.id }, data: { section } });
  }
  // Categories the brief names that did not exist yet.
  const extra: { kind: string; name: string; group: string; section: string; icon: string }[] = [
    { kind: 'PLACE', name: 'Apartments', group: 'Stay', section: 'STAYS', icon: '🏢' },
    { kind: 'PLACE', name: 'Holiday homes', group: 'Stay', section: 'STAYS', icon: '🏡' },
    { kind: 'PLACE', name: 'Food outlets', group: 'Eat & drink', section: 'FOOD', icon: '🥡' },
    { kind: 'PLACE', name: 'Catering', group: 'Eat & drink', section: 'FOOD', icon: '🍱' },
    { kind: 'PLACE', name: 'Wedding venues', group: 'Venues', section: 'VENUES', icon: '💒' },
    { kind: 'PLACE', name: 'Conference halls', group: 'Venues', section: 'VENUES', icon: '🏛️' },
    { kind: 'PLACE', name: 'Party venues', group: 'Venues', section: 'VENUES', icon: '🎉' },
    { kind: 'PLACE', name: 'Gardens', group: 'Venues', section: 'VENUES', icon: '🌿' },
    { kind: 'PLACE', name: 'Rooftops', group: 'Venues', section: 'VENUES', icon: '🌇' },
    { kind: 'PLACE', name: 'Private event spaces', group: 'Venues', section: 'VENUES', icon: '🔑' },
    { kind: 'PLACE', name: 'Recreation centres', group: 'See & do', section: 'ATTRACTIONS', icon: '🎳' },
    { kind: 'PLACE', name: 'Nature destinations', group: 'See & do', section: 'ATTRACTIONS', icon: '🌳' },
    { kind: 'ACTIVITY', name: 'Art & creativity', group: 'Arts & culture', section: 'ARTS', icon: '🎨' },
    { kind: 'ACTIVITY', name: 'Meetups', group: 'Communities', section: 'COMMUNITIES', icon: '🤝' },
    { kind: 'ACTIVITY', name: 'Workshops', group: 'Learning', section: 'LEARNING', icon: '📚' },
    { kind: 'ACTIVITY', name: 'Outdoor adventures', group: 'Outdoor', section: 'OUTDOOR', icon: '🏞️' },
    { kind: 'ACTIVITY', name: 'Gaming tournaments', group: 'Online & mobile gaming', section: 'GAMING', icon: '🏆' },
    { kind: 'ACTIVITY', name: 'Other experiences', group: 'Other', section: 'OTHER', icon: '✨' },
  ];
  for (const [index, item] of extra.entries()) {
    const slug = slugify(item.name);
    if (await prisma.category.findUnique({ where: { kind_slug: { kind: item.kind, slug } } })) continue;
    await prisma.category.create({ data: { ...item, slug, sortOrder: 200 + index } });
  }
}

/** The games the gaming hub starts with. Editable under Categories → Games. */
async function games() {
  const list: { name: string; group: string; sortOrder?: number }[] = [
    { name: 'Free Fire', group: 'Mobile' },
    { name: 'PUBG Mobile', group: 'Mobile' },
    { name: 'Call of Duty Mobile', group: 'Mobile' },
    { name: 'Delta Force', group: 'Mobile & PC' },
    { name: 'Mobile Legends', group: 'Mobile' },
    { name: 'Brawl Stars', group: 'Mobile' },
    { name: 'Fortnite', group: 'Console & PC' },
    { name: 'eFootball', group: 'Console & mobile' },
    { name: 'EA SPORTS FC Mobile', group: 'Mobile' },
    { name: 'EA SPORTS FC', group: 'Console' },
    { name: 'Mortal Kombat', group: 'Console' },
    { name: 'Tekken', group: 'Console' },
    { name: 'WWE 2K', group: 'Console' },
    { name: 'Call of Duty', group: 'Console' },
    { name: 'NBA 2K', group: 'Console' },
  ];
  for (const [index, game] of list.entries()) {
    const slug = slugify(game.name);
    if (await prisma.category.findUnique({ where: { kind_slug: { kind: 'GAME', slug } } })) continue;
    await prisma.category.create({ data: { kind: 'GAME', name: game.name, slug, group: game.group, section: 'GAMING', icon: '🎮', sortOrder: game.sortOrder ?? index } });
  }
}

/** Adds roles the latest brief asks for, without touching roles the owner has edited. */
async function rolesV2() {
  for (const role of DEFAULT_ROLES) {
    if (await prisma.adminRole.findUnique({ where: { name: role.name } })) continue;
    await prisma.adminRole.create({ data: { name: role.name, description: role.description, permissions: JSON.stringify(role.permissions), scope: role.scope ?? 'ALL', isSystem: true } });
  }
}

/**
 * Phase 1: adds the General Admin and Moderator roles, and gives the built-in
 * Community and Gaming Manager roles the new permissions they need (union only —
 * nothing an owner granted is taken away).
 */
/**
 * Communities and groups that members asked to start under the old review
 * flow go live now, with their creator as admin — creating a group no longer
 * needs approval.
 */
async function communitiesLive() {
  const waiting = await prisma.community.findMany({ where: { status: 'PENDING_REVIEW', isDemo: false } });
  for (const group of waiting) {
    await prisma.community.update({ where: { id: group.id }, data: { status: 'PUBLISHED', publishedAt: new Date(), chatEnabled: true } });
    if (group.createdById) {
      await prisma.communityMember.upsert({
        where: { communityId_userId: { communityId: group.id, userId: group.createdById } },
        create: { communityId: group.id, userId: group.createdById, role: 'ADMIN', status: 'ACTIVE' },
        update: { role: 'ADMIN', status: 'ACTIVE' },
      });
    }
  }
  console.log(`  communities waiting for review published: ${waiting.length}`);
}

/** Adds missing built-in roles (the Predictions Manager among them) and gives built-in ones their newer permissions (union only). */
async function rolesV36() {
  await rolesV2();
  for (const name of ['Predictions Manager']) {
    const role = await prisma.adminRole.findUnique({ where: { name } });
    const wanted = DEFAULT_ROLES.find((item) => item.name === name);
    if (!role || !role.isSystem || !wanted) continue;
    const current: string[] = JSON.parse(role.permissions || '[]');
    const merged = [...new Set([...current, ...wanted.permissions])];
    await prisma.adminRole.update({ where: { id: role.id }, data: { permissions: JSON.stringify(merged), description: wanted.description } });
  }
}

async function rolesV8() {
  await rolesV2();
  for (const name of ['Community Manager', 'Gaming Manager']) {
    const role = await prisma.adminRole.findUnique({ where: { name } });
    const wanted = DEFAULT_ROLES.find((item) => item.name === name);
    if (!role || !role.isSystem || !wanted) continue;
    const current: string[] = JSON.parse(role.permissions || '[]');
    const merged = [...new Set([...current, ...wanted.permissions])];
    if (merged.length !== current.length) await prisma.adminRole.update({ where: { id: role.id }, data: { permissions: JSON.stringify(merged), description: wanted.description } });
  }
}

/**
 * The Arusha Escape as the brief describes it: accommodation not yet booked,
 * transport and meals provisional, and the trip held as a draft for the owner's
 * final check before it is published.
 */
async function arushaVerification() {
  const trip = await prisma.trip.findUnique({ where: { slug: 'arusha-escape' } });
  if (!trip) return;
  await prisma.trip.update({
    where: { id: trip.id },
    data: {
      status: 'DRAFT',
      stage: 'REGISTRATION_OPEN',
      maxParticipants: 28,
      meetingPoint: 'Mlimani City, Dar es Salaam — Friday morning',
      departureCity: 'Dar es Salaam (Mlimani City), Friday morning; return Sunday evening or night',
      accommodation: 'Two nights in Arusha. Accommodation has not been booked yet — the property will be confirmed before departure.',
      transport: 'Return road transport from Dar es Salaam and travel between the stops. Costs are a provisional estimate until the transport provider is confirmed.',
      includes: JSON.stringify([
        'Accommodation for two nights in Arusha (to be booked and confirmed)',
        'Return road transport from Dar es Salaam, and travel between the stops (provisional)',
        'Meals across the three days (provisional)',
        'Entry fees to the sites on the itinerary',
        'Guiding fees throughout the weekend',
      ]),
      toConfirm: JSON.stringify([
        'Accommodation — not yet booked.',
        'Transport — provisional cost estimate, provider to be confirmed.',
        'Meals — provisional cost estimate.',
        'The evening at ACES — subject to confirming the venue and access arrangements.',
      ]),
      reviewNotes: 'Imported from the original trip materials. Check every detail — accommodation, transport, meals, price and itinerary — then publish.',
    },
  });
}

/**
 * The Saturday community jog, as a draft. The exact beach, route distance and
 * meeting instructions were not supplied, so the page stays a draft until the
 * owner fills them in and publishes it.
 */
async function jogging() {
  if (await prisma.activity.findUnique({ where: { slug: 'saturday-community-jog' } })) return;
  const tz = await prisma.country.findUnique({ where: { code: 'TZ' } });
  const dar = tz ? await prisma.city.findUnique({ where: { countryId_slug: { countryId: tz.id, slug: 'dar-es-salaam' } } }) : null;
  const category = await prisma.category.findUnique({ where: { kind_slug: { kind: 'ACTIVITY', slug: 'jogging' } } });
  await prisma.activity.create({
    data: {
      slug: 'saturday-community-jog',
      title: 'Saturday Community Jog',
      summary: 'Every Saturday at 06:30 from Sayansi towards the beach. Free — register for each session.',
      description:
        'A free community jog every Saturday morning. We start at 06:30 at Sayansi and run towards the beach together. All paces welcome. Register for each Saturday’s session so we know who is coming.\n\n[To confirm before publishing: the exact beach, the route distance and the meeting instructions.]',
      categoryId: category?.id ?? null,
      countryId: tz?.id ?? null,
      cityId: dar?.id ?? null,
      mode: 'IN_PERSON',
      meetingPoint: 'Sayansi (exact meeting spot to be confirmed)',
      timezone: 'Africa/Dar_es_Salaam',
      recurrence: 'Every Saturday, 06:30',
      level: 'ALL',
      source: 'ADMIN',
      organiserName: 'Enhakkore',
      status: 'DRAFT',
      reviewNotes: 'Confirm the beach destination, route distance and meeting instructions, add the Saturday sessions, then publish.',
    },
  });
}


/* ------------------------------ Version 3 content ---------------------------- */

const DEMO_NOTE = '\n\nThis is a DEMO listing created to show how the website works. It is not a real scheduled activity — the Enhakkore team will replace it with real ones.';

/** A city from the GeoNames dataset (or the one already stored), by name. */
async function geoCity(countryCode: string, name: string) {
  const country = await prisma.country.findUnique({ where: { code: countryCode } });
  if (!country) return null;
  const slug = slugify(name);
  const found = await prisma.city.findUnique({ where: { countryId_slug: { countryId: country.id, slug } } });
  if (found) return found;
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const all = require('all-the-cities') as { cityId: number; name: string; country: string; population: number; loc: { coordinates: [number, number] } }[];
  const geo = all.filter((city) => city.country === countryCode && city.name.toLowerCase() === name.toLowerCase()).sort((a, b) => b.population - a.population)[0];
  return prisma.city.create({
    data: { countryId: country.id, name, slug, latitude: geo?.loc.coordinates[1] ?? null, longitude: geo?.loc.coordinates[0] ?? null, geonameId: geo?.cityId ?? null },
  });
}

async function category(kind: string, name: string, extra: { group?: string; section?: string; icon?: string } = {}) {
  const slug = slugify(name);
  const found = await prisma.category.findUnique({ where: { kind_slug: { kind, slug } } });
  if (found) return found;
  return prisma.category.create({ data: { kind, name, slug, group: extra.group ?? null, section: extra.section ?? null, icon: extra.icon ?? null, sortOrder: 300 } });
}

/** A future moment: `days` from now at hh:mm local time in Dar es Salaam (UTC+3). */
function inDays(days: number, hour: number, minute = 0): Date {
  const base = new Date();
  const d = new Date(Date.UTC(base.getUTCFullYear(), base.getUTCMonth(), base.getUTCDate() + days, hour - 3, minute));
  return d;
}
function nextWeekday(weekday: number, hour: number, minute = 0, weeksAhead = 0): Date {
  const now = new Date();
  const diff = (weekday - now.getUTCDay() + 7) % 7 || 7;
  return inDays(diff + weeksAhead * 7, hour, minute);
}

/** The owner asked for the Arusha Escape to be visible: it is published, with its provisional items still listed. */
async function publishArusha() {
  const trip = await prisma.trip.findUnique({ where: { slug: 'arusha-escape' } });
  if (!trip || trip.status === 'PUBLISHED') return;
  await prisma.trip.update({ where: { id: trip.id }, data: { status: 'PUBLISHED', publishedAt: trip.publishedAt ?? new Date(), stage: 'REGISTRATION_OPEN' } });
}

/** Clearly labelled example content so every section can be seen and tested. */
async function demoContent() {
  const tz = await prisma.country.findUnique({ where: { code: 'TZ' } });
  const dar = await geoCity('TZ', 'Dar es Salaam');
  if (!tz || !dar) return;
  const cats = {
    jogging: await category('ACTIVITY', 'Jogging', { section: 'SPORTS' }),
    basketball: await category('ACTIVITY', 'Basketball', { section: 'SPORTS' }),
    skating: await category('ACTIVITY', 'Roller skating', { section: 'SPORTS' }),
    art: await category('ACTIVITY', 'Art & creativity', { section: 'ARTS', icon: '🎨' }),
    hiking: await category('ACTIVITY', 'Hiking', { section: 'OUTDOOR' }),
    workshop: await category('ACTIVITY', 'Workshops', { section: 'LEARNING', icon: '📚' }),
    social: await category('ACTIVITY', 'Social nights', { group: 'Parties & social', section: 'PARTIES', icon: '🎉' }),
    gamingNight: await category('ACTIVITY', 'Gaming tournaments', { section: 'GAMING', icon: '🏆' }),
  };
  const activities: { slug: string; title: string; summary: string; categoryId: string; days: number; hour: number; recurrence?: string; capacity?: number; level?: string; sessions?: number }[] = [
    { slug: 'demo-sunrise-community-jog', title: 'Sunrise community jog (sample sessions)', summary: 'A weekly group jog with a separate registration list for each Saturday.', categoryId: cats.jogging.id, days: 0, hour: 6, recurrence: 'Every Saturday, 06:30', capacity: 30, sessions: 4 },
    { slug: 'demo-pickup-basketball', title: 'Pickup basketball evening', summary: 'Friendly mixed-level games, teams picked on the night.', categoryId: cats.basketball.id, days: 4, hour: 17, capacity: 20, level: 'ALL' },
    { slug: 'demo-roller-skating-meetup', title: 'Roller skating meetup', summary: 'Skate together, beginners welcome — bring your own skates.', categoryId: cats.skating.id, days: 6, hour: 16, capacity: 25, level: 'BEGINNER' },
    { slug: 'demo-open-studio-painting', title: 'Open studio: painting and sketching', summary: 'An afternoon of painting with materials shared on the table.', categoryId: cats.art.id, days: 9, hour: 14, capacity: 15 },
    { slug: 'demo-weekend-hike', title: 'Weekend nature hike', summary: 'A half-day hike with a stop for lunch.', categoryId: cats.hiking.id, days: 11, hour: 7, capacity: 18, level: 'INTERMEDIATE' },
    { slug: 'demo-photography-workshop', title: 'Beginner photography workshop', summary: 'Learn framing and light with your phone camera.', categoryId: cats.workshop.id, days: 13, hour: 10, capacity: 12, level: 'BEGINNER' },
    { slug: 'demo-rooftop-social-night', title: 'Rooftop social night', summary: 'Music, conversation and new people — an evening to meet the community.', categoryId: cats.social.id, days: 15, hour: 19, capacity: 60 },
  ];
  for (const item of activities) {
    if (await prisma.activity.findUnique({ where: { slug: item.slug } })) continue;
    const startsAt = item.sessions ? nextWeekday(6, 6, 30) : inDays(item.days, item.hour);
    const activity = await prisma.activity.create({
      data: {
        slug: item.slug,
        title: item.title,
        summary: item.summary,
        description: `${item.summary}${DEMO_NOTE}`,
        categoryId: item.categoryId,
        countryId: tz.id,
        cityId: dar.id,
        meetingPoint: 'Example meeting point (demo)',
        startsAt,
        timezone: 'Africa/Dar_es_Salaam',
        recurrence: item.recurrence ?? null,
        capacity: item.capacity ?? null,
        level: item.level ?? 'ALL',
        organiserName: 'Enhakkore (demo)',
        source: 'ADMIN',
        status: 'PUBLISHED',
        publishedAt: new Date(),
        isDemo: true,
      },
    });
    for (let week = 0; week < (item.sessions ?? 0); week += 1) {
      await prisma.activitySession.create({ data: { activityId: activity.id, startsAt: nextWeekday(6, 6, 30, week), capacity: item.capacity ?? null, route: 'Example route (demo)' } });
    }
  }

  const games: { slug: string; game: string; title: string; kind: string; format: string; teamSize: number; slots: number; days: number; server?: string; venue?: string; cover: string }[] = [
    { slug: 'demo-free-fire-squad-cup', game: 'Free Fire', title: 'Free Fire Squad Cup', kind: 'ONLINE', format: 'SQUAD', teamSize: 4, slots: 24, days: 10, server: 'Africa', cover: 'cover-free-fire.jpg' },
    { slug: 'demo-pubg-mobile-showdown', game: 'PUBG Mobile', title: 'PUBG Mobile Squad Showdown', kind: 'ONLINE', format: 'SQUAD', teamSize: 4, slots: 16, days: 12, server: 'Asia / Middle East', cover: 'cover-pubg-mobile.jpg' },
    { slug: 'demo-codm-duo-challenge', game: 'Call of Duty Mobile', title: 'Call of Duty: Mobile Duo Challenge', kind: 'ONLINE', format: 'DUO', teamSize: 2, slots: 32, days: 14, cover: 'cover-call-of-duty-mobile.jpg' },
    { slug: 'demo-delta-force-open', game: 'Delta Force', title: 'Delta Force Team Open', kind: 'ONLINE', format: 'TEAM', teamSize: 4, slots: 16, days: 16, cover: 'cover-delta-force.jpg' },
    { slug: 'demo-mlbb-5v5-league', game: 'Mobile Legends', title: 'Mobile Legends 5v5 League', kind: 'ONLINE', format: 'TEAM', teamSize: 5, slots: 12, days: 18, cover: 'cover-mobile-legends.jpg' },
    { slug: 'demo-efootball-solo-cup', game: 'eFootball', title: 'eFootball Solo Cup', kind: 'ONLINE', format: 'SOLO', teamSize: 1, slots: 64, days: 8, cover: 'cover-efootball.jpg' },
    { slug: 'demo-ea-fc-console-night', game: 'EA SPORTS FC', title: 'EA SPORTS FC Console Night', kind: 'CONSOLE', format: 'SOLO', teamSize: 1, slots: 16, days: 6, venue: 'Example gaming lounge (demo)', cover: 'cover-ea-sports-fc.jpg' },
    { slug: 'demo-tekken-fight-night', game: 'Tekken', title: 'Tekken Fight Night', kind: 'CONSOLE', format: 'SOLO', teamSize: 1, slots: 16, days: 20, venue: 'Example gaming lounge (demo)', cover: 'cover-tekken.jpg' },
  ];
  for (const item of games) {
    if (await prisma.tournament.findUnique({ where: { slug: item.slug } })) continue;
    const game = await category('GAME', item.game, { section: 'GAMING', icon: '🎮' });
    await prisma.tournament.create({
      data: {
        slug: item.slug,
        title: item.title,
        gameId: game.id,
        kind: item.kind,
        format: item.format,
        teamSize: item.teamSize,
        slots: item.slots,
        summary: `${item.kind === 'ONLINE' ? 'Online' : 'Console'} ${item.format.toLowerCase()} competition — an example of how tournaments appear on Enhakkore.`,
        description: `Free to enter. Rules, brackets and results are published on this page.${DEMO_NOTE.replace('activity', 'tournament')}`,
        startsAt: inDays(item.days, 19),
        registrationDeadline: inDays(item.days - 1, 23, 59),
        server: item.server ?? null,
        venue: item.venue ?? null,
        countryId: tz.id,
        cityId: item.kind === 'CONSOLE' ? dar.id : null,
        rules: 'Example rules: play fair, use your own account, be on time, report results with a screenshot.',
        disputeProcedure: 'Raise disputes with the organiser within 30 minutes of the match, with evidence.',
        organiserName: 'Enhakkore (demo)',
        coverImage: `/media/gaming/${item.cover}`,
        status: 'REGISTRATION_OPEN',
        publishedAt: new Date(),
        isDemo: true,
      },
    });
  }

  const communities = [
    { slug: 'demo-dar-runners', name: 'Dar Runners', summary: 'People who run together in Dar es Salaam.', categoryId: cats.jogging.id },
    { slug: 'demo-tanzania-gaming', name: 'Tanzania Gaming', summary: 'Mobile and console gamers across Tanzania.', categoryId: cats.gamingNight.id },
    { slug: 'demo-dar-basketball', name: 'Dar Basketball', summary: 'Pickup games, leagues and training sessions.', categoryId: cats.basketball.id },
    { slug: 'demo-art-and-creativity', name: 'Art & Creativity Circle', summary: 'Painters, makers and photographers meeting monthly.', categoryId: cats.art.id },
  ];
  for (const item of communities) {
    if (await prisma.community.findUnique({ where: { slug: item.slug } })) continue;
    await prisma.community.create({
      data: { ...item, description: `${item.summary}\n\nThis is a DEMO community created to show how communities work.`, countryId: tz.id, cityId: dar.id, status: 'PUBLISHED', publishedAt: new Date(), isDemo: true },
    });
  }

  // A demo trip for testing the trip screens in the control centre. Kept as a draft: never public.
  if (!(await prisma.trip.findUnique({ where: { slug: 'demo-weekend-safari' } }))) {
    const organizerId = (await prisma.organizer.findUniqueOrThrow({ where: { slug: 'enhakkore' } })).id;
    const destination = await prisma.destination.findFirst();
    if (destination) {
      await prisma.trip.create({
        data: {
          organizerId,
          destinationId: destination.id,
          title: 'Weekend safari (DEMO — for testing)',
          slug: 'demo-weekend-safari',
          summary: 'A demo trip for practising in the control centre. Not a real trip; prices are placeholders.',
          description: 'Use this draft to practise adding departures, prices and itinerary days. Delete it when you are done.',
          type: 'SAFARI',
          status: 'DRAFT',
          durationDays: 2,
          durationNights: 1,
          basePrice: 0,
          currency: 'TZS',
          heroImage: '/media/hero/safari-tourist-poster-v1.jpg',
          isDemo: true,
        },
      });
    }
  }
}

/**
 * Real places researched from public sources on 26 November 2026. Only details
 * that several sources agree on are stored; phone numbers, hours and prices
 * (which conflicted between sources) are left out. Each is labelled "Not yet
 * verified" until the team confirms it with the business. None is a partner.
 */
async function researchedPlaces() {
  const tz = await prisma.country.findUnique({ where: { code: 'TZ' } });
  if (!tz) return;
  const dar = await geoCity('TZ', 'Dar es Salaam');
  const arusha = await geoCity('TZ', 'Arusha');
  const zanzibar = await geoCity('TZ', 'Zanzibar');
  const researchedAt = new Date('2026-11-26T12:00:00Z');
  const places: { name: string; category: string; city: typeof dar; area?: string; address?: string; summary: string; sourceUrl: string; website?: string; enquiryKind?: string; bookingMode?: string }[] = [
    { name: 'Hyatt Regency Dar es Salaam, The Kilimanjaro', category: 'Hotels', city: dar, area: 'Kivukoni', address: 'Kivukoni Street, Dar es Salaam', summary: 'International hotel on the Kivukoni waterfront in central Dar es Salaam.', sourceUrl: 'https://www.hyatt.com/en-US/hotel/tanzania/hyatt-regency-dar-es-salaam-the-kilimanjaro/darhr', website: 'https://www.hyatt.com/en-US/hotel/tanzania/hyatt-regency-dar-es-salaam-the-kilimanjaro/darhr', enquiryKind: 'ROOM' },
    { name: 'Dar es Salaam Serena Hotel', category: 'Hotels', city: dar, address: 'Ohio Street, Dar es Salaam', summary: 'City-centre hotel run by Serena Hotels.', sourceUrl: 'https://serenahotels.com/dar-es-salaam', website: 'https://serenahotels.com/dar-es-salaam', enquiryKind: 'ROOM' },
    { name: 'Hotel Slipway', category: 'Hotels', city: dar, area: 'Msasani Peninsula', address: 'Slipway Road, Msasani Peninsula', summary: 'Hotel inside The Slipway shopping and leisure complex on the Msasani Peninsula.', sourceUrl: 'https://www.expertafrica.com/tanzania/dar-es-salaam/the-slipway/in-detail', enquiryKind: 'ROOM' },
    { name: 'The Slipway', category: 'Shopping', city: dar, area: 'Msasani Peninsula', summary: 'Waterfront shopping and leisure complex on the Msasani Peninsula, about seven kilometres from the city centre.', sourceUrl: 'https://www.tribes.co.uk/accommodation/the-slipway/', bookingMode: 'NONE' },
    { name: 'National Museum and House of Culture', category: 'Cultural sites', city: dar, area: 'Kivukoni', address: 'Shaaban Robert Street, next to the Botanical Gardens', summary: 'Tanzania’s national museum, with exhibits on the country’s history and natural environment.', sourceUrl: 'https://en.wikipedia.org/wiki/National_Museum_of_Tanzania', bookingMode: 'NONE' },
    { name: 'Coco Beach (Oyster Bay)', category: 'Beaches', city: dar, area: 'Oyster Bay', address: 'Toure Drive, Oyster Bay', summary: 'Public beach on the Indian Ocean in Oyster Bay, popular in the evenings and at weekends.', sourceUrl: 'https://en.wikipedia.org/wiki/Oyster_Bay,_Tanzania', bookingMode: 'NONE' },
    { name: 'Mlimani City', category: 'Shopping', city: dar, address: 'Sam Nujoma Road, Dar es Salaam', summary: 'Shopping mall with shops, entertainment and event space — the meeting point for Enhakkore trips.', sourceUrl: 'https://mlimanicity.co.tz/about', website: 'https://mlimanicity.co.tz', bookingMode: 'NONE' },
    { name: 'Elewana Arusha Coffee Lodge', category: 'Lodges', city: arusha, summary: 'Lodge on a coffee estate on the edge of Arusha, around 20 minutes from town.', sourceUrl: 'https://www.minorhotels.com/en/destinations/tanzania/arusha/elewana-arusha-coffee-lodge', website: 'https://www.minorhotels.com/en/destinations/tanzania/arusha/elewana-arusha-coffee-lodge', enquiryKind: 'ROOM' },
    { name: 'Arusha Cultural Heritage Centre', category: 'Cultural sites', city: arusha, address: 'Dodoma Road, Arusha', summary: 'Museum, gallery and craft complex presenting the cultures of Tanzania’s many communities. A stop on the Arusha Escape.', sourceUrl: 'https://en.wikipedia.org/wiki/Arusha_Cultural_Heritage_Centre', bookingMode: 'NONE' },
    { name: 'The Rock Restaurant', category: 'Restaurants', city: zanzibar, area: 'Michamvi Pingwe, east coast', summary: 'Seafood restaurant on a rock off the beach — reachable on foot at low tide and by boat at high tide. Reservations are recommended.', sourceUrl: 'https://www.lonelyplanet.com/pois/1501104', enquiryKind: 'TABLE' },
    { name: 'Forodhani Gardens', category: 'Attractions', city: zanzibar, area: 'Stone Town seafront', summary: 'Seafront park in Stone Town, known for its evening food market.', sourceUrl: 'https://en.wikipedia.org/wiki/Forodhani_Gardens', bookingMode: 'NONE' },
  ];
  for (const item of places) {
    const slug = slugify(item.name);
    if (await prisma.place.findUnique({ where: { slug } })) continue;
    const cat = await prisma.category.findFirst({ where: { kind: 'PLACE', name: item.category } });
    await prisma.place.create({
      data: {
        slug,
        name: item.name,
        summary: item.summary,
        description: `${item.summary}\n\nThese details come from public sources and have not yet been confirmed with the business. Enhakkore has no agreement with this business.`,
        categoryId: cat?.id ?? null,
        countryId: tz.id,
        cityId: item.city?.id ?? null,
        area: item.area ?? null,
        address: item.address ?? null,
        website: item.website ?? null,
        bookingMode: item.bookingMode ?? 'ENQUIRY',
        enquiryKind: item.enquiryKind ?? 'PLACE',
        infoSource: 'UNVERIFIED',
        sourceUrl: item.sourceUrl,
        researchedAt,
        status: 'PUBLISHED',
        publishedAt: new Date(),
      },
    });
  }
}

async function main() {
  await once('countries.v1', countries);
  await once('cities.v1', cities);
  await once('categories.v1', categories);
  await once('trips.v1', trips);
  await once('impact.v1', impact);
  await once('payment-methods.v1', paymentMethods);
  await once('roles.v1', roles);
  await once('media.v1', media);
  await once('sections.v2', sections);
  await once('games.v2', games);
  await once('roles.v2', rolesV2);
  await once('arusha-verification.v2', arushaVerification);
  await once('jogging.v2', jogging);
  await once('arusha-published.v3', publishArusha);
  await once('demo-content.v3', demoContent);
  await once('researched-places.v3', researchedPlaces);
  await once('wsc-wording.v5', wscWording);
  await once('subcategories.v6', subcategories);
  await once('homepage-order.v6', homepageOrder);
  await once('subcategories.v7', subcategories);
  await once('arusha-deposit.v7', arushaDeposit);
  await once('starter-communities.v7', starterCommunities);
  await once('venue-enquiries.v7', venueEnquiries);
  await once('roles.v8', rolesV8);
  await once('communities-live.v10', communitiesLive);
  await once('gaming-hub.v12', gamingHubGames);
  await once('gaming-games.v13', moreGames);
  await once('demo-events.v14', demoEvents);
  await once('explore-kinds.v16', exploreKinds);
  await once('own-photos.v16', ownPhotos);
  await once('experiences-taxonomy.v19', experiencesTaxonomy);
  await once('leagues.v19', leagues);
  await once('no-demos.v19', noDemos);
  await once('experiences-taxonomy.v20', experiencesTaxonomy);
  await once('sports-tiles.v20', sportsTiles);
  await once('roles.v21', rolesV2);
  await once('leagues.v22', leagues);
  await once('community-names.v27', plainCommunityNames);
  await once('gaming-games.v27', moreGames);
  await once('experiences-taxonomy.v33', experiencesTaxonomy); // Health Courses, Business Courses
  await once('roles.v36', rolesV36); // Predictions Manager on existing databases
  await once('slips.verified.v1', async () => { await prisma.predictionPost.updateMany({ where: { kind: 'SLIP', outcome: { in: ['WON', 'LOST', 'VOID'] }, verifiedAt: null }, data: { verifiedAt: new Date() } }); }); // slips settled before verification existed stay in History
  // R41: the ten main event categories with subcategories; unused older event types are switched off (never deleted).
  await once('event-taxonomy.r41', async () => { console.log('[bootstrap] event categories:', await seedEventTaxonomy(prisma, { retireUnusedLegacy: true })); });
  // Not run once: fills any Experiences category that has no banner photo yet. Never fails the deploy.
  try { console.log('[bootstrap] experience banners:', JSON.stringify(await ensureBanners())); } catch (error) { console.error('[bootstrap] experience banners skipped:', error); }
  // Not run once: a fresh deploy with the variables set is how the owner is created.
  await owner();
  await retireSampleOwner(prisma);
  // The website owner owns every community (shown or hidden from members as they choose in the admin dashboard).
  console.log(`[bootstrap] owner memberships checked: ${await ensureOwnerEverywhere(prisma)}`);
}

main()
  .catch((error) => {
    console.error('[bootstrap] failed:', error);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());

/**
 * The subcategories each Experiences section lists (R6). Existing categories
 * with the same name in a section are kept as they are; only missing ones are
 * added. Nothing is deleted or renamed.
 */
async function subcategories() {
  for (const [section, names] of Object.entries(EXPERIENCE_SUBCATEGORIES)) {
    for (const [index, name] of names.entries()) {
      const existing = await prisma.category.findFirst({ where: { kind: 'ACTIVITY', section, name } });
      if (existing) continue;
      let slug = slugify(name);
      if (await prisma.category.findUnique({ where: { kind_slug: { kind: 'ACTIVITY', slug } } })) slug = `${slug}-${section.toLowerCase()}`;
      if (await prisma.category.findUnique({ where: { kind_slug: { kind: 'ACTIVITY', slug } } })) continue;
      await prisma.category.create({ data: { kind: 'ACTIVITY', name, slug, section, sortOrder: index } });
    }
  }
  // Console and online groups for games the R6 brief lists.
  const extra: { name: string; group: string }[] = [{ name: 'WWE', group: 'Console' }];
  for (const game of extra) {
    const slug = slugify(game.name);
    if (await prisma.category.findFirst({ where: { kind: 'GAME', OR: [{ slug }, { name: { startsWith: game.name } }] } })) continue;
    await prisma.category.create({ data: { kind: 'GAME', name: game.name, slug, group: game.group, section: 'GAMING', icon: '🎮', sortOrder: 50 } });
  }
}

/**
 * R6 homepage order: Discover & Review comes before Enhakkore Impact, and the
 * Explore section is "Explore Enhakkore". Only changed when the saved values
 * are still the earlier defaults — a team member's own order is left alone.
 */
async function homepageOrder() {
  const row = await prisma.platformSetting.findUnique({ where: { key: 'site.homepage' } });
  if (!row) return;
  const value = JSON.parse(row.value) as { sections?: { key: string; title?: string; subtitle?: string }[] };
  const sections = value.sections;
  if (!Array.isArray(sections)) return;
  let changed = false;
  const keys = sections.map((section) => section.key);
  const purpose = keys.indexOf('purpose');
  const impact = keys.indexOf('impact');
  const review = keys.indexOf('review');
  if (purpose >= 0 && impact === purpose + 1 && review === impact + 1) {
    [sections[impact], sections[review]] = [sections[review]!, sections[impact]!];
    changed = true;
  }
  const explore = sections.find((section) => section.key === 'explore' || section.key === 'discover');
  if (explore && (explore.title === 'Explore Our World' || !explore.title)) {
    explore.title = 'Explore Enhakkore';
    explore.subtitle = 'Places, experiences, trips and impact — start with what moves you.';
    changed = true;
  }
  if (changed) await prisma.platformSetting.update({ where: { key: 'site.homepage' }, data: { value: JSON.stringify(value) } });
}

/** R7: the Arusha Escape booking deposit — TZS 5,000 per person, part of the TZS 270,000 price. */
async function arushaDeposit() {
  const trip = await prisma.trip.findUnique({ where: { slug: 'arusha-escape' } });
  if (!trip || trip.depositAmount !== null) return;
  await prisma.trip.update({ where: { id: trip.id }, data: { depositAmount: 5_000 } });
}

/** Venues take a venue enquiry (event type, guests, budget) instead of the general form. */
async function venueEnquiries() {
  await prisma.place.updateMany({ where: { enquiryKind: 'PLACE', category: { section: 'VENUES' } }, data: { enquiryKind: 'VENUE' } });
}

/**
 * R7: official starter communities run by Enhakkore. Each is a permanent
 * community: members join once and then see its sessions, announcements and
 * chat. Existing communities with the same slug are left as they are.
 */
/** Community names never carry the brand: older "Enhakkore …" communities are renamed in place (slugs and links stay). */
async function plainCommunityNames() {
  // Community names never carry the brand: rename older "Enhakkore …" communities in place (slugs and links stay).
  const branded = await prisma.community.findMany({ where: { name: { startsWith: 'Enhakkore ' } }, select: { id: true, name: true, slug: true } });
  for (const c of branded) {
    const plain = c.slug === 'enhakkore-gaming' ? 'Gaming Meetups' : c.name.replace(/^Enhakkore\s+/, '');
    if (plain && plain !== c.name) await prisma.community.update({ where: { id: c.id }, data: { name: plain } });
  }
  console.log(`  communities renamed: ${branded.length}`);
}

async function starterCommunities() {
  const tz = await prisma.country.findUnique({ where: { code: 'TZ' } });
  const dar = tz ? await prisma.city.findUnique({ where: { countryId_slug: { countryId: tz.id, slug: 'dar-es-salaam' } } }) : null;
  const category = async (name: string) => (await prisma.category.findFirst({ where: { kind: 'ACTIVITY', name } }))?.id ?? null;
  const owner = await prisma.user.findFirst({ where: { role: 'ADMIN' }, orderBy: { createdAt: 'asc' } });
  const starters: { slug: string; name: string; category: string; summary: string; rules: string; cover?: string; schedule?: string; meetingPoint?: string; meetingVerified?: boolean; mode?: string }[] = [
    {
      slug: 'enhakkore-jogging-running',
      name: 'Jogging & Running',
      category: 'Jogging and Running',
      summary: 'Run together every Saturday morning in Dar es Salaam. All paces welcome.',
      rules: 'Arrive on time and run at your own pace. Look out for each other and follow the leader’s route. Bring water. No one is left behind at the end.',
      schedule: 'Every Saturday · 06:30',
      meetingPoint: 'Sayansi Bus Stop → proposed route towards Mbezi Beach',
      meetingVerified: false,
    },
    { slug: 'enhakkore-football', name: 'Football', category: 'Football', summary: 'Friendly football for players of every level.', rules: 'Respect players and referees. No dangerous tackles. Fair play first.' },
    { slug: 'enhakkore-basketball', name: 'Basketball', category: 'Basketball', summary: 'Pick-up games and practice sessions.', rules: 'Call your own fouls honestly. Rotate teams fairly. Respect the court.' },
    { slug: 'enhakkore-tennis', name: 'Tennis', category: 'Tennis', summary: 'Find hitting partners and doubles games.', rules: 'Book courts in advance where needed. Share balls and courts fairly.' },
    { slug: 'enhakkore-roller-skating', name: 'Roller Skating', category: 'Roller Skating', summary: 'Skate together — beginners welcome.', rules: 'Protective gear is strongly recommended. Skate only where it is safe and allowed.' },
    { slug: 'enhakkore-gaming', name: 'Gaming Meetups', category: 'Gaming Meetups', summary: 'Online tournaments, console nights and squads.', rules: 'No cheating, no harassment, no hate speech. Keep personal details private.', cover: '/media/gaming/gaming-hero.jpg', mode: 'BOTH' },
    { slug: 'enhakkore-photography', name: 'Photography', category: 'Photography', summary: 'Photo walks, critique and sharing.', rules: 'Ask before photographing people. Credit other members’ work.' },
    { slug: 'enhakkore-art-creativity', name: 'Art & Creativity', category: 'Painting', summary: 'Painting, crafts and creative sessions.', rules: 'Be kind about each other’s work. Clean up shared spaces.', cover: '/packages/arusha/cultural-heritage-centre.webp' },
    { slug: 'enhakkore-travel-lovers', name: 'Travel Lovers', category: 'Social Gatherings', summary: 'Share trips, tips and plans with people who love to travel.', rules: 'Share honest experiences. No unsolicited selling.', cover: '/packages/arusha/mount-meru.webp', mode: 'BOTH' },
    { slug: 'enhakkore-study-groups', name: 'Study Groups', category: 'Study Groups', summary: 'A home for students: find or start a study group for your subject.', rules: 'Keep discussions on topic. No sharing of exam papers you are not allowed to share. Respect privacy.', mode: 'BOTH' },
  ];
  for (const item of starters) {
    if (await prisma.community.findUnique({ where: { slug: item.slug } })) continue;
    await prisma.community.create({
      data: {
        slug: item.slug,
        name: item.name,
        summary: item.summary,
        description: `${item.summary}\n\nAn official Enhakkore community. Join once to see sessions, announcements and the group chat.`,
        rules: item.rules,
        categoryId: await category(item.category),
        countryId: tz?.id ?? null,
        cityId: dar?.id ?? null,
        coverImage: item.cover ?? null,
        status: 'PUBLISHED',
        publishedAt: new Date(),
        official: true,
        chatEnabled: true,
        accessType: 'FREE',
        schedule: item.schedule ?? null,
        meetingPoint: item.meetingPoint ?? null,
        meetingVerified: item.meetingVerified ?? true,
        mode: item.mode ?? 'IN_PERSON',
        createdById: owner?.id ?? null,
      },
    });
  }
  // The Saturday jog belongs to the jogging community. It stays a draft until the
  // team confirms the route; its weekly sessions are prepared for the next 8 weeks.
  const jog = await prisma.activity.findUnique({ where: { slug: 'saturday-community-jog' } });
  const community = await prisma.community.findUnique({ where: { slug: 'enhakkore-jogging-running' } });
  if (jog && community) {
    await prisma.activity.update({ where: { id: jog.id }, data: { communityId: community.id, meetingPoint: jog.meetingPoint ?? 'Sayansi Bus Stop (to be confirmed)', chatEnabled: true } });
    if ((await prisma.activitySession.count({ where: { activityId: jog.id } })) === 0) {
      const next = new Date();
      // Next Saturday, 06:30 East Africa Time = 03:30 UTC.
      next.setUTCDate(next.getUTCDate() + ((6 - next.getUTCDay() + 7) % 7 || 7));
      next.setUTCHours(3, 30, 0, 0);
      for (let week = 0; week < 8; week += 1) {
        const startsAt = new Date(next.getTime() + week * 7 * 86400000);
        await prisma.activitySession.create({
          data: { activityId: jog.id, startsAt, endsAt: new Date(startsAt.getTime() + 90 * 60000), meetingPoint: 'Sayansi Bus Stop (to be confirmed)', route: 'Proposed: towards Mbezi Beach (to be confirmed)', status: 'SCHEDULED' },
        });
      }
    }
  }
}

/**
 * R12 Gaming Hub: each game gets its settings — whether it has guilds, its
 * competition modes, what it calls a player ID and which card statistics a
 * member may show. Only games without settings are touched; everything stays
 * editable in Admin → Gaming → Games.
 */
/**
 * More popular games for the Gaming Hub, each with its settings. Games that
 * already exist (by slug or name) are left exactly as the team set them.
 */
/**
 * Demonstration events, so the events pages show how a full calendar looks.
 * Every one is marked DEMO (shown with the demo label), says so in its text,
 * uses example venues, and cannot be registered for. Delete or replace them in
 * the control centre (Events) once real events are listed.
 */
/** Every Explore subcategory exists as a category (Airbnb stays, national parks, gardens…). Existing ones are untouched. */
/** Freely licensed photos the project already holds, for the listings they show (credit kept). Only where a listing has no photo. */
async function ownPhotos() {
  const pairs: { name: string; src: string; credit: string }[] = [
    { name: 'Arusha Cultural Heritage Centre', src: '/packages/arusha/cultural-heritage-centre.webp', credit: 'Photo: George Lamson, CC BY-SA 2.0, via Wikimedia Commons' },
  ];
  for (const p of pairs) {
    const place = await prisma.place.findFirst({ where: { name: p.name, coverImage: null } });
    if (place) await prisma.place.update({ where: { id: place.id }, data: { coverImage: p.src, imageCredit: p.credit } });
  }
}

async function exploreKinds() {
  const icons: Record<string, string> = { 'Airbnb stays': '🏠', Apartments: '🏢', Hotels: '🏨', Lodges: '🛖', 'National parks': '🦁', 'Parks & gardens': '🌳', Beaches: '🏖️', 'Museums & heritage': '🏛️', Viewpoints: '🌄', 'Zoos & wildlife': '🦒', 'Bars & lounges': '🍸', Cafes: '☕', Restaurants: '🍽️' };
  for (const section of EXPLORE_SECTIONS) {
    for (const [index, name] of section.kinds.entries()) {
      const slug = slugify(name);
      const found = await prisma.category.findFirst({ where: { kind: 'PLACE', OR: [{ slug }, { name }] } });
      if (found) {
        if (!found.section) await prisma.category.update({ where: { id: found.id }, data: { section: section.key } });
        continue;
      }
      await prisma.category.create({ data: { kind: 'PLACE', name, slug, section: section.key, group: section.label, icon: icons[name] ?? section.icon, sortOrder: index } });
    }
  }
}

async function demoEvents() {
  const tz = await prisma.country.findUnique({ where: { code: 'TZ' } });
  const dar = await geoCity('TZ', 'Dar es Salaam');
  const arusha = await geoCity('TZ', 'Arusha');
  if (!tz || !dar) return;
  const note = '\n\nThis is a DEMO event created to show how events work on Enhakkore. It is not a real scheduled event — registration is closed, and the team will replace it with real events.';
  const list: { slug: string; title: string; category: string; summary: string; days: number; hour: number; hours: number; city: 'dar' | 'arusha'; capacity: number; age?: string; dress?: string }[] = [
    { slug: 'demo-sunset-beach-party', title: 'Sunset Beach Party', category: 'Parties', summary: 'DJ sets from golden hour into the night, beach games and food stalls.', days: 6, hour: 17, hours: 6, city: 'dar', capacity: 300, age: '18+', dress: 'Beach casual' },
    { slug: 'demo-silent-disco-night', title: 'Silent Disco Night', category: 'Silent parties', summary: 'Three DJs, three channels, one dance floor — pick your headphones colour.', days: 9, hour: 20, hours: 4, city: 'dar', capacity: 200, age: '18+' },
    { slug: 'demo-afro-live-music-evening', title: 'Afro Live Music Evening', category: 'Music events', summary: 'Live bands playing bongo flava, amapiano and Afrobeats, with an open mic to close.', days: 12, hour: 19, hours: 4, city: 'dar', capacity: 250 },
    { slug: 'demo-cultural-food-festival', title: 'Cultural Food & Music Festival', category: 'Cultural festivals', summary: 'Dishes from across Tanzania, traditional dance performances and craft stalls.', days: 16, hour: 11, hours: 8, city: 'arusha', capacity: 800 },
    { slug: 'demo-board-games-social', title: 'Board Games Social', category: 'Games', summary: 'Card games, board games and quick tournaments — come alone, leave with friends.', days: 4, hour: 18, hours: 3, city: 'dar', capacity: 60 },
    { slug: 'demo-rooftop-networking-mixer', title: 'Rooftop Networking Mixer', category: 'Social gatherings', summary: 'Meet young professionals, creators and founders over soft drinks and city views.', days: 8, hour: 18, hours: 3, city: 'dar', capacity: 120, dress: 'Smart casual' },
    { slug: 'demo-comedy-night', title: 'Stand-up Comedy Night', category: 'Entertainment', summary: 'Five comedians, one host and an evening of laughs in English and Swahili.', days: 14, hour: 19, hours: 3, city: 'arusha', capacity: 150, age: '16+' },
    { slug: 'demo-costume-halloween-party', title: 'Costume Party', category: 'Costume events', summary: 'Dress up as anyone you like — prizes for the best three costumes.', days: 21, hour: 19, hours: 5, city: 'dar', capacity: 180, age: '18+', dress: 'Costume' },
  ];
  for (const item of list) {
    if (await prisma.event.findUnique({ where: { slug: item.slug } })) continue;
    const cat = await category('EVENT', item.category);
    const city = item.city === 'arusha' && arusha ? arusha : dar;
    const startsAt = inDays(item.days, item.hour);
    await prisma.event.create({
      data: {
        slug: item.slug,
        title: `${item.title} (demo)`,
        categoryId: cat.id,
        summary: item.summary,
        description: `${item.summary}${note}`,
        host: 'ENHAKKORE',
        hostName: 'Enhakkore (demo)',
        countryId: tz.id,
        cityId: city.id,
        venue: 'Example venue (demo)',
        startsAt,
        endsAt: new Date(startsAt.getTime() + item.hours * 3_600_000),
        registrationMode: 'ENHAKKORE',
        capacity: item.capacity,
        ageRestriction: item.age ?? null,
        dressCode: item.dress ?? null,
        status: 'PUBLISHED',
        publishedAt: new Date(),
        isDemo: true,
      },
    });
  }
}

async function moreGames() {
  type Mode = { key: string; label: string };
  const list: { name: string; group: string; guilds: boolean; modes: Mode[]; playerId: string; guildId?: string; stats: Mode[]; sortOrder?: number }[] = [
    { name: 'Honor of Kings', group: 'Mobile', guilds: true, modes: [{ key: 'RANKED', label: 'Ranked 5v5' }, { key: 'CLASSIC', label: 'Classic 5v5' }], playerId: 'Honor of Kings player ID', guildId: 'Guild ID', stats: [{ key: 'rank', label: 'Rank' }, { key: 'winRate', label: 'Win rate' }] },
    { name: 'Blood Strike', group: 'Mobile & PC', guilds: true, modes: [{ key: 'BR', label: 'Battle Royale' }, { key: 'SQUAD', label: 'Squad Fight' }], playerId: 'Blood Strike UID', guildId: 'Clan ID', stats: [{ key: 'kd', label: 'K/D' }, { key: 'rank', label: 'Rank' }] },
    { name: 'Clash of Clans', group: 'Mobile', guilds: true, modes: [{ key: 'WAR', label: 'Clan War' }, { key: 'CWL', label: 'Clan War League' }], playerId: 'Player tag (#…)', guildId: 'Clan tag (#…)', stats: [{ key: 'townHall', label: 'Town Hall' }, { key: 'trophies', label: 'Trophies' }] },
    { name: 'Clash Royale', group: 'Mobile', guilds: true, modes: [{ key: '1V1', label: '1 v 1 battle' }, { key: '2V2', label: '2 v 2 battle' }], playerId: 'Player tag (#…)', guildId: 'Clan tag (#…)', stats: [{ key: 'trophies', label: 'Trophies' }, { key: 'arena', label: 'Arena' }] },
    { name: 'Valorant', group: 'PC & console', guilds: false, modes: [{ key: 'COMP', label: 'Competitive 5v5' }, { key: 'PREMIER', label: 'Premier' }], playerId: 'Riot ID (name#tag)', stats: [{ key: 'rank', label: 'Rank' }, { key: 'kd', label: 'K/D' }] },
    { name: 'Dream League Soccer', group: 'Mobile', guilds: false, modes: [{ key: 'ONLINE', label: 'Online match' }], playerId: 'DLS player ID', stats: [{ key: 'division', label: 'Division' }, { key: 'rating', label: 'Team rating' }] },
    { name: '8 Ball Pool', group: 'Mobile', guilds: true, modes: [{ key: '1V1', label: '1 v 1' }, { key: 'TOURNAMENT', label: 'Tournament' }], playerId: 'Unique ID', guildId: 'Club ID', stats: [{ key: 'level', label: 'Level' }, { key: 'winRate', label: 'Win rate' }] },
    { name: 'Stumble Guys', group: 'Mobile & PC', guilds: false, modes: [{ key: 'PARTY', label: 'Party' }, { key: 'BLOCK', label: 'Block Dash' }], playerId: 'Stumble Guys username', stats: [{ key: 'crowns', label: 'Crowns' }] },
    { name: 'Roblox', group: 'Mobile, PC & console', guilds: true, modes: [{ key: 'PLAY', label: 'Play together' }], playerId: 'Roblox username', guildId: 'Group ID', stats: [{ key: 'favourite', label: 'Favourite experience' }] },
    { name: 'Minecraft', group: 'Mobile, PC & console', guilds: false, modes: [{ key: 'SURVIVAL', label: 'Survival' }, { key: 'BEDWARS', label: 'Bed Wars' }], playerId: 'Minecraft username', stats: [{ key: 'edition', label: 'Edition' }] },
    { name: 'Genshin Impact', group: 'Mobile, PC & console', guilds: false, modes: [{ key: 'COOP', label: 'Co-op' }], playerId: 'Genshin UID', stats: [{ key: 'ar', label: 'Adventure Rank' }] },
    { name: 'GTA 6', group: 'Console', guilds: true, sortOrder: 3, modes: [{ key: 'ONLINE', label: 'Online sessions' }, { key: 'STORY', label: 'Story mode' }], playerId: 'PSN ID or Xbox gamertag', guildId: 'Crew name', stats: [{ key: 'level', label: 'Level' }] },
  ];
  for (const [index, game] of list.entries()) {
    const slug = slugify(game.name);
    let category = await prisma.category.findFirst({ where: { kind: 'GAME', OR: [{ slug }, { name: game.name }] }, include: { gameConfig: true } });
    if (!category) {
      category = { ...(await prisma.category.create({ data: { kind: 'GAME', name: game.name, slug, group: game.group, section: 'GAMING', icon: '🎮', sortOrder: game.sortOrder ?? 60 + index } })), gameConfig: null };
    }
    if (category.gameConfig) continue;
    await prisma.gameConfig.create({
      data: { categoryId: category.id, enabled: true, featured: false, supportsGuilds: game.guilds, modes: JSON.stringify(game.modes), playerIdLabel: game.playerId, guildIdLabel: game.guildId ?? 'Guild ID', statFields: JSON.stringify(game.stats) },
    });
  }
}

async function gamingHubGames() {
  type Mode = { key: string; label: string };
  const presets: Record<string, { guilds: boolean; modes: Mode[]; playerId: string; guildId?: string; stats: Mode[]; featured?: boolean }> = {
    'free-fire': { guilds: true, featured: true, modes: [{ key: 'CS', label: 'Clash Squad' }, { key: 'BR', label: 'Battle Royale' }, { key: 'LW', label: 'Lone Wolf' }], playerId: 'Free Fire ID (UID)', guildId: 'Guild ID', stats: [{ key: 'kd', label: 'K/D' }, { key: 'winRate', label: 'Win rate' }, { key: 'matches', label: 'Matches' }] },
    'pubg-mobile': { guilds: true, featured: true, modes: [{ key: 'BR', label: 'Classic (Battle Royale)' }, { key: 'TDM', label: 'Team Deathmatch' }, { key: 'ARENA', label: 'Arena' }], playerId: 'PUBG Mobile Character ID', guildId: 'Clan ID', stats: [{ key: 'kd', label: 'K/D' }, { key: 'tier', label: 'Tier' }, { key: 'matches', label: 'Matches' }] },
    'call-of-duty-mobile': { guilds: true, featured: true, modes: [{ key: 'MP', label: 'Multiplayer' }, { key: 'BR', label: 'Battle Royale' }], playerId: 'COD Mobile UID', guildId: 'Clan ID', stats: [{ key: 'kd', label: 'K/D' }, { key: 'rank', label: 'Rank' }] },
    'mobile-legends': { guilds: true, modes: [{ key: 'RANKED', label: 'Ranked 5v5' }, { key: 'CLASSIC', label: 'Classic 5v5' }], playerId: 'MLBB ID (with server)', guildId: 'Squad ID', stats: [{ key: 'rank', label: 'Rank' }, { key: 'winRate', label: 'Win rate' }] },
    efootball: { guilds: false, featured: true, modes: [{ key: '1V1', label: '1 v 1 online' }, { key: 'COOP', label: 'Co-op' }], playerId: 'eFootball ID', stats: [{ key: 'matches', label: 'Matches' }, { key: 'winRate', label: 'Win rate' }, { key: 'goals', label: 'Goals' }] },
    'ea-sports-fc': { guilds: false, featured: true, modes: [{ key: '1V1', label: '1 v 1' }, { key: 'PRO_CLUBS', label: 'Pro Clubs' }], playerId: 'EA ID', stats: [{ key: 'matches', label: 'Matches' }, { key: 'winRate', label: 'Win rate' }, { key: 'goals', label: 'Goals' }] },
    'ea-sports-fc-mobile': { guilds: false, modes: [{ key: 'H2H', label: 'Head to head' }, { key: 'VSA', label: 'VS Attack' }], playerId: 'FC Mobile account ID', stats: [{ key: 'ovr', label: 'Team OVR' }, { key: 'division', label: 'Division' }] },
    fortnite: { guilds: false, featured: true, modes: [{ key: 'BR', label: 'Battle Royale' }, { key: 'ZB', label: 'Zero Build' }], playerId: 'Epic Games username', stats: [{ key: 'wins', label: 'Wins' }, { key: 'kd', label: 'K/D' }] },
  };
  const games = await prisma.category.findMany({ where: { kind: 'GAME' }, include: { gameConfig: true } });
  for (const game of games) {
    if (game.gameConfig) continue;
    const preset = presets[game.slug];
    await prisma.gameConfig.create({
      data: {
        categoryId: game.id,
        enabled: true,
        featured: preset?.featured ?? false,
        supportsGuilds: preset?.guilds ?? false,
        modes: JSON.stringify(preset?.modes ?? []),
        playerIdLabel: preset?.playerId ?? 'Player ID',
        guildIdLabel: preset?.guildId ?? 'Guild ID',
        statFields: JSON.stringify(preset?.stats ?? [{ key: 'matches', label: 'Matches' }]),
      },
    });
  }
}

/* ------------------------------ R19: Experiences ------------------------------ */

/** Where the older eight-section categories go among the six Experiences categories. */
const OLD_SECTION: Record<string, string | null> = { SPORTS: 'SPORTS', OUTDOOR: 'SPORTS', ARTS: 'ARTS', LEARNING: 'LEARNING', GAMING: 'ENTERTAINMENT', OTHER: null };
const PARTY_TO_EVENTS = /concert|festival|award|cultural|private|conference|exhibition/i;
const COMMUNITY_TO = (name: string) => (/sport/i.test(name) ? 'SPORTS' : /gaming/i.test(name) ? 'ENTERTAINMENT' : /photo|art/i.test(name) ? 'ARTS' : /business|study/i.test(name) ? 'LEARNING' : /social/i.test(name) ? 'NIGHTLIFE' : null);

/**
 * The six Experiences categories and their subcategories as Category rows
 * (EVENT kind for Events, so events keep one record each), and the older
 * categories filed under the new six. Existing records keep their category.
 */
async function experiencesTaxonomy() {
  for (const section of EXPERIENCE_CATEGORIES) {
    const kind = section.key === 'EVENTS' ? 'EVENT' : 'ACTIVITY';
    let order = 0;
    for (const name of section.subcategories) {
      order += 1;
      const slug = slugify(`${section.key === 'EVENTS' ? 'event ' : ''}${name}`);
      const found = await prisma.category.findFirst({ where: { kind, OR: [{ name }, { slug }] } });
      if (found) await prisma.category.update({ where: { id: found.id }, data: { experienceSection: section.key, sortOrder: order, status: 'PUBLISHED' } });
      else await prisma.category.create({ data: { kind, name, slug, section: section.key, group: section.key, experienceSection: section.key, sortOrder: order } });
    }
  }
  // Older categories: filed under the new six without changing their own section.
  const rest = await prisma.category.findMany({ where: { experienceSection: null, kind: { in: ['ACTIVITY', 'EVENT'] } } });
  for (const c of rest) {
    let to: string | null = null;
    if (c.section === 'PARTIES') to = c.kind === 'EVENT' || PARTY_TO_EVENTS.test(c.name) ? 'EVENTS' : 'NIGHTLIFE';
    else if (c.section === 'COMMUNITIES') to = COMMUNITY_TO(c.name);
    else if (c.kind === 'EVENT') to = 'EVENTS';
    else to = OLD_SECTION[c.section ?? ''] ?? null;
    if (to) await prisma.category.update({ where: { id: c.id }, data: { experienceSection: to } });
  }
  // Games belong to Entertainment (Esports & Spectator Entertainment).
  await prisma.category.updateMany({ where: { kind: 'GAME', experienceSection: null }, data: { experienceSection: 'ENTERTAINMENT' } });
}

/** Football leagues and competitions, for the Teams & Clubs filters. Clubs themselves are added by the team. */
async function leagues() {
  const football = await prisma.category.findFirst({ where: { kind: 'ACTIVITY', name: 'Football' } });
  let order = 0;
  for (const l of FOOTBALL_LEAGUES) {
    order += 1;
    if (await prisma.league.findUnique({ where: { slug: l.slug } })) continue;
    const country = l.country ? await prisma.country.findUnique({ where: { code: l.country } }) : null;
    await prisma.league.create({ data: { slug: l.slug, name: l.name, shortName: l.shortName, sportId: football?.id ?? null, countryId: country?.id ?? null, level: l.level, sortOrder: order } });
  }
}

/**
 * No demonstration content on the live site any more: demo activities,
 * events, experiences, communities, places, tournaments, trips and impact
 * projects are archived (kept, not deleted, so nothing is lost).
 * Local and test databases keep theirs.
 */
async function noDemos() {
  if (process.env.NODE_ENV !== 'production') return;
  await prisma.activity.updateMany({ where: { isDemo: true }, data: { status: 'ARCHIVED' } });
  await prisma.event.updateMany({ where: { isDemo: true }, data: { status: 'ARCHIVED' } });
  await prisma.experience.updateMany({ where: { isDemo: true }, data: { status: 'ARCHIVED' } });
  await prisma.community.updateMany({ where: { isDemo: true }, data: { status: 'ARCHIVED' } });
  await prisma.place.updateMany({ where: { isDemo: true }, data: { status: 'ARCHIVED' } });
  await prisma.tournament.updateMany({ where: { isDemo: true }, data: { status: 'ARCHIVED' } });
  await prisma.trip.updateMany({ where: { isDemo: true }, data: { status: 'ARCHIVED' } });
  await prisma.impactProject.updateMany({ where: { isDemo: true }, data: { status: 'DRAFT' } });
  console.log('[bootstrap] demo content archived');
}

/**
 * Older categories had "main category" ticked for the previous design. Under
 * the six Experiences categories only the listed subcategories are tiles; the
 * flag is cleared on the rest so the team's own additions are the only extras.
 */
async function sportsTiles() {
  for (const section of EXPERIENCE_CATEGORIES) {
    const names = section.subcategories as readonly string[];
    const slugs = new Set(names.flatMap((n) => [slugify(n), slugify(`event ${n}`)]));
    const rows = await prisma.category.findMany({ where: { experienceSection: section.key, featured: true } });
    for (const r of rows) if (!names.includes(r.name) && !slugs.has(r.slug)) await prisma.category.update({ where: { id: r.id }, data: { featured: false } });
  }
}
