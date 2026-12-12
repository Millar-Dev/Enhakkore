import { Router } from 'express';
import { z } from 'zod';
import {
  HOST_AUDIENCES,
  HOST_FIELD_TYPES,
  HOST_GROUPS,
  HOST_MODULES,
  HOST_OPTIONS,
  HOST_VISIBILITIES,
  type BuilderSettings,
  type HostFieldType,
  slugify,
} from '@enhakkore/shared';
import { ApiError, route } from '../../lib/http';
import { prisma } from '../../lib/prisma';
import { assertPermission } from '../../middleware/auth';
import { audit } from '../../services/audit';
import { allBuilderOptions, getBuilderSettings, saveBuilderSettings } from '../../services/builderSettings';

/**
 * Admin → Hosting builder. The team decides which kinds of listing members
 * can host, who may host each, the minimum age, whether the team checks every
 * listing first, public/private, and the extra questions asked. New ordinary
 * kinds are added here and filed under an existing category, so no developer
 * is needed for them. Every change is in the audit trail.
 */
export const builderAdminRouter = Router();

const fieldSchema = z.object({
  key: z.string().trim().regex(/^[a-zA-Z][a-zA-Z0-9]{0,39}$/, 'Field keys use letters and numbers only.'),
  label: z.string().trim().min(1).max(60),
  type: z.enum(HOST_FIELD_TYPES as [HostFieldType, ...HostFieldType[]]),
  options: z.array(z.string().trim().min(1).max(60)).max(30).optional(),
  unit: z.string().trim().max(20).optional(),
  placeholder: z.string().trim().max(120).optional(),
  help: z.string().trim().max(200).optional(),
  required: z.boolean().optional(),
  min: z.number().optional(),
  max: z.number().optional(),
}).superRefine((f, ctx) => {
  if ((f.type === 'select' || f.type === 'chips') && !(f.options && f.options.length >= 2)) ctx.addIssue({ code: 'custom', message: `“${f.label}” needs at least two choices.` });
});

const fieldsSchema = z.array(fieldSchema).max(20).superRefine((fields, ctx) => {
  const keys = fields.map((f) => f.key.toLowerCase());
  if (new Set(keys).size !== keys.length) ctx.addIssue({ code: 'custom', message: 'Two questions have the same key.' });
});

const settingsSchema = z.object({
  enabled: z.boolean().optional(),
  label: z.string().trim().max(60).optional(),
  icon: z.string().trim().max(8).optional(),
  blurb: z.string().trim().max(160).optional(),
  hosts: z.enum(HOST_AUDIENCES).optional(),
  minAge: z.number().int().min(13).max(99).nullable().optional(),
  alwaysReview: z.boolean().optional(),
  visibility: z.enum(HOST_VISIBILITIES).optional(),
  fields: fieldsSchema.nullable().optional(),
  sortOrder: z.number().int().min(0).max(10_000).optional(),
});

const TRIP_TYPES = ['GROUP', 'PRIVATE', 'SAFARI', 'BEACH', 'ADVENTURE', 'CULTURAL', 'INTERNATIONAL'] as const;
const customSchema = z.object({
  label: z.string().trim().min(2).max(60),
  icon: z.string().trim().min(1).max(8),
  blurb: z.string().trim().max(160).default(''),
  destination: z.enum(['ACTIVITY', 'EVENT', 'TRAVEL']),
  categoryId: z.string().optional(),
  tripType: z.enum(TRIP_TYPES).optional(),
  module: z.enum(Object.keys(HOST_MODULES) as [keyof typeof HOST_MODULES, ...(keyof typeof HOST_MODULES)[]]).optional(),
});

async function hostableCategories() {
  return prisma.category.findMany({
    where: { kind: { in: ['ACTIVITY', 'EVENT'] }, status: { not: 'ARCHIVED' } },
    orderBy: [{ kind: 'asc' }, { sortOrder: 'asc' }, { name: 'asc' }],
    select: { id: true, kind: true, name: true, slug: true, parentId: true, status: true, hostable: true, requiresReview: true, builderFields: true },
  });
}

builderAdminRouter.get(
  '/builder',
  route(async (req, res) => {
    assertPermission(req, 'catalogue.view');
    const [options, categories] = await Promise.all([allBuilderOptions(), hostableCategories()]);
    const used = await prisma.activity.groupBy({ by: ['builderKey'], where: { builderKey: { not: null } }, _count: { _all: true } });
    const usedEvents = await prisma.event.groupBy({ by: ['builderKey'], where: { builderKey: { not: null } }, _count: { _all: true } });
    const count = new Map<string, number>();
    for (const row of [...used, ...usedEvents]) if (row.builderKey) count.set(row.builderKey, (count.get(row.builderKey) ?? 0) + row._count._all);
    res.json({
      groups: HOST_GROUPS.filter((g) => g.destination !== 'OTHER'),
      modules: Object.fromEntries(Object.entries(HOST_MODULES).map(([key, fields]) => [key, fields])),
      categories: categories.map(({ builderFields: _b, ...c }) => c),
      options: options.map((o) => {
        const kind = o.destination === 'EVENT' ? 'EVENT' : 'ACTIVITY';
        const category = o.destination === 'TRAVEL' ? null : (o.categorySlugs ?? []).map((slug) => categories.find((c) => c.slug === slug && c.kind === kind)).find(Boolean) ?? null;
        let categoryFields: unknown[] = [];
        try { categoryFields = category ? JSON.parse(category.builderFields) : []; } catch { /* none */ }
        const builtIn = HOST_OPTIONS.find((b) => b.key === o.key) ?? null;
        return {
          ...o,
          builtIn: builtIn ? { label: builtIn.label, icon: builtIn.icon, blurb: builtIn.blurb } : null,
          moduleFields: o.module ? HOST_MODULES[o.module] : [],
          category: category ? { id: category.id, name: category.name, status: category.status, hostable: category.hostable, requiresReview: category.requiresReview, fields: categoryFields } : null,
          listings: count.get(o.key) ?? 0,
        };
      }),
    });
  }),
);

async function mutate(change: (s: BuilderSettings) => BuilderSettings) {
  const before = await getBuilderSettings();
  const after = change(structuredClone(before));
  await saveBuilderSettings(after);
  return { before, after };
}

builderAdminRouter.patch(
  '/builder/options/:key',
  route(async (req, res) => {
    assertPermission(req, 'catalogue.edit');
    const key = req.params.key;
    const option = (await allBuilderOptions()).find((o) => o.key === key);
    if (!option) throw ApiError.notFound('That kind of listing was not found.');
    const input = settingsSchema.parse(req.body);
    const { before, after } = await mutate((s) => {
      const next = { ...(s.options[key] ?? {}), ...input };
      if (input.fields === null || (input.fields && !input.fields.length)) delete next.fields;
      if (input.minAge === null) delete next.minAge;
      s.options[key] = next;
      return s;
    });
    await audit(req, { action: 'settings', entityType: 'builder', entityId: key, summary: `Hosting builder: changed “${option.label}” (${Object.keys(input).join(', ')})`, before: before.options[key] ?? {}, after: after.options[key] });
    const updated = (await allBuilderOptions()).find((o) => o.key === key);
    res.json(updated);
  }),
);

builderAdminRouter.post(
  '/builder/options',
  route(async (req, res) => {
    assertPermission(req, 'catalogue.create');
    const input = customSchema.parse(req.body);
    let categorySlug: string | undefined;
    if (input.destination !== 'TRAVEL') {
      if (!input.categoryId) throw ApiError.unprocessable('Choose the category it is listed under.');
      const category = await prisma.category.findFirst({ where: { id: input.categoryId, kind: input.destination, status: { not: 'ARCHIVED' } }, select: { slug: true } });
      if (!category) throw ApiError.unprocessable(`Choose an ${input.destination === 'EVENT' ? 'event' : 'activity'} category from the list.`);
      categorySlug = category.slug;
    }
    const all = await allBuilderOptions();
    const base = `c-${slugify(input.label).slice(0, 30) || 'kind'}`;
    let key = base;
    for (let n = 2; all.some((o) => o.key === key); n++) key = `${base}-${n}`;
    if (all.filter((o) => o.custom).length >= 100) throw ApiError.conflict('There are already 100 added kinds. Switch off ones you no longer need.');
    const { after } = await mutate((s) => {
      s.custom.push({ key, label: input.label, icon: input.icon, blurb: input.blurb, destination: input.destination, categorySlug, tripType: input.destination === 'TRAVEL' ? input.tripType ?? 'GROUP' : undefined, module: input.module ?? (input.destination === 'TRAVEL' ? 'trip' : undefined) });
      return s;
    });
    await audit(req, { action: 'create', entityType: 'builder', entityId: key, summary: `Hosting builder: added “${input.label}” (${input.destination.toLowerCase()})`, after: after.custom.find((c) => c.key === key) });
    res.status(201).json((await allBuilderOptions()).find((o) => o.key === key));
  }),
);

/** Only kinds the team added can be deleted, and only while no listing uses them. Built-in kinds are switched off instead. */
builderAdminRouter.delete(
  '/builder/options/:key',
  route(async (req, res) => {
    assertPermission(req, 'catalogue.delete');
    const key = req.params.key;
    const settings = await getBuilderSettings();
    const custom = settings.custom.find((c) => c.key === key);
    if (!custom) throw ApiError.badRequest('Built-in kinds cannot be deleted. Switch it off instead.');
    const [activities, events] = await Promise.all([prisma.activity.count({ where: { builderKey: key } }), prisma.event.count({ where: { builderKey: key } })]);
    if (activities + events > 0) throw ApiError.conflict('Listings were made with this kind, so it is kept. Switch it off to stop new ones.', 'in_use');
    await mutate((s) => {
      s.custom = s.custom.filter((c) => c.key !== key);
      delete s.options[key];
      return s;
    });
    await audit(req, { action: 'delete', entityType: 'builder', entityId: key, summary: `Hosting builder: deleted “${custom.label}”`, before: custom });
    res.json({ ok: true });
  }),
);
