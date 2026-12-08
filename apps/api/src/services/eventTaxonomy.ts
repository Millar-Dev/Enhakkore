import type { PrismaClient } from '@prisma/client';
import { slugify } from '@enhakkore/shared';

/**
 * The ten main event categories and their subcategories (R41). Added once;
 * after that the team manages them in Admin → Content → Event categories, so
 * a renamed, hidden or removed category is never brought back by a deploy.
 */
export const EVENT_TAXONOMY: { name: string; icon: string; description: string; children: string[] }[] = [
  { name: 'Music & Festivals', icon: '🎵', description: 'Concerts, festivals and live performances.', children: ['Concerts', 'Music Festivals', 'Cultural Festivals', 'Live Performances'] },
  { name: 'Business & Networking', icon: '💼', description: 'Conferences, networking and business forums.', children: ['Conferences', 'Networking', 'Business Forums', 'Entrepreneurship'] },
  { name: 'Education & Campus', icon: '🎓', description: 'Workshops, seminars, graduations and university events.', children: ['Workshops', 'Seminars', 'Graduations', 'University Events'] },
  { name: 'Sports Competitions', icon: '🏆', description: 'Matches, tournaments and athletics meets.', children: ['Football', 'Basketball', 'Tennis', 'Athletics', 'Other Competitions'] },
  { name: 'Arts & Culture', icon: '🎨', description: 'Exhibitions, fashion shows, pageants and theatre.', children: ['Art Exhibitions', 'Fashion Shows', 'Pageants', 'Theatre'] },
  { name: 'Charity & Fundraising', icon: '🤝', description: 'Fundraisers, galas and community causes.', children: ['Fundraisers', 'Charity Galas', 'Awareness Campaigns', 'Community Causes'] },
  { name: 'Technology & Innovation', icon: '💡', description: 'Tech expos, startup events and hackathons.', children: ['Tech Expos', 'Startup Events', 'Hackathons', 'Innovation Forums'] },
  { name: 'Food & Lifestyle', icon: '🍽️', description: 'Food festivals, culinary events and lifestyle fairs.', children: ['Food Festivals', 'Culinary Events', 'Lifestyle Fairs'] },
  { name: 'Awards & Ceremonies', icon: '🏅', description: 'Award nights and official celebrations.', children: ['Award Nights', 'Recognition Ceremonies', 'Official Celebrations'] },
  { name: 'Government & Official', icon: '🏛️', description: 'Public forums, official launches and civic events.', children: ['Public Forums', 'Official Launches', 'Civic Events'] },
];

/** Subcategory slugs carry their parent's, so "Cultural Festivals" never clashes with an older top-level category. */
export const subSlug = (parentSlug: string, name: string) => `${parentSlug}--${slugify(name)}`;

/**
 * Adds any missing category (matched by slug, so it never duplicates) and
 * returns what it did. Older top-level event categories that no event uses
 * are switched off for new events — never deleted; ones in use are left as they are.
 */
export async function seedEventTaxonomy(prisma: PrismaClient, opts: { retireUnusedLegacy?: boolean } = {}) {
  let created = 0;
  const mainIds: string[] = [];
  for (const [index, main] of EVENT_TAXONOMY.entries()) {
    const slug = slugify(main.name);
    let parent = await prisma.category.findUnique({ where: { kind_slug: { kind: 'EVENT', slug } } });
    if (!parent) {
      parent = await prisma.category.create({
        data: { kind: 'EVENT', name: main.name, slug, icon: main.icon, description: main.description, featured: true, sortOrder: index * 10, status: 'PUBLISHED', visible: true, experienceSection: 'EVENTS' },
      });
      created++;
    }
    mainIds.push(parent.id);
    for (const [childIndex, name] of main.children.entries()) {
      const childSlug = subSlug(slug, name);
      const found = await prisma.category.findUnique({ where: { kind_slug: { kind: 'EVENT', slug: childSlug } } });
      if (found) continue;
      await prisma.category.create({
        data: { kind: 'EVENT', name, slug: childSlug, parentId: parent.id, sortOrder: childIndex * 10, status: 'PUBLISHED', visible: true },
      });
      created++;
    }
  }
  let retired = 0;
  if (opts.retireUnusedLegacy) {
    const legacy = await prisma.category.findMany({
      where: { kind: 'EVENT', parentId: null, id: { notIn: mainIds }, status: 'PUBLISHED' },
      select: { id: true, _count: { select: { events: true, subEvents: true, activities: true, children: true } } },
    });
    const unused = legacy.filter((row) => !row._count.events && !row._count.subEvents && !row._count.activities && !row._count.children).map((row) => row.id);
    if (unused.length) retired = (await prisma.category.updateMany({ where: { id: { in: unused } }, data: { status: 'DRAFT' } })).count;
  }
  return { created, retired };
}
