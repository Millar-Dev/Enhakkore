import type { Router } from 'express';
import { DEFAULT_ROLES, RESOURCES } from '@enhakkore/shared';
import { prisma } from './helpers';
import { openTicketDesk, uniq, type Staff } from './ticketDesk';
import { controlCentreRouter } from '../src/routes/cc';
import { financeRouter } from '../src/routes/cc/finance';
import { peopleRouter } from '../src/routes/cc/people';
import { resourcesRouter } from '../src/routes/cc/resources';
import { tripPaymentsAdmin } from '../src/routes/tripPayments';
import { hostingAdmin } from '../src/routes/hosting';

/** Shared set-up for the access-control tests (repair 4, part A): two partner businesses, a member and what each of them holds. */
export type Desk = Awaited<ReturnType<typeof openAccessDesk>>;
export { uniq, type Staff } from './ticketDesk';

export const roleNamed = (name: string) => DEFAULT_ROLES.find((role) => role.name === name)!;
/** Every section of the control centre, as someone ticking every box would save it. */
export const EVERY_SECTION = ['places', 'experiences', 'events', 'communities', 'activities', 'gaming', 'predictions', 'voting', 'trips', 'impact', 'bookings', 'enquiries', 'partnerships', 'members', 'ages', 'messages', 'reviews', 'stories', 'media', 'homepage', 'catalogue', 'finance', 'donations', 'analytics', 'settings', 'security', 'staff', 'nia'].map((module) => `${module}.*`);

type Layer = { route?: { path: string | string[]; methods: Record<string, boolean> }; handle: { stack?: Layer[] } };
export interface Address { method: string; path: string }
function addressesOf(router: Router, prefix: string): Address[] {
  return (router.stack as unknown as Layer[]).flatMap((layer) => (layer.route ? [layer.route.path].flat().flatMap((path) => Object.keys(layer.route!.methods).map((method) => ({ method: method.toUpperCase(), path: prefix + path }))) : []));
}
/** Every address of the control centre, read from the running routers: a new one is covered without touching the tests. */
export function everyAddress(): Address[] {
  const own = (controlCentreRouter.stack as unknown as Layer[]).filter((layer) => layer.handle.stack).map((layer) => layer.handle as unknown as Router);
  const rows = [
    ...own.filter((router) => ![financeRouter, peopleRouter, resourcesRouter].includes(router)).flatMap((router) => addressesOf(router, '/cc')),
    ...addressesOf(financeRouter, '/cc/finance'),
    ...addressesOf(peopleRouter, '/cc/people'),
    ...addressesOf(tripPaymentsAdmin, '/cc'),
    ...addressesOf(hostingAdmin, '/cc'),
    ...addressesOf(resourcesRouter, '/cc/r').flatMap((row) => RESOURCES.map((resource) => ({ ...row, path: row.path.replace(':resource', resource.key).replace(':key', resource.key) }))),
  ];
  return [...new Map(rows.map((row) => [`${row.method} ${row.path}`, row])).values()];
}

export async function openAccessDesk() {
  const desk = await openTicketDesk();
  const { api } = desk;
  const t = uniq();

  async function withRole(name: string, permissions: string[], scope: 'ALL' | 'OWN' = 'ALL'): Promise<Staff & { roleId: string }> {
    const staff = await desk.staffWith(`ac-${name}`, permissions);
    const user = await prisma.user.findUniqueOrThrow({ where: { id: staff.id } });
    await prisma.adminRole.update({ where: { id: user.adminRoleId! }, data: { scope } });
    return { ...staff, roleId: user.adminRoleId! };
  }
  async function addRole(userId: string, permissions: string[], scope: 'ALL' | 'OWN' = 'ALL') {
    const role = await prisma.adminRole.create({ data: { name: `ac-extra-${uniq()}`, permissions: JSON.stringify(permissions), scope } });
    await prisma.userAdminRole.create({ data: { userId, roleId: role.id } });
    return role;
  }
  const call = (method: string, path: string, who: { token: string }, body?: unknown) => api.request(method, path, { token: who.token, body });

  /** A business with a hotel and an event of its own, and what customers sent it. Every text is findable by its mark. */
  async function business(owner: { id: string }, mark: string) {
    const place = await prisma.place.create({ data: { slug: `ac-${mark}-${t}`.toLowerCase(), name: `Hotel ${mark}${t}`, managerId: owner.id, status: 'PUBLISHED', latitude: -3.3, longitude: 36.6 } });
    const draft = await prisma.place.create({ data: { slug: `ac-${mark}-draft-${t}`.toLowerCase(), name: `Draft ${mark}${t}`, managerId: owner.id, status: 'DRAFT' } });
    const made = await desk.event({ managerId: owner.id });
    const event = await prisma.event.update({ where: { id: made.id }, data: { title: `Event ${mark}${t}`, privateLocation: `Private address ${mark}${t}`, paymentInstructions: 'Pay the Enhakkore number (sample)', host: 'THIRD_PARTY', hostName: 'Sample host', externalUrl: null }, include: { tickets: true } });
    const enquiry = await prisma.enquiry.create({ data: { reference: `ENQ-${mark}${t}`.toUpperCase(), type: 'ROOM', subjectType: 'PLACE', subjectId: place.id, subjectTitle: place.name, name: `Guest ${mark}${t}`, phone: '+255700555111', email: `guest-${mark}${t}@sample.test`.toLowerCase(), message: 'Two nights please', internalNotes: `Team note ${mark}${t}` } });
    const media = await prisma.mediaAsset.create({ data: { url: `/x/${mark}${t}.webp`, title: `Photo ${mark}${t}`, folder: `Folder ${mark}${t}`, createdById: owner.id } });
    const member = await api.register('ac-buyer');
    await prisma.user.update({ where: { id: member.id }, data: { name: `Buyer ${mark}${t}` } });
    const ticket = await desk.buy(event, 1, { member });
    await prisma.eventRegistration.update({ where: { id: ticket.id }, data: { name: `Buyer ${mark}${t}` } });
    return { place, draft, event, enquiry, media, member, ticket, mark: `${mark}${t}` };
  }

  return { ...desk, t, withRole, addRole, call, business };
}
export const codeOf = (answer: { status: number; body: any }) => `${answer.status}${answer.body?.error?.code ? `/${answer.body.error.code}` : ''}`;
