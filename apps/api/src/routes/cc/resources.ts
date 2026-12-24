import { Router, type Request } from 'express';
import { z } from 'zod';
import { resourceByKey, TEAM_ONLY_FIELDS, type ResourceDef } from '@enhakkore/shared';
import { ApiError, pageParams, paginated, route } from '../../lib/http';
import { prisma } from '../../lib/prisma';
import { textContains } from '../../lib/search';
import { assertPermission, assertRightTo, can, rightTo } from '../../middleware/auth';
import { audit, changedFields } from '../../services/audit';
import { notifyStaff } from '../../services/notifications';
import { paymentInstructionsIn } from '../../services/paymentText';
import { buildData, ensureSlug, toForm, toPublic, type Row, type SaveContext } from '../../services/resources/engine';
import { HAS_PUBLISHED_AT, hooksFor } from '../../services/resources/hooks';
import { storyFields, storyIsChecked, wordChecker } from '../../services/wordHighlights';
import { listingContactFields, listingWithoutContacts, listingsOfDeleted } from '../../services/deletedAccounts';

/* eslint-disable @typescript-eslint/no-explicit-any */

/**
 * One router for every content type in the control centre:
 *
 *   GET    /cc/r/:resource            list, search, filter, sort, page
 *   GET    /cc/r/:resource/:id        one item, as form values
 *   POST   /cc/r/:resource            create
 *   PATCH  /cc/r/:resource/:id        update (only the fields sent)
 *   POST   /cc/r/:resource/:id/status publish, unpublish, archive, restore…
 *   POST   /cc/r/:resource/:id/duplicate
 *   DELETE /cc/r/:resource/:id?confirm=yes
 *
 * Each action checks its own permission on the server (`<module>.view`,
 * `.create`, `.edit`, `.publish`, `.delete`), every change is written to the
 * audit trail, and partner roles only ever see the listings assigned to them.
 */
export const resourcesRouter = Router();

function resolve(req: Request): ResourceDef {
  const resource = resourceByKey(String(req.params.resource));
  if (!resource) throw ApiError.notFound('No such section.');
  return resource;
}

function delegate(resource: ResourceDef): any {
  return (prisma as any)[resource.model];
}

type Right = 'ALL' | 'OWN';

/** The viewer's right to do this here, or the usual refusal. OWN reaches only rows they manage. */
function assertRight(req: Request, resource: ResourceDef, action: string): Right {
  const right = assertRightTo(req, `${resource.permission}.${action}`);
  if (right === 'OWN' && !resource.ownerField) throw ApiError.forbidden('Your role only covers the listings assigned to you.');
  return right;
}

/** Whether the viewer may do this to this very row: everywhere, or because they manage it. */
function mayOn(req: Request, resource: ResourceDef, action: string, row: Row | null): boolean {
  const right = rightTo(req.auth, `${resource.permission}.${action}`);
  return right === 'ALL' || (right === 'OWN' && !!resource.ownerField && (!row || row[resource.ownerField] === req.auth!.id));
}

/** Conditions every query carries: the resource's own, plus ownership when the right in use is limited. */
function scopeWhere(req: Request, resource: ResourceDef, right: Right): Row {
  const hooks = hooksFor(resource);
  return { ...(hooks.baseWhere ?? {}), ...(right === 'OWN' ? { [resource.ownerField!]: req.auth!.id } : {}) };
}

async function findScoped(req: Request, resource: ResourceDef, id: string, right: Right): Promise<Row> {
  const hooks = hooksFor(resource);
  const row = await delegate(resource).findFirst({
    where: { ...scopeWhere(req, resource, right), id },
    ...(hooks.include ? { include: hooks.include } : {}),
  });
  if (!row) throw ApiError.notFound('That item does not exist, or is not yours to manage.');
  return row;
}

async function adminRow(resource: ResourceDef, row: Row, ownerDeleted?: boolean): Promise<Row> {
  const shown = toPublic(resource, row, { includePrivate: true });
  // B11: the contact details of an organiser who deleted their account are not shown. Stored values stay.
  const hidden = ownerDeleted ?? (await listingsOfDeleted(resource.key, [row])).has(row.id);
  return hidden ? { ...listingWithoutContacts(resource.key, shown), contactsHidden: true } : shown;
}

/** Rows of a list as the team reads them (one look-up for the deleted organisers among them). */
async function adminRows(resource: ResourceDef, rows: Row[]): Promise<Row[]> {
  const deleted = await listingsOfDeleted(resource.key, rows);
  return Promise.all(rows.map((row) => adminRow(resource, row, deleted.has(row.id))));
}

/** A search must not find a listing by the name of an organiser who deleted their account. */
async function searchWhere(resource: ResourceDef, q: string, scope: Row): Promise<Row> {
  const hiddenFields = new Set(listingContactFields(resource.key));
  const byContact = resource.searchFields.filter((field) => hiddenFields.has(field));
  if (!byContact.length) return { OR: resource.searchFields.map((field) => ({ [field]: textContains(q) })) };
  const matched: Row[] = await delegate(resource).findMany({ where: { AND: [scope, { OR: byContact.map((field) => ({ [field]: textContains(q) })) }] } });
  const gone = [...(await listingsOfDeleted(resource.key, matched))];
  return {
    OR: [
      ...resource.searchFields.filter((field) => !hiddenFields.has(field)).map((field) => ({ [field]: textContains(q) })),
      { AND: [{ OR: byContact.map((field) => ({ [field]: textContains(q) })) }, ...(gone.length ? [{ id: { notIn: gone } }] : [])] },
    ],
  };
}

resourcesRouter.get(
  '/:resource',
  route(async (req, res) => {
    const resource = resolve(req);
    const right = assertRight(req, resource, 'view');
    const hooks = hooksFor(resource);
    const page = pageParams(req.query as Record<string, unknown>, 25, 100);
    const where: Row = scopeWhere(req, resource, right);

    const q = typeof req.query.q === 'string' ? req.query.q.trim() : '';
    if (q) Object.assign(where, { AND: [...((where.AND as Row[]) ?? []), await searchWhere(resource, q, scopeWhere(req, resource, right))] });

    const filterable = new Set([...resource.filters, ...(resource.statusField ? [resource.statusField] : [])]);
    for (const key of filterable) {
      const value = req.query[key];
      if (typeof value !== 'string' || value === '' || value === 'all') continue;
      const field = resource.fields.find((item) => item.name === key);
      where[key] = field?.type === 'boolean' ? value === 'true' : value;
    }

    const sortField = typeof req.query.sort === 'string' ? req.query.sort : resource.defaultSort.field;
    const sortable = new Set(['createdAt', 'updatedAt', ...resource.fields.map((field) => field.name)]);
    const orderBy = {
      [sortable.has(sortField) ? sortField : resource.defaultSort.field]:
        req.query.dir === 'asc' || req.query.dir === 'desc' ? req.query.dir : resource.defaultSort.dir,
    };

    const [rows, total, counts] = await Promise.all([
      delegate(resource).findMany({
        where,
        orderBy,
        skip: page.skip,
        take: page.take,
        ...(hooks.include ? { include: stripHeavyIncludes(hooks.include) } : {}),
      }),
      delegate(resource).count({ where }),
      resource.statusField
        ? delegate(resource).groupBy({ by: [resource.statusField], where: scopeWhere(req, resource, right), _count: { _all: true } })
        : Promise.resolve([]),
    ]);

    const statusCounts: Record<string, number> = {};
    for (const row of counts as Row[]) statusCounts[row[resource.statusField!]] = row._count._all;

    const items = await adminRows(resource, rows);
    if (resource.key === 'stories') await addStoryWordChecks(req, rows, items);
    res.json({
      ...paginated(items, total, page),
      statusCounts,
    });
  }),
);

/** Lists don't need every departure and ticket, only the names of related rows. */
function stripHeavyIncludes(include: Row): Row {
  const out: Row = {};
  for (const [key, value] of Object.entries(include)) {
    if (['country', 'city', 'category'].includes(key)) out[key] = value;
  }
  if ('departures' in include) out.departures = { orderBy: { startDate: 'asc' }, select: { startDate: true, endDate: true, seatsBooked: true, capacity: true } };
  return out;
}

resourcesRouter.get(
  '/:resource/:id',
  route(async (req, res) => {
    const resource = resolve(req);
    const hooks = hooksFor(resource);
    const row = await findScoped(req, resource, String(req.params.id), assertRight(req, resource, 'view'));
    const hidden = (await listingsOfDeleted(resource.key, [row])).has(row.id);
    const values = hidden ? listingWithoutContacts(resource.key, toForm(resource, row)) : toForm(resource, row);
    if (hooks.loadVirtual) Object.assign(values, await hooks.loadVirtual(row));
    const shown = await adminRow(resource, row, hidden);
    if (resource.key === 'stories') await addStoryWordChecks(req, [row], [shown]);
    res.json({ values, row: shown });
  }),
);

/**
 * Community stories already wait for a person to approve them. The word filter
 * only marks listed words for that person (read only); it never changes a
 * story's status. Stories the team writes are not checked.
 */
/** The admin row after a save, with the story word check kept (so highlights do not vanish on save). */
async function shownRow(req: Request, resource: ResourceDef, record: Row): Promise<Row> {
  const shown = await adminRow(resource, record);
  if (resource.key === 'stories') await addStoryWordChecks(req, [record], [shown]);
  return shown;
}

/**
 * Matched-word details are moderation information, not part of the story:
 * only staff who may decide on stories (stories.publish) and may see the word
 * library (reviews.view) get them. Everyone else who can open a story still
 * sees it exactly as before, just without the `wordCheck` field.
 */
function canSeeStoryWordCheck(req: Request): boolean {
  return can(req, 'stories.publish') && can(req, 'reviews.view');
}

async function addStoryWordChecks(req: Request, stored: Row[], shown: Row[]): Promise<void> {
  if (!canSeeStoryWordCheck(req)) return;
  const check = await wordChecker();
  stored.forEach((row, i) => {
    if (storyIsChecked(row) && shown[i]) shown[i].wordCheck = check(storyFields(row));
  });
}

const statusOnlyPermission = (resource: ResourceDef, req: Request, row: Row, from: string | null, to: string | null) => {
  if (!resource.statusField || from === to) return;
  if (to === resource.archiveStatus || from === resource.archiveStatus) {
    // Archiving is part of editing. A partner's own listing comes back from the archive as a draft
    // unless they may publish: otherwise the archive would be a way around the team's review.
    if (mayOn(req, resource, 'publish', row) || can(req, `${resource.permission}.edit`)) return;
    if (mayOn(req, resource, 'edit', row) && (to === resource.archiveStatus || to === resource.unpublishStatus)) return;
    throw ApiError.forbidden('You do not have permission to archive or restore this.');
  }
  if (!mayOn(req, resource, 'publish', row)) {
    assertPermission(req, `${resource.permission}.publish`);
    throw ApiError.forbidden('Your role only covers the listings assigned to you.');
  }
};

/** Partners cannot reassign a listing, sponsor it, vouch for its details, or change what TEAM_ONLY_FIELDS lists. */
function restrictForPartner(req: Request, resource: ResourceDef, data: Row, existing: Row | null): void {
  if (resource.ownerField) data[resource.ownerField] = req.auth!.id;
  for (const key of ['sponsored', 'featured', 'lastVerifiedAt', 'visitedAt', 'visitNotes']) delete data[key];
  if ('infoSource' in data) data.infoSource = 'BUSINESS_SUBMITTED';
  const locked = (TEAM_ONLY_FIELDS[resource.key] ?? []).filter((key) => key in data);
  if (existing) {
    const changed = locked.filter((key) => (data[key] || null) !== (existing[key] || null));
    if (changed.length) {
      const names = changed.map((key) => resource.fields.find((field) => field.name === key)?.label ?? key);
      throw new ApiError(403, `Only the Enhakkore team can change: ${names.join(', ')}. Nothing has been saved. Send the team your request.`, 'team_only_fields', Object.fromEntries(changed.map((key) => [key, 'Only the Enhakkore team can change this.'])));
    }
    for (const key of locked) delete data[key];
    return;
  }
  // A new listing (or a copy) starts without them: it never claims to be Enhakkore's own.
  for (const key of locked) data[key] = null;
  if (resource.key === 'events') data.host = 'THIRD_PARTY';
  if (resource.key === 'experiences') data.provider = req.auth!.name;
}

function requireConfirmation(req: Request, resource: ResourceDef): void {
  if (resource.sensitive && req.body?.confirm !== true) {
    throw new ApiError(428, 'This is a sensitive change. Confirm it to continue.', 'confirmation_required');
  }
}

/** Field types whose change on a live listing the team hears about when a partner makes it (B4): words and pictures. */
const WATCHED_TYPES = new Set(['text', 'textarea', 'list', 'repeater', 'json', 'image', 'gallery', 'video', 'tags']);

/**
 * B4: a partner changed what customers see on a live listing (or put one live). The team with full rights to the
 * section hears about it once per save, with a link, so payment details in pictures or wording the text check
 * missed are seen quickly. The partner themselves is not notified.
 */
async function tellTeamOfPartnerChange(req: Request, resource: ResourceDef, record: Row, changed: string[], how: 'changed' | 'published' | 'created'): Promise<void> {
  const labels = changed.map((key) => resource.fields.find((field) => field.name === key)?.label ?? key);
  const title = String(record[resource.titleField] ?? record.id);
  const kind = resource.label.toLowerCase();
  const body =
    how === 'changed'
      ? `${req.auth!.name} changed ${labels.join(', ')} on “${title}”. Check it for payment details, including in pictures.`
      : `${req.auth!.name} ${how === 'published' ? 'published' : 'created and published'} “${title}”. Check it for payment details, including in pictures.`;
  await notifyStaff(`${resource.permission}.edit`, { type: 'SYSTEM_ALERT', title: `A partner ${how === 'changed' ? 'changed' : 'published'} a live ${kind}`, body, link: `/admin/r/${resource.key}/${record.id}` }).catch(() => undefined);
}

async function save(req: Request, resource: ResourceDef, existing: Row | null, right: Right): Promise<Row> {
  const hooks = hooksFor(resource);
  const input: Row = (req.body?.values ?? req.body ?? {}) as Row;
  // B11: the form showed the hidden contact fields of a deleted organiser as hidden; what it sends back for them is
  // ignored, so a normal save neither overwrites nor reveals the stored values.
  if (existing && (await listingsOfDeleted(resource.key, [existing])).has(existing.id)) for (const field of listingContactFields(resource.key)) delete input[field];
  const data = await buildData(resource, input, existing, { partial: !!existing });
  if (right === 'OWN') {
    restrictForPartner(req, resource, data, existing);
    // B4: no payment instructions in a partner's public text. Checked before anything is written.
    // The team-only fields (payment instructions, organiser, ticket link) are the team's to write and are never
    // taken from a partner, so they are not checked here: a form sent whole still carries the team's own wording.
    const teamOnly = new Set(TEAM_ONLY_FIELDS[resource.key] ?? []);
    const found = paymentInstructionsIn(resource, Object.fromEntries(Object.entries(input).filter(([key]) => !teamOnly.has(key))));
    if (Object.keys(found).length) {
      throw new ApiError(422, 'Customers pay only with the payment details Enhakkore gives them, so payment numbers cannot go in a listing. Remove them from the highlighted fields. Nothing has been saved.', 'validation_error', found);
    }
  }

  // Status changes need the publish permission; without it a new item starts
  // as a draft (or pending review) and an edit leaves the status alone.
  if (resource.statusField) {
    const from = existing?.[resource.statusField] ?? null;
    const to = data[resource.statusField] ?? from;
    if (existing) {
      if (to !== from) {
        statusOnlyPermission(resource, req, existing, from, to);
        await hooks.beforeStatus?.(existing, to, data);
      }
    } else if (to && to !== resource.unpublishStatus && to !== 'DRAFT' && to !== 'PENDING_REVIEW') {
      if (!mayOn(req, resource, 'publish', right === 'OWN' ? null : data)) data[resource.statusField] = resource.unpublishStatus ?? 'DRAFT';
    }
    if (HAS_PUBLISHED_AT.has(resource.model) && data[resource.statusField] === resource.publishStatus && !existing?.publishedAt) {
      data.publishedAt = new Date();
    }
  }

  await ensureSlug(resource, data, existing, hooks);
  const ctx: SaveContext = { req, resource, input, existing, right };
  if (hooks.beforeSave) await hooks.beforeSave(ctx, data);

  const write = async (db: any): Promise<Row> => {
    const row = existing
      ? await db[resource.model].update({ where: { id: existing.id, ...hooks.unchangedSince?.(existing) }, data })
      : await db[resource.model].create({ data });
    if (hooks.afterSave) await hooks.afterSave(ctx, row);
    return row;
  };
  // B16: where related rows are part of the record (an event's tickets), the main row is written first, which
  // locks it against registrations, and a refusal while writing the rest keeps nothing, and logs nothing.
  const record = hooks.transactional
    ? await prisma.$transaction(async (tx) => {
        ctx.tx = tx;
        try {
          return await write(tx);
        } finally {
          ctx.tx = undefined;
        }
      }, { timeout: 20_000 })
    : await write(prisma);

  const diff = changedFields(existing, record);
  if (ctx.audit) {
    Object.assign(diff.before, ctx.audit.before);
    Object.assign(diff.after, ctx.audit.after);
  }
  await audit(req, {
    action: existing ? 'update' : 'create',
    entityType: resource.key,
    entityId: record.id,
    summary: `${existing ? 'Edited' : 'Created'} ${resource.label.toLowerCase()} “${record[resource.titleField] ?? record.id}”`,
    before: existing ? diff.before : undefined,
    after: diff.after,
    sensitive: !!resource.sensitive,
  });

  if (right === 'OWN' && resource.statusField && resource.publishStatus && record[resource.statusField] === resource.publishStatus) {
    const wasLive = existing?.[resource.statusField] === resource.publishStatus;
    const watched = resource.fields.filter((field) => WATCHED_TYPES.has(field.type)).map((field) => field.name);
    // Only what the partner sent and what really changed. Virtual fields such as ticket types are compared by their hook
    // (ctx.audit), because the generic comparison sees a field the record does not carry as changed.
    const virtualChanged = new Set(Object.keys(ctx.audit?.after ?? {}));
    const changed = watched.filter((key) => key in input && (key in record ? key in diff.after : virtualChanged.has(key)));
    if (!existing) await tellTeamOfPartnerChange(req, resource, record, [], 'created');
    else if (!wasLive) await tellTeamOfPartnerChange(req, resource, record, [], 'published');
    else if (changed.length) await tellTeamOfPartnerChange(req, resource, record, changed, 'changed');
  }
  return record;
}

/** Same business, same place: a listing with this exact name in this city (or country) already exists. */
async function duplicatePlace(input: Row): Promise<Row | null> {
  const name = typeof input.name === 'string' ? input.name.trim().toLowerCase().replace(/\s+/g, ' ') : '';
  if (!name) return null;
  // Within a city every name is compared (case and spacing ignored); for a whole
  // country, case variants narrow the search first.
  const raw = String(input.name).trim().replace(/\s+/g, ' ');
  const title = raw.toLowerCase().replace(/(^|\s)\S/g, (c) => c.toUpperCase());
  const where: Row = {};
  if (input.cityId) where.cityId = String(input.cityId);
  else {
    if (input.countryId) where.countryId = String(input.countryId);
    where.OR = [...new Set([raw, raw.toLowerCase(), raw.toUpperCase(), title])].map((v) => ({ name: textContains(v) }));
  }
  const candidates = await prisma.place.findMany({ where, select: { id: true, name: true, slug: true, status: true }, take: 5000 });
  return candidates.find((row) => row.name.trim().toLowerCase().replace(/\s+/g, ' ') === name) ?? null;
}

const PUBLISH_KEY = /^[A-Za-z0-9_-]{8,80}$/;

resourcesRouter.post(
  '/:resource',
  route(async (req, res) => {
    const resource = resolve(req);
    const right = assertRight(req, resource, 'create');
    requireConfirmation(req, resource);
    // Idempotent publishing: the composer sends one key per draft, so a double
    // tap or a retried request returns the record already made instead of a copy.
    const publishKey = typeof req.body?.publishKey === 'string' && PUBLISH_KEY.test(req.body.publishKey) ? `${resource.key}:${req.body.publishKey}` : null;
    if (publishKey) {
      const receipt = await prisma.publishReceipt.findUnique({ where: { key: publishKey } });
      if (receipt) {
        const existing = await delegate(resource).findUnique({ where: { id: receipt.recordId } });
        if (existing && (right === 'ALL' || existing[resource.ownerField!] === req.auth!.id)) return void res.status(200).json({ id: existing.id, row: await adminRow(resource, existing), replayed: true });
      }
    }
    if (resource.key === 'places' && req.body?.allowDuplicate !== true) {
      const clash = await duplicatePlace((req.body?.values ?? req.body ?? {}) as Row);
      if (clash) throw new ApiError(409, `“${clash.name}” is already listed here. Edit that listing instead of adding a copy.`, 'duplicate', { name: 'Already listed.', existingId: clash.id });
    }
    const record = await save(req, resource, null, right);
    if (publishKey) {
      await prisma.publishReceipt
        .create({ data: { key: publishKey, kind: resource.key, recordId: record.id, createdById: req.auth?.id ?? null, href: resource.publicPath ? resource.publicPath.replace('{slug}', record.slug ?? '').replace('{id}', record.id) : null } })
        .catch(() => undefined);
    }
    res.status(201).json({ id: record.id, row: await adminRow(resource, record) });
  }),
);

resourcesRouter.patch(
  '/:resource/:id',
  route(async (req, res) => {
    const resource = resolve(req);
    const right = assertRight(req, resource, 'edit');
    requireConfirmation(req, resource);
    const existing = await findScoped(req, resource, String(req.params.id), right);
    const record = await save(req, resource, existing, right);
    res.json({ id: record.id, row: await shownRow(req, resource, record) });
  }),
);

const statusSchema = z.object({ status: z.string().min(2).max(40), confirm: z.boolean().optional(), note: z.string().max(2000).optional() });

resourcesRouter.post(
  '/:resource/:id/status',
  route(async (req, res) => {
    const resource = resolve(req);
    if (!resource.statusField || !resource.statuses) throw ApiError.badRequest('This item has no status.');
    const { status, note } = statusSchema.parse(req.body);
    if (!resource.statuses.includes(status)) throw ApiError.badRequest('That is not a status this item can have.');
    requireConfirmation(req, resource);
    // Changing a status is publishing or editing; without either there is nothing to look for.
    const strongest = ['publish', 'edit'].find((action) => can(req, `${resource.permission}.${action}`)) ?? ['publish', 'edit'].find((action) => rightTo(req.auth, `${resource.permission}.${action}`)) ?? 'publish';
    const right = assertRight(req, resource, strongest);
    const existing = await findScoped(req, resource, String(req.params.id), right);
    const from = existing[resource.statusField];
    statusOnlyPermission(resource, req, existing, from, status);
    const hooks = hooksFor(resource);
    if (from !== status) await hooks.beforeStatus?.(existing, status);

    const data: Row = { [resource.statusField]: status };
    if (HAS_PUBLISHED_AT.has(resource.model) && status === resource.publishStatus && !existing.publishedAt) data.publishedAt = new Date();
    if (note && resource.fields.some((field) => field.name === 'reviewNotes')) data.reviewNotes = note;

    const record = await delegate(resource).update({ where: { id: existing.id, ...hooks.unchangedSince?.(existing) }, data });
    await audit(req, {
      action: 'status',
      entityType: resource.key,
      entityId: record.id,
      summary: `Changed ${resource.label.toLowerCase()} “${record[resource.titleField]}” from ${from} to ${status}`,
      before: { status: from },
      after: { status, ...(note ? { note } : {}) },
      sensitive: !!resource.sensitive,
    });
    if (right === 'OWN' && status === resource.publishStatus && from !== status) await tellTeamOfPartnerChange(req, resource, record, [], 'published');
    res.json({ id: record.id, row: await shownRow(req, resource, record) });
  }),
);

resourcesRouter.post(
  '/:resource/:id/duplicate',
  route(async (req, res) => {
    const resource = resolve(req);
    const right = assertRight(req, resource, 'create');
    requireConfirmation(req, resource);
    const hooks = hooksFor(resource);
    const existing = await findScoped(req, resource, String(req.params.id), right);
    // B11: a copy does not carry the contact details of an organiser who deleted their account.
    const values = (await listingsOfDeleted(resource.key, [existing])).has(existing.id) ? listingWithoutContacts(resource.key, toForm(resource, existing)) : toForm(resource, existing);
    if (hooks.loadVirtual) {
      const virtual = await hooks.loadVirtual(existing);
      // A copy starts without departures' bookings: same dates, fresh seats.
      if (Array.isArray(virtual.departures)) {
        virtual.departures = virtual.departures.map((row: Row) => ({ ...row, id: undefined, seatsBooked: 0 }));
      }
      if (Array.isArray(virtual.tickets)) virtual.tickets = virtual.tickets.map((row: Row) => ({ ...row, id: undefined }));
      Object.assign(values, virtual);
    }
    values[resource.titleField] = `${values[resource.titleField]} (copy)`;
    if (resource.slugField) values[resource.slugField] = '';
    if (resource.statusField) values[resource.statusField] = resource.unpublishStatus ?? 'DRAFT';
    if ('featured' in values) values.featured = false;
    delete values.id;
    if (resource.key === 'countries') throw ApiError.badRequest('Countries cannot be duplicated.');
    req.body = { values };
    const record = await save(req, resource, null, right);
    res.status(201).json({ id: record.id });
  }),
);

resourcesRouter.delete(
  '/:resource/:id',
  route(async (req, res) => {
    const resource = resolve(req);
    const right = assertRight(req, resource, 'delete');
    if (req.query.confirm !== 'yes') {
      throw new ApiError(428, 'Deleting cannot be undone. Confirm to continue.', 'confirmation_required');
    }
    if (resource.protectDelete) {
      throw ApiError.badRequest(`${resource.plural} cannot be deleted. Set the status to Draft or Archived to hide one.`);
    }
    const hooks = hooksFor(resource);
    const existing = await findScoped(req, resource, String(req.params.id), right);
    if (hooks.beforeDelete) await hooks.beforeDelete(existing);
    await delegate(resource).delete({ where: { id: existing.id } });
    await audit(req, {
      action: 'delete',
      entityType: resource.key,
      entityId: existing.id,
      summary: `Deleted ${resource.label.toLowerCase()} “${existing[resource.titleField] ?? existing.id}”`,
      before: toPublic(resource, existing, { includePrivate: true }),
      sensitive: true,
    });
    res.json({ ok: true });
  }),
);

const bulkSchema = z.object({
  action: z.enum(['publish', 'unpublish', 'archive', 'delete']),
  ids: z.array(z.string().min(5)).max(500).optional(),
  /** Apply to every record marked DEMO (instead of `ids`). */
  allDemo: z.boolean().optional(),
});

/**
 * Bulk publish, unpublish, archive or delete — either the selected rows or
 * every DEMO record of this kind. Each row is checked and logged as if it had
 * been changed on its own; rows that cannot be deleted are skipped and listed.
 */
resourcesRouter.post(
  '/:resource/bulk',
  route(async (req, res) => {
    const resource = resolve(req);
    const input = bulkSchema.parse(req.body);
    const needed = input.action === 'delete' ? 'delete' : input.action === 'archive' ? 'edit' : 'publish';
    const right = assertRight(req, resource, needed);
    if (input.action === 'delete' && req.query.confirm !== 'yes') {
      throw new ApiError(428, 'Deleting cannot be undone. Confirm to continue.', 'confirmation_required');
    }
    const hasDemo = resource.fields.some((field) => field.name === 'isDemo');
    if (input.allDemo && !hasDemo) throw ApiError.badRequest('These records have no DEMO marker.');
    if (!input.allDemo && !input.ids?.length) throw ApiError.badRequest('Select at least one row.');
    const where: Row = { ...scopeWhere(req, resource, right), ...(input.allDemo ? { isDemo: true } : { id: { in: input.ids } }) };
    const rows: Row[] = await delegate(resource).findMany({ where });
    const status = input.action === 'publish' ? resource.publishStatus : input.action === 'unpublish' ? resource.unpublishStatus : resource.archiveStatus;
    if (input.action !== 'delete' && (!resource.statusField || !status)) throw ApiError.badRequest('This kind of record has no such status.');
    const hooks = hooksFor(resource);
    const done: string[] = [];
    const skipped: { id: string; title: string; reason: string }[] = [];
    for (const row of rows) {
      try {
        if (input.action === 'delete') {
          if (resource.protectDelete) throw ApiError.badRequest('Cannot be deleted.');
          if (hooks.beforeDelete) await hooks.beforeDelete(row);
          await delegate(resource).delete({ where: { id: row.id } });
        } else {
          const data: Row = { [resource.statusField!]: status };
          if (HAS_PUBLISHED_AT.has(resource.model) && status === resource.publishStatus && !row.publishedAt) data.publishedAt = new Date();
          if (row[resource.statusField!] !== status) await hooks.beforeStatus?.(row, status!);
          await delegate(resource).update({ where: { id: row.id, ...hooks.unchangedSince?.(row) }, data });
        }
        done.push(row.id);
      } catch (error) {
        skipped.push({ id: row.id, title: String(row[resource.titleField] ?? row.id), reason: error instanceof Error ? error.message : 'Could not change it.' });
      }
    }
    await audit(req, {
      action: input.action === 'delete' ? 'delete' : 'status',
      entityType: resource.key,
      summary: `Bulk ${input.action}: ${done.length} ${resource.plural.toLowerCase()}${input.allDemo ? ' (all DEMO records)' : ''}`,
      after: { ids: done, skipped: skipped.length },
      sensitive: input.action === 'delete',
    });
    res.json({ done: done.length, skipped });
  }),
);
