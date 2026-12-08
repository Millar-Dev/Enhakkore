import { Router } from 'express';
import { z } from 'zod';
import { slugify } from '@enhakkore/shared';
import { ApiError, route } from '../../lib/http';
import { prisma } from '../../lib/prisma';
import { assertPermission } from '../../middleware/auth';
import { audit } from '../../services/audit';
import { subSlug } from '../../services/eventTaxonomy';

/**
 * Admin → Content → Event categories. Main categories (kind EVENT, no parent),
 * their subcategories (kind EVENT, with a parent) and event tags (kind
 * EVENT_TAG). "Active" is status PUBLISHED; a switched-off category is DRAFT;
 * archived is ARCHIVED. Nothing that events use is ever deleted outright.
 */
export const eventCategoriesRouter = Router();

const KINDS = ['EVENT', 'EVENT_TAG'] as const;
const SELECT = { id: true, kind: true, name: true, slug: true, description: true, icon: true, coverImage: true, parentId: true, sortOrder: true, status: true, visible: true, createdAt: true } as const;

async function usage(ids: string[]) {
  const [byMain, bySub, activities] = await Promise.all([
    prisma.event.groupBy({ by: ['categoryId'], where: { categoryId: { in: ids } }, _count: { _all: true } }),
    prisma.event.groupBy({ by: ['subcategoryId'], where: { subcategoryId: { in: ids } }, _count: { _all: true } }),
    prisma.activity.groupBy({ by: ['categoryId'], where: { categoryId: { in: ids } }, _count: { _all: true } }),
  ]);
  const map = new Map<string, number>();
  for (const row of byMain) if (row.categoryId) map.set(row.categoryId, (map.get(row.categoryId) ?? 0) + row._count._all);
  for (const row of bySub) if (row.subcategoryId) map.set(row.subcategoryId, (map.get(row.subcategoryId) ?? 0) + row._count._all);
  for (const row of activities) if (row.categoryId) map.set(row.categoryId, (map.get(row.categoryId) ?? 0) + row._count._all);
  return map;
}

/** Events whose tag list holds this exact tag (tags are stored as a JSON list of names). */
async function eventsTagged(name: string) {
  const rows = await prisma.event.findMany({ where: { tags: { contains: JSON.stringify(name) } }, select: { id: true, tags: true } });
  return rows.filter((row) => { try { return (JSON.parse(row.tags) as string[]).includes(name); } catch { return false; } });
}

eventCategoriesRouter.get(
  '/event-categories',
  route(async (req, res) => {
    assertPermission(req, 'catalogue.view');
    const q = typeof req.query.q === 'string' ? req.query.q.trim().toLowerCase() : '';
    const rows = await prisma.category.findMany({ where: { kind: { in: [...KINDS] } }, orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }], select: SELECT });
    const counts = await usage(rows.filter((r) => r.kind === 'EVENT').map((r) => r.id));
    const tagRows = rows.filter((r) => r.kind === 'EVENT_TAG');
    const tagged = await prisma.event.findMany({ where: { tags: { not: '[]' } }, select: { tags: true } });
    const tagCount = new Map<string, number>();
    for (const row of tagged) { try { for (const t of JSON.parse(row.tags) as string[]) tagCount.set(t, (tagCount.get(t) ?? 0) + 1); } catch { /* skip */ } }

    const withCount = (r: (typeof rows)[number]) => ({ ...r, events: counts.get(r.id) ?? 0 });
    const mains = rows.filter((r) => r.kind === 'EVENT' && !r.parentId).map((main) => ({
      ...withCount(main),
      children: rows.filter((r) => r.parentId === main.id).map(withCount),
    }));
    const match = (name: string) => !q || name.toLowerCase().includes(q);
    res.json({
      categories: mains.filter((m) => match(m.name) || m.children.some((c) => match(c.name))).map((m) => (q && !match(m.name) ? { ...m, children: m.children.filter((c) => match(c.name)) } : m)),
      tags: tagRows.filter((t) => match(t.name)).map((t) => ({ ...t, events: tagCount.get(t.name) ?? 0 })),
    });
  }),
);

const baseSchema = z.object({
  name: z.string().trim().min(2, 'At least 2 characters.').max(80),
  description: z.string().trim().max(500).optional().nullable(),
  icon: z.string().trim().max(8).optional().nullable(),
  coverImage: z.string().trim().max(1000).optional().nullable(),
  visible: z.boolean().optional(),
  active: z.boolean().optional(),
});
const createSchema = baseSchema.extend({ kind: z.enum(KINDS).default('EVENT'), parentId: z.string().max(60).optional().nullable() });
const updateSchema = baseSchema.partial().extend({ parentId: z.string().max(60).optional().nullable(), archived: z.boolean().optional() });

async function assertNoDuplicate(kind: string, parentId: string | null, name: string, exceptId?: string) {
  const siblings = await prisma.category.findMany({ where: { kind, parentId, ...(exceptId ? { id: { not: exceptId } } : {}) }, select: { name: true } });
  if (siblings.some((s) => s.name.trim().toLowerCase() === name.trim().toLowerCase())) {
    throw new ApiError(409, `“${name}” already exists here.`, 'duplicate');
  }
}

async function freeSlug(kind: string, base: string) {
  let slug = base || 'category';
  for (let n = 2; await prisma.category.findUnique({ where: { kind_slug: { kind, slug } } }); n++) slug = `${base}-${n}`;
  return slug;
}

async function checkParent(kind: string, parentId: string | null | undefined) {
  if (!parentId) return null;
  if (kind !== 'EVENT') throw new ApiError(422, 'Tags have no subcategories.', 'validation_error');
  const parent = await prisma.category.findUnique({ where: { id: parentId } });
  if (!parent || parent.kind !== 'EVENT') throw new ApiError(422, 'Choose a main category.', 'validation_error', { parentId: 'Choose a main category.' });
  if (parent.parentId) throw new ApiError(422, 'Subcategories go one level deep.', 'validation_error', { parentId: 'Choose a main category.' });
  return parent;
}

eventCategoriesRouter.post(
  '/event-categories',
  route(async (req, res) => {
    assertPermission(req, 'catalogue.create');
    const input = createSchema.parse(req.body);
    const parent = await checkParent(input.kind, input.parentId);
    await assertNoDuplicate(input.kind, parent?.id ?? null, input.name);
    const last = await prisma.category.findFirst({ where: { kind: input.kind, parentId: parent?.id ?? null }, orderBy: { sortOrder: 'desc' }, select: { sortOrder: true } });
    const row = await prisma.category.create({
      data: {
        kind: input.kind, name: input.name, slug: await freeSlug(input.kind, parent ? subSlug(parent.slug, input.name) : slugify(input.name)),
        parentId: parent?.id ?? null, description: input.description || null, icon: input.icon || null, coverImage: input.coverImage || null,
        visible: input.visible ?? true, status: input.active === false ? 'DRAFT' : 'PUBLISHED', sortOrder: (last?.sortOrder ?? -10) + 10,
        featured: input.kind === 'EVENT' && !parent, ...(input.kind === 'EVENT' && !parent ? { experienceSection: 'EVENTS' } : {}),
      },
      select: SELECT,
    });
    await audit(req, { action: 'create', entityType: 'event-categories', entityId: row.id, summary: `Added ${input.kind === 'EVENT_TAG' ? 'event tag' : parent ? `subcategory of “${parent.name}”` : 'event category'} “${row.name}”`, after: row });
    res.status(201).json(row);
  }),
);

eventCategoriesRouter.patch(
  '/event-categories/:id',
  route(async (req, res) => {
    assertPermission(req, 'catalogue.edit');
    const before = await prisma.category.findUnique({ where: { id: String(req.params.id) }, select: SELECT });
    if (!before || !KINDS.includes(before.kind as (typeof KINDS)[number])) throw ApiError.notFound('No such category.');
    const input = updateSchema.parse(req.body);
    let parentId = before.parentId;
    if (input.parentId !== undefined && input.parentId !== before.parentId) {
      // Only subcategories move, and only between main categories; events filed under it keep a valid pair.
      if (!before.parentId || !input.parentId) throw new ApiError(422, 'A main category cannot become a subcategory, or the other way round.', 'validation_error');
      const parent = await checkParent(before.kind, input.parentId);
      const inUse = await prisma.event.count({ where: { subcategoryId: before.id } });
      if (inUse) throw new ApiError(409, `${inUse} event(s) use this subcategory under its current category. Reassign them first.`, 'in_use');
      parentId = parent!.id;
    }
    if (input.name && input.name !== before.name) await assertNoDuplicate(before.kind, parentId, input.name, before.id);
    else if (parentId !== before.parentId) await assertNoDuplicate(before.kind, parentId, before.name, before.id);

    const status = input.archived ? 'ARCHIVED' : input.active === undefined ? (input.archived === false && before.status === 'ARCHIVED' ? 'DRAFT' : undefined) : input.active ? 'PUBLISHED' : 'DRAFT';
    const row = await prisma.category.update({
      where: { id: before.id },
      data: {
        ...(input.name ? { name: input.name } : {}),
        ...(input.description !== undefined ? { description: input.description || null } : {}),
        ...(input.icon !== undefined ? { icon: input.icon || null } : {}),
        ...(input.coverImage !== undefined ? { coverImage: input.coverImage || null } : {}),
        ...(input.visible !== undefined ? { visible: input.visible } : {}),
        ...(status ? { status } : {}),
        parentId,
      },
      select: SELECT,
    });
    // Tags are stored on events by name: a renamed tag is renamed on them too.
    if (before.kind === 'EVENT_TAG' && input.name && input.name !== before.name) {
      for (const event of await eventsTagged(before.name)) {
        const tags = (JSON.parse(event.tags) as string[]).map((t) => (t === before.name ? row.name : t));
        await prisma.event.update({ where: { id: event.id }, data: { tags: JSON.stringify([...new Set(tags)]) } });
      }
    }
    await audit(req, { action: 'update', entityType: 'event-categories', entityId: row.id, summary: `Updated “${row.name}”`, before, after: row });
    res.json(row);
  }),
);

eventCategoriesRouter.post(
  '/event-categories/reorder',
  route(async (req, res) => {
    assertPermission(req, 'catalogue.edit');
    const { ids } = z.object({ ids: z.array(z.string().max(60)).min(1).max(200) }).parse(req.body);
    const rows = await prisma.category.findMany({ where: { id: { in: ids } }, select: { id: true, kind: true, parentId: true } });
    if (rows.length !== ids.length || new Set(rows.map((r) => `${r.kind}|${r.parentId}`)).size !== 1 || !KINDS.includes(rows[0]!.kind as (typeof KINDS)[number])) {
      throw new ApiError(422, 'Reorder one list at a time.', 'validation_error');
    }
    await prisma.$transaction(ids.map((id, index) => prisma.category.update({ where: { id }, data: { sortOrder: index * 10 } })));
    await audit(req, { action: 'update', entityType: 'event-categories', summary: `Reordered ${ids.length} event categories` });
    res.json({ ok: true });
  }),
);

/**
 * Deletes a category nothing uses. One that events use is either moved to
 * `reassignTo` first, or archived instead (`archive=1`) — never deleted with
 * events still pointing at it.
 */
eventCategoriesRouter.delete(
  '/event-categories/:id',
  route(async (req, res) => {
    assertPermission(req, 'catalogue.delete');
    const row = await prisma.category.findUnique({ where: { id: String(req.params.id) }, include: { _count: { select: { children: true, events: true, subEvents: true, activities: true, communities: true, places: true, experiences: true } } } });
    if (!row || !KINDS.includes(row.kind as (typeof KINDS)[number])) throw ApiError.notFound('No such category.');
    const reassignTo = typeof req.query.reassignTo === 'string' ? req.query.reassignTo : '';
    const archive = req.query.archive === '1';

    if (archive) {
      await prisma.category.update({ where: { id: row.id }, data: { status: 'ARCHIVED' } });
      await audit(req, { action: 'archive', entityType: 'event-categories', entityId: row.id, summary: `Archived “${row.name}” (its events keep it)` });
      return res.json({ archived: true });
    }

    if (row.kind === 'EVENT_TAG') {
      const tagged = await eventsTagged(row.name);
      if (tagged.length) throw new ApiError(409, `${tagged.length} event(s) use this tag. Archive it instead, or remove it from those events first.`, 'in_use', { events: tagged.length });
    } else {
      if (row._count.communities || row._count.places || row._count.experiences) throw new ApiError(409, 'Other listings use this category. Archive it instead.', 'in_use');
      if (row._count.children) throw new ApiError(409, 'Move or remove its subcategories first.', 'has_children', { children: row._count.children });
      const linked = row._count.events + row._count.subEvents + row._count.activities;
      if (linked && !reassignTo) throw new ApiError(409, `${linked} listing(s) use this category. Choose a category to move them to, or archive it.`, 'in_use', { events: linked });
      if (linked) {
        const target = await prisma.category.findUnique({ where: { id: reassignTo } });
        if (!target || target.kind !== 'EVENT' || target.id === row.id) throw new ApiError(422, 'Choose another event category to move them to.', 'validation_error');
        if (!row.parentId) {
          if (target.parentId) throw new ApiError(422, 'Move them to a main category.', 'validation_error');
          await prisma.$transaction([
            // Their subcategories belonged to the old category, so they are cleared.
            prisma.event.updateMany({ where: { categoryId: row.id }, data: { categoryId: target.id, subcategoryId: null } }),
            prisma.activity.updateMany({ where: { categoryId: row.id }, data: { categoryId: target.id } }),
          ]);
        } else {
          if (target.parentId !== row.parentId) throw new ApiError(422, 'Move them to a subcategory of the same main category.', 'validation_error');
          await prisma.event.updateMany({ where: { subcategoryId: row.id }, data: { subcategoryId: target.id } });
        }
        await audit(req, { action: 'update', entityType: 'event-categories', entityId: row.id, summary: `Moved ${linked} listing(s) from “${row.name}” to “${target.name}”` });
      }
    }
    await prisma.category.delete({ where: { id: row.id } });
    await audit(req, { action: 'delete', entityType: 'event-categories', entityId: row.id, summary: `Deleted “${row.name}”`, before: row });
    res.json({ deleted: true });
  }),
);
