import { departureStatus, slugify, type ResourceDef } from '@enhakkore/shared';
import { ApiError } from '../../lib/http';
import { prisma } from '../../lib/prisma';
import { refuseEventStatus } from '../eventGuard';
import type { ResourceHooks, Row, SaveContext } from './engine';
import { virtualToForm, virtualValues } from './engine';

/* eslint-disable @typescript-eslint/no-explicit-any */

/** The organizer record Enhakkore's own trips belong to. Created by the bootstrap. */
export const ENHAKKORE_ORGANIZER_SLUG = 'enhakkore';

export async function enhakkoreOrganizerId(): Promise<string> {
  const organizer = await prisma.organizer.findUnique({ where: { slug: ENHAKKORE_ORGANIZER_SLUG }, select: { id: true } });
  if (!organizer) throw new ApiError(500, 'The Enhakkore operator record is missing. Run the bootstrap.', 'not_bootstrapped');
  return organizer.id;
}

/** Finds or makes the legacy Destination row a trip needs, from its city or country. */
async function destinationFor(countryId: string | null, cityId: string | null, label: string | null): Promise<string> {
  const city = cityId ? await prisma.city.findUnique({ where: { id: cityId }, include: { country: true } }) : null;
  const country = city?.country ?? (countryId ? await prisma.country.findUnique({ where: { id: countryId } }) : null);
  const name = city?.name ?? label ?? country?.name ?? 'Worldwide';
  const slug = slugify(city ? `${city.name}-${city.country.code}` : country ? `country-${country.code}` : `place-${name}`);
  const existing = await prisma.destination.findUnique({ where: { slug } });
  if (existing) return existing.id;
  const created = await prisma.destination.create({
    data: {
      name,
      slug,
      country: country?.name ?? 'International',
      continent: country?.region ?? 'International',
      latitude: city?.latitude ?? country?.latitude ?? null,
      longitude: city?.longitude ?? country?.longitude ?? null,
    },
  });
  return created.id;
}

const tripHooks = (resource: ResourceDef): ResourceHooks => ({
  include: {
    country: true,
    city: true,
    departures: { orderBy: { startDate: 'asc' } },
    itinerary: { orderBy: { dayNumber: 'asc' } },
  },
  baseWhere: { organizer: { slug: ENHAKKORE_ORGANIZER_SLUG } },
  async beforeSave(ctx, data) {
    if (!ctx.existing) data.organizerId = await enhakkoreOrganizerId();
    const countryId = data.countryId ?? ctx.existing?.countryId ?? null;
    const cityId = data.cityId ?? ctx.existing?.cityId ?? null;
    if ('countryId' in data || 'cityId' in data || !ctx.existing) {
      data.destinationId = await destinationFor(countryId, cityId, data.destinationLabel ?? ctx.existing?.destinationLabel ?? null);
    }
    // The older gallery column, kept in step for pages that still read it.
    if (typeof data.galleryItems === 'string') {
      const items = JSON.parse(data.galleryItems) as { src?: string }[];
      data.gallery = JSON.stringify(items.map((item) => item.src).filter(Boolean));
    }
    // Validate departures and itinerary before anything is written.
    (ctx as any).virtual = await virtualValues(resource, ctx.input, ctx.existing);
    const departures = (ctx as any).virtual.departures as Row[] | undefined;
    for (const [index, departure] of (departures ?? []).entries()) {
      if (new Date(departure.endDate) < new Date(departure.startDate)) {
        throw new ApiError(422, 'Please check the highlighted fields.', 'validation_error', {
          [`departures.${index}.endDate`]: 'Ends before it starts.',
        });
      }
    }
    // Refuse impossible changes before the trip itself is written, so a save
    // either goes through whole or not at all.
    if (departures && ctx.existing) {
      const current = await prisma.tripDate.findMany({
        where: { tripId: ctx.existing.id },
        include: { _count: { select: { bookings: true } } },
      });
      for (const [index, row] of departures.entries()) {
        const match = current.find((departure) => departure.id === row.id);
        if (!match) continue;
        const taken = seatsAfterEdit(row, match.seatsBooked);
        if (Number(row.capacity) < taken) {
          throw new ApiError(422, 'Please check the highlighted fields.', 'validation_error', {
            [`departures.${index}.capacity`]: `${taken} seats are already taken.`,
          });
        }
        // Seats held by live applications on the site can only be released by
        // deciding those applications, never by editing the number.
        const held = await prisma.booking.aggregate({
          where: { tripDateId: match.id, status: { in: ['APPLIED', 'PENDING_PAYMENT', 'CONFIRMED', 'COMPLETED'] } },
          _sum: { travellers: true },
        });
        if (taken < (held._sum.travellers ?? 0)) {
          throw new ApiError(422, 'Please check the highlighted fields.', 'validation_error', {
            [`departures.${index}.seatsBooked`]: `${held._sum.travellers} places are held by applications on the site.`,
          });
        }
      }
      for (const [index, row] of departures.entries()) {
        if (!row.id && typeof row.seatsBooked === 'number' && row.seatsBooked > Number(row.capacity)) {
          throw new ApiError(422, 'Please check the highlighted fields.', 'validation_error', {
            [`departures.${index}.seatsBooked`]: 'More than the seats available.',
          });
        }
      }
      const kept = new Set(departures.map((row) => row.id).filter(Boolean));
      if (current.some((departure) => !kept.has(departure.id) && departure._count.bookings > 0)) {
        throw new ApiError(
          409,
          'A departure you removed already has applications or bookings. Close it to new bookings instead of removing it.',
          'departure_in_use',
        );
      }
    }
  },
  async afterSave(ctx, record) {
    const virtual = ((ctx as any).virtual ?? {}) as Row;

    if (Array.isArray(virtual.departures)) {
      const current = await prisma.tripDate.findMany({
        where: { tripId: record.id },
        include: { _count: { select: { bookings: true } } },
      });
      const keep = new Set<string>();
      for (const row of virtual.departures as Row[]) {
        const match = row.id ? current.find((departure) => departure.id === row.id) : undefined;
        const capacity = Number(row.capacity);
        const data = {
          startDate: new Date(row.startDate),
          endDate: new Date(row.endDate),
          capacity,
          price: row.price ?? null,
          bookingDeadline: row.bookingDeadline ? new Date(row.bookingDeadline) : null,
          expectedParticipants: row.expectedParticipants ?? null,
        };
        if (match) {
          keep.add(match.id);
          await prisma.$transaction(async (tx) => {
            // Seats: when the form says what it loaded, only the editor's own change is applied, as
            // an increment, so places taken on the site while the form was open are kept.
            const loaded = typeof row.seatsBookedLoaded === 'number' && typeof row.seatsBooked === 'number';
            await tx.tripDate.update({
              where: { id: match.id },
              data: { ...data, seatsBooked: loaded ? { increment: row.seatsBooked - row.seatsBookedLoaded } : typeof row.seatsBooked === 'number' ? row.seatsBooked : undefined },
            });
            const fresh = await tx.tripDate.findUniqueOrThrow({ where: { id: match.id } });
            const taken = Math.max(0, fresh.seatsBooked);
            await tx.tripDate.update({ where: { id: match.id }, data: { seatsBooked: taken, status: statusAfterEdit(row, fresh.status, taken, capacity) } });
          });
        } else {
          const taken = typeof row.seatsBooked === 'number' ? row.seatsBooked : 0;
          const created = await prisma.tripDate.create({
            data: { ...data, seatsBooked: taken, tripId: record.id, status: row.status === 'CLOSED' ? 'CLOSED' : departureStatus(taken, capacity) },
          });
          keep.add(created.id);
        }
      }
      for (const departure of current) {
        if (keep.has(departure.id)) continue;
        if (departure._count.bookings > 0) {
          throw new ApiError(
            409,
            'A departure you removed already has applications or bookings. Close it to new bookings instead of removing it.',
            'departure_in_use',
          );
        }
        await prisma.tripDate.delete({ where: { id: departure.id } });
      }
    }

    if (Array.isArray(virtual.itinerary)) {
      await prisma.itineraryDay.deleteMany({ where: { tripId: record.id } });
      for (const [index, day] of (virtual.itinerary as Row[]).entries()) {
        await prisma.itineraryDay.create({
          data: {
            tripId: record.id,
            dayNumber: index + 1,
            title: String(day.title ?? `Day ${index + 1}`),
            label: day.label || null,
            summary: day.summary || null,
            accommodation: day.accommodation || null,
            stops: JSON.stringify(day.stops ?? []),
            activities: JSON.stringify(((day.stops ?? []) as Row[]).map((stop) => stop.name).filter(Boolean)),
          },
        });
      }
    }
  },
  async loadVirtual(record) {
    const departuresField = resource.fields.find((field) => field.name === 'departures')!;
    const itineraryField = resource.fields.find((field) => field.name === 'itinerary')!;
    const departures = (record.departures ?? []).map((departure: Row) => ({
      id: departure.id,
      startDate: departure.startDate,
      endDate: departure.endDate,
      capacity: departure.capacity,
      seatsBooked: departure.seatsBooked,
      price: departure.price,
      bookingDeadline: departure.bookingDeadline,
      expectedParticipants: departure.expectedParticipants,
      status: departure.status === 'CLOSED' ? 'CLOSED' : 'OPEN',
      seatsBookedLoaded: departure.seatsBooked,
      statusLoaded: departure.status,
    }));
    const itinerary = (record.itinerary ?? []).map((day: Row) => ({
      title: day.title,
      label: day.label,
      summary: day.summary,
      accommodation: day.accommodation,
      stops: JSON.stringify(safeArray(day.stops)),
    }));
    return {
      departures: virtualToForm(departuresField, departures, record),
      itinerary: virtualToForm(itineraryField, itinerary, record),
    };
  },
  async beforeDelete(record) {
    const bookings = await prisma.booking.count({ where: { tripId: record.id } });
    if (bookings > 0) {
      throw new ApiError(409, 'This trip has applications or bookings, so it is kept for the records. Archive it instead.', 'in_use');
    }
  },
});

function safeArray(value: unknown): unknown[] {
  if (Array.isArray(value)) return value;
  if (typeof value !== 'string') return [];
  try {
    const parsed = JSON.parse(value);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

/**
 * One main category, an optional subcategory that belongs to it, and tags
 * from the managed list. A switched-off category cannot be chosen, but an
 * event that already has it keeps it.
 */
async function checkEventCategories(ctx: SaveContext, data: Row) {
  const errors: Record<string, string> = {};
  const categoryId: string | null = data.categoryId !== undefined ? data.categoryId : ctx.existing?.categoryId ?? null;
  const categoryChanged = !ctx.existing || (data.categoryId !== undefined && data.categoryId !== ctx.existing.categoryId);
  if (categoryId && categoryChanged) {
    const main = await prisma.category.findUnique({ where: { id: categoryId }, select: { kind: true, parentId: true, status: true } });
    if (!main || main.kind !== 'EVENT') errors.categoryId = 'Choose a category from the list.';
    else if (main.parentId) errors.categoryId = 'Choose a main category; subcategories go in the next field.';
    else if (main.status !== 'PUBLISHED') errors.categoryId = 'This category is switched off for new events.';
  }
  let subId: string | null = data.subcategoryId !== undefined ? data.subcategoryId : ctx.existing?.subcategoryId ?? null;
  if (subId) {
    const sub = await prisma.category.findUnique({ where: { id: subId }, select: { kind: true, parentId: true, status: true } });
    const subChanged = !ctx.existing || subId !== ctx.existing.subcategoryId;
    if (!sub || sub.kind !== 'EVENT' || !sub.parentId) errors.subcategoryId = 'Choose a subcategory from the list.';
    else if (sub.parentId !== categoryId) {
      // Moving an event to another main category drops a subcategory that no longer fits.
      if (categoryChanged && (data.subcategoryId === undefined || data.subcategoryId === ctx.existing?.subcategoryId)) { data.subcategoryId = null; subId = null; }
      else errors.subcategoryId = 'That subcategory belongs to a different category.';
    } else if (subChanged && sub.status !== 'PUBLISHED') errors.subcategoryId = 'This subcategory is switched off for new events.';
  }
  if (data.tags !== undefined) {
    const tags: string[] = (() => { try { return JSON.parse(data.tags ?? '[]'); } catch { return []; } })();
    const before: string[] = (() => { try { return JSON.parse(ctx.existing?.tags ?? '[]'); } catch { return []; } })();
    if (tags.length > 15) errors.tags = 'Up to 15 tags.';
    const rows = await prisma.category.findMany({ where: { kind: 'EVENT_TAG' }, select: { name: true, status: true } });
    const active = new Map(rows.filter((r) => r.status === 'PUBLISHED').map((r) => [r.name.toLowerCase(), r.name]));
    const normalised: string[] = [];
    for (const tag of tags) {
      const known = active.get(tag.toLowerCase()) ?? (before.includes(tag) ? tag : null);
      if (!known) { errors.tags = `“${tag}” is not one of the event tags.`; break; }
      if (!normalised.includes(known)) normalised.push(known);
    }
    data.tags = JSON.stringify(normalised);
  }
  if (Object.keys(errors).length) throw new ApiError(422, 'Please check the highlighted fields.', 'validation_error', errors);
}

type EventRow = { id: string; status: string; startsAt: Date; endsAt: Date | null; cancelledAt: Date | null };

const eventHooks = (resource: ResourceDef): ResourceHooks => ({
  include: { country: true, city: true, category: true, subcategory: true, tickets: { orderBy: { sortOrder: 'asc' } } },
  async beforeSave(ctx, data) {
    (ctx as any).virtual = await virtualValues(resource, ctx.input, ctx.existing);
    await checkEventCategories(ctx, data);
    const start = data.startsAt ?? ctx.existing?.startsAt;
    const end = data.endsAt ?? ctx.existing?.endsAt;
    if (start && end && new Date(end) < new Date(start)) {
      throw new ApiError(422, 'Please check the highlighted fields.', 'validation_error', { endsAt: 'Ends before it starts.' });
    }
  },
  beforeStatus: (record, to) => refuseEventStatus(record as EventRow, to),
  unchangedSince: (record) => ({ cancelledAt: record.cancelledAt ?? null }),
  // B16: the event and its tickets are saved together or not at all (resources.ts runs this inside the transaction).
  transactional: true,
  async afterSave(ctx, record) {
    const rows = ((ctx as any).virtual ?? {}).tickets as Row[] | undefined;
    if (!Array.isArray(rows)) return;
    const db = ctx.tx ?? prisma;
    const partner = ctx.right === 'OWN';
    // Read under the event row's lock (the save wrote it first): a registration made a moment ago is counted.
    const current = await db.eventTicket.findMany({
      where: { eventId: record.id },
      include: { _count: { select: { registrations: true } } },
    });
    const plan = rows.map((row, index) => ({
      index,
      match: row.id ? current.find((ticket) => ticket.id === row.id) : undefined,
      data: {
        name: String(row.name ?? 'Ticket'),
        description: row.description || null,
        price: Number(row.price ?? 0),
        currency: String(row.currency ?? 'TZS'),
        capacity: row.capacity ?? null,
        active: row.active !== false,
        sortOrder: index,
      },
    }));

    // Every check first, so a refusal writes nothing.
    const errors: Record<string, string> = {};
    // B5: once a ticket type has sold, a partner keeps its price and currency; once the event has paid sales,
    // a partner cannot make any ticket free. The team can (events edit), and the change is logged below.
    const paidSales = partner && (await db.eventRegistration.count({ where: { eventId: record.id, amountDue: { gt: 0 } } })) > 0;
    for (const { index, match, data } of plan) {
      if (match && data.capacity !== null && data.capacity < match.sold) errors[`tickets.${index}.capacity`] = `${match.sold} already sold.`;
      if (partner && match && match._count.registrations > 0 && (data.price !== match.price || data.currency !== match.currency)) {
        errors[`tickets.${index}.price`] = 'Tickets of this type have been sold, so only the Enhakkore team can change its price or currency. Add a new ticket type instead.';
      } else if (partner && paidSales && data.price === 0 && (!match || match.price !== 0)) {
        errors[`tickets.${index}.price`] = 'This event has sold paid tickets, so only the Enhakkore team can add or make a free ticket.';
      }
    }
    if (Object.keys(errors).length) throw new ApiError(422, 'Please check the highlighted fields. Nothing has been saved.', 'validation_error', errors);

    // What changed, ticket by ticket, for the audit entry (B5): name, price, currency, limit and on/off.
    const shape = (ticket: Row) => ({ id: ticket.id, name: ticket.name, price: ticket.price, currency: ticket.currency, capacity: ticket.capacity ?? null, active: ticket.active });
    const before: Row[] = [];
    const after: Row[] = [];
    const keep = new Set<string>();
    for (const { match, data } of plan) {
      if (match) {
        keep.add(match.id);
        const saved = await db.eventTicket.update({ where: { id: match.id }, data });
        if (JSON.stringify(shape(match)) !== JSON.stringify(shape(saved))) { before.push(shape(match)); after.push(shape(saved)); }
      } else {
        const created = await db.eventTicket.create({ data: { ...data, eventId: record.id } });
        keep.add(created.id);
        after.push(shape(created));
      }
    }
    for (const ticket of current) {
      if (keep.has(ticket.id)) continue;
      before.push(shape(ticket));
      if (ticket._count.registrations > 0) {
        const saved = await db.eventTicket.update({ where: { id: ticket.id }, data: { active: false } });
        after.push({ ...shape(saved), removed: 'kept for its registrations, no longer sold' });
      } else {
        await db.eventTicket.delete({ where: { id: ticket.id } });
        after.push({ id: ticket.id, removed: 'deleted' });
      }
    }
    if (before.length || after.length) ctx.audit = { before: { tickets: before }, after: { tickets: after } };
  },
  async loadVirtual(record) {
    const field = resource.fields.find((item) => item.name === 'tickets')!;
    return { tickets: virtualToForm(field, record.tickets ?? [], record) };
  },
  async beforeDelete(record) {
    const registrations = await prisma.eventRegistration.count({ where: { eventId: record.id } });
    if (registrations > 0) {
      throw new ApiError(409, 'This event has registrations, so it is kept for the records. Archive it instead.', 'in_use');
    }
  },
});

const GEO_INCLUDE = { country: true, city: true, category: true };

const UNVERIFIED_IMPORT = 'This place was imported from the map. Confirm its details (and any photo) with the business and choose “Verified by Enhakkore” before publishing.';

export function hooksFor(resource: ResourceDef): ResourceHooks {
  switch (resource.key) {
    case 'trips':
      return tripHooks(resource);
    case 'events':
      return eventHooks(resource);
    case 'activities':
      return {
        include: GEO_INCLUDE,
        async beforeSave(ctx, data) {
          if (!ctx.existing) data.createdById = ctx.req.auth?.id ?? null;
          const capacity = data.capacity ?? ctx.existing?.capacity;
          const taken = data.spotsTaken ?? ctx.existing?.spotsTaken ?? 0;
          if (capacity && taken > capacity) {
            throw new ApiError(422, 'Please check the highlighted fields.', 'validation_error', { spotsTaken: 'More than the spaces available.' });
          }
        },
      };
    case 'places':
    case 'experiences':
      return {
        include: GEO_INCLUDE,
        async beforeSave(ctx, data) {
          if (resource.key !== 'places') return;
          // A place imported from outside sources goes live only after the team has checked it with the business.
          const imported = !!(ctx.existing?.osmRef ?? data.osmRef);
          const status = data.status ?? ctx.existing?.status;
          const source = data.infoSource ?? ctx.existing?.infoSource;
          if (imported && status === 'PUBLISHED' && source !== 'VERIFIED') {
            throw new ApiError(422, 'Please check the highlighted fields.', 'validation_error', { infoSource: UNVERIFIED_IMPORT });
          }
        },
        // The same rule for the status button and bulk publish (Repair 4 Part C, A-15): neither may skip it.
        async beforeStatus(record, to, incoming) {
          if (resource.key !== 'places') return;
          const source = incoming?.infoSource ?? record.infoSource;
          if ((incoming?.osmRef ?? record.osmRef) && to === 'PUBLISHED' && source !== 'VERIFIED') {
            // From the edit form the answer is exactly the form's own; from the button or bulk it names the reason.
            throw new ApiError(422, incoming ? 'Please check the highlighted fields.' : UNVERIFIED_IMPORT, 'validation_error', { infoSource: UNVERIFIED_IMPORT });
          }
        },
        async beforeDelete(record) {
          if (resource.key === 'places') {
            const deals = await prisma.deal.count({ where: { placeId: record.id } });
            if (deals > 0) throw new ApiError(409, 'Deals are linked to this place. Remove them first, or archive the place.', 'in_use');
          }
        },
      };
    case 'stories':
    case 'deals':
    case 'challenges':
    case 'polls':
      return {
        include: { country: true, city: true },
        async beforeSave(_ctx, data) {
          if (resource.key === 'polls' && typeof data.options === 'string' && JSON.parse(data.options).length < 2) {
            throw new ApiError(422, 'Please check the highlighted fields.', 'validation_error', { options: 'Give at least two choices.' });
          }
        },
      };
    case 'impact':
      return {
        async beforeSave(ctx, data) {
          if ('goal' in data && (data.goal === null || data.goal === undefined)) data.goal = 0;
          if (!ctx.existing && data.goal === undefined) data.goal = 0;
          if ('country' in data && !data.country) data.country = 'Tanzania';
        },
        async beforeDelete(record) {
          const donations = await prisma.donation.count({ where: { projectId: record.id } });
          if (donations > 0) throw new ApiError(409, 'This project has donation records, so it is kept. Archive it instead.', 'in_use');
        },
      };
    case 'categories':
      return { slugScope: ['kind'] };
    case 'cities':
      return {
        include: { country: true },
        slugScope: ['countryId'],
        async beforeDelete(record) {
          const used = await Promise.all([
            prisma.activity.count({ where: { cityId: record.id } }),
            prisma.place.count({ where: { cityId: record.id } }),
            prisma.event.count({ where: { cityId: record.id } }),
            prisma.trip.count({ where: { cityId: record.id } }),
          ]);
          if (used.some((count) => count > 0)) throw new ApiError(409, 'Listings use this city. Archive it instead.', 'in_use');
        },
      };
    case 'countries':
      return {
        async beforeSave(ctx, data) {
          if (!ctx.existing) {
            const code = String(data.code ?? '').toUpperCase();
            if (!/^[A-Z]{2}$/.test(code)) {
              throw new ApiError(422, 'Please check the highlighted fields.', 'validation_error', { code: 'Two letters, e.g. NG.' });
            }
            data.code = code;
          }
        },
      };
    default:
      return {};
  }
}

/** Models with a `publishedAt` column, stamped the first time they go live. */
export const HAS_PUBLISHED_AT = new Set(['activity', 'place', 'experience', 'event', 'cateringPackage', 'story', 'deal', 'challenge', 'trip']);

/**
 * Seats on a departure after a save of the trip form. When the form says what it loaded,
 * only the editor's change is applied to the number as it is now (places taken on the site
 * meanwhile stay counted); an older form without it sets the number it sends.
 */
function seatsAfterEdit(row: Row, current: number): number {
  if (typeof row.seatsBooked !== 'number') return current;
  if (typeof row.seatsBookedLoaded !== 'number') return row.seatsBooked;
  return Math.max(0, current + row.seatsBooked - row.seatsBookedLoaded);
}

/**
 * Open or closed after a save. A departure that has left stays so. When the form says what
 * it loaded and the editor did not change Open/Closed, the date keeps what it is now, so a
 * cancellation made while the form was open is never undone by saving it.
 */
function statusAfterEdit(row: Row, current: string, taken: number, capacity: number): string {
  if (current === 'DEPARTED') return 'DEPARTED';
  const wantClosed = row.status === 'CLOSED';
  const loaded = typeof row.statusLoaded === 'string' && row.statusLoaded ? row.statusLoaded : null;
  const closed = loaded !== null && wantClosed === (loaded === 'CLOSED') ? current === 'CLOSED' : wantClosed;
  return closed ? 'CLOSED' : departureStatus(taken, capacity);
}
