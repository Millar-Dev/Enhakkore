import crypto from 'node:crypto';
import { hashPassword } from '../../lib/passwords';
import { Router } from 'express';
import { z } from 'zod';
import { PERMISSION_ACTIONS, PARTNER_PERMISSIONS, PERMISSION_MODULES, SPECIAL_PERMISSIONS } from '@enhakkore/shared';
import { ApiError, pageParams, paginated, route } from '../../lib/http';
import { parseList } from '../../lib/json';
import { registrationsSeenBy } from '../../services/partnerScope';
import { figuresOf } from '../../services/ticketMoney';
import { prisma } from '../../lib/prisma';
import { DELETION_IS_FINAL, isDeletedAccount } from '../../services/deletedAccounts';
import { textContains } from '../../lib/search';
import { reviewRoles } from '../../services/roleReview';
import { assertCanActOn, assertPermission, assertRecentAuth, can, changeAccountKeepingAnOwner, requireAdmin, requireRecentAuth } from '../../middleware/auth';
import { auditForReading, auditHiddenFromSearch, maskDeletedSignIns } from '../../services/auditPrivacy';
import { audit } from '../../services/audit';
import { readableReport } from '../../services/reports';
import { moneyBackFor, outstandingOf, shownStatuses } from '../../services/refundsDue';
import { sendCsv } from './finance';
import { createPasswordLink } from '../../services/passwordReset';
import { disconnectSession, disconnectUser, revalidateUserSockets } from '../../realtime/socket';
import { sendEmail } from '../../services/email';
import { env } from '../../env';

/**
 * Customers, members, staff, roles and the security centre.
 *
 * Member details are shown only to people whose role covers members, and
 * opening one person's full record is itself written to the audit trail.
 * Passwords, session tokens, password links and payment credentials are never returned.
 *
 * Privilege rules (audit item 5, L-3, M-16):
 *  - Roles, permissions and team membership are owner-only (requireAdmin) and
 *    need recent re-authentication (requireRecentAuth: a sign-in within 10
 *    minutes, or an X-Reauth step-up token from POST /auth/reauth).
 *  - Nobody changes their own role, permissions or status here; staff never
 *    act on the owner, nor on team members with equal or greater access
 *    (assertCanActOn).
 *  - `*` ("everything") may be put in a role by the owner only. It is still
 *    bounded: a STAFF account holding it never passes owner-only routes, and
 *    cannot act on the owner. Granting it is written to the audit log as such.
 *  - Password links are emailed to the account holder, never shown to staff.
 */
export const peopleRouter = Router();

const str = (value: unknown) => (typeof value === 'string' && value.trim() ? value.trim() : undefined);

const MEMBER_SELECT = {
  id: true,
  totpEnabled: true,
  name: true,
  email: true,
  phone: true,
  role: true,
  status: true,
  statusReason: true,
  country: true,
  city: true,
  avatarUrl: true,
  headline: true,
  createdAt: true,
  lastLoginAt: true,
  isDemo: true,
  adminRole: { select: { id: true, name: true } },
  extraRoles: { select: { role: { select: { id: true, name: true } } } },
} as const;

/** What assertCanActOn needs to compare the viewer with another account. */
const TARGET_SELECT = {
  id: true,
  name: true,
  email: true,
  role: true,
  status: true,
  totpEnabled: true,
  adminRole: { select: { permissions: true, scope: true } },
  extraRoles: { select: { role: { select: { permissions: true, scope: true } } } },
} as const;

/* --------------------------------- Members -------------------------------- */

peopleRouter.get(
  '/members',
  route(async (req, res) => {
    assertPermission(req, 'members.view');
    const page = pageParams(req.query as Record<string, unknown>, 25, 100);
    const where: Record<string, unknown> = { isDemo: req.query.demo === 'true' };
    const status = str(req.query.status);
    if (status && status !== 'all') where.status = status;
    const role = str(req.query.role);
    if (role && role !== 'all') where.role = role;
    const q = str(req.query.q);
    if (q) where.OR = [{ name: textContains(q) }, { email: textContains(q) }, { phone: textContains(q) }, { city: textContains(q) }];
    const [items, total] = await Promise.all([
      prisma.user.findMany({
        where,
        select: { ...MEMBER_SELECT, _count: { select: { bookings: true, activityRequests: true } } },
        orderBy: { createdAt: 'desc' },
        skip: page.skip,
        take: page.take,
      }),
      prisma.user.count({ where }),
    ]);
    res.json(paginated(items, total, page));
  }),
);

/** Money on one trip or ticket, each amount in exactly one row (Repair 4 part B, B6). Amounts are whole units of `currency`. */
type MoneyLine = { currency: string; received: number; unchecked: number; returned: number; checking: number; owed: number; kept: number; toPay: number };
const MONEY_ROWS = ['received', 'unchecked', 'returned', 'checking', 'owed', 'kept', 'toPay'] as const;

/** Payments recorded on these bookings or tickets that Finance has not checked yet. */
async function uncheckedIncome(field: 'bookingId' | 'registrationId', ids: string[]): Promise<Map<string, number>> {
  if (ids.length === 0) return new Map();
  const rows = await prisma.financeTransaction.groupBy({ by: [field], where: { [field]: { in: ids }, type: 'INCOME', status: 'PENDING' }, _sum: { amount: true } });
  return new Map(rows.map((row) => [(row as Record<string, unknown>)[field] as string, row._sum.amount ?? 0]));
}

/** One summary per currency: currencies are never added together. */
function moneySummary(lines: MoneyLine[]): MoneyLine[] {
  const out = new Map<string, MoneyLine>();
  for (const line of lines) {
    const sum = out.get(line.currency) ?? { currency: line.currency, received: 0, unchecked: 0, returned: 0, checking: 0, owed: 0, kept: 0, toPay: 0 };
    for (const key of MONEY_ROWS) sum[key] += line[key];
    out.set(line.currency, sum);
  }
  return [...out.values()];
}

/**
 * One person's full history. Opening it is logged.
 * Only records tied to this account are shown and counted (B13); guest records with the same email or
 * phone are listed apart, never in the totals. Trip amounts need bookings or finance view, ticket amounts
 * events or finance view (B7, decision 6): without them the lines are shown with no amounts at all.
 */
peopleRouter.get(
  '/members/:id',
  route(async (req, res) => {
    assertPermission(req, 'members.view');
    const user = await prisma.user.findUnique({ where: { id: req.params.id }, select: { ...MEMBER_SELECT, bio: true, interests: true } });
    if (!user) throw ApiError.notFound();
    const tripAmounts = can(req, 'bookings.view') || can(req, 'finance.view');
    const ticketAmounts = can(req, 'events.view') || can(req, 'finance.view');
    const sameContact = [...(user.email ? [{ email: user.email }] : []), ...(user.phone ? [{ phone: user.phone }] : [])];
    const [bookings, activityRequests, enquiries, guestEnquiries, sessions, reports, registrations, guestRegistrations] = await Promise.all([
      prisma.booking.findMany({
        where: { userId: user.id },
        select: {
          id: true, reference: true, status: true, paymentStatus: true, channel: true, totalAmount: true, amountPaid: true, currency: true, createdAt: true,
          trip: { select: { title: true } }, departure: { select: { startDate: true } },
          refundDue: { select: { amountDue: true, amountRecorded: true, amountVerified: true, amountRetained: true } },
        },
        orderBy: { createdAt: 'desc' },
      }),
      prisma.activityParticipant.findMany({ where: { userId: user.id }, select: { id: true, status: true, createdAt: true, activity: { select: { title: true, slug: true } } }, orderBy: { createdAt: 'desc' } }),
      prisma.enquiry.findMany({ where: { userId: user.id }, select: { id: true, reference: true, type: true, subjectTitle: true, status: true, createdAt: true }, orderBy: { createdAt: 'desc' }, take: 50 }),
      sameContact.length
        ? prisma.enquiry.findMany({ where: { userId: null, OR: sameContact }, select: { id: true, reference: true, type: true, subjectTitle: true, status: true, createdAt: true }, orderBy: { createdAt: 'desc' }, take: 50 })
        : Promise.resolve([]),
      can(req, 'security.view')
        ? prisma.session.findMany({ where: { userId: user.id, revokedAt: null, expiresAt: { gt: new Date() } }, select: { id: true, createdAt: true, lastSeenAt: true, ip: true, userAgent: true } })
        : Promise.resolve([]),
      prisma.report.findMany({ where: { targetType: 'USER', targetId: user.id }, orderBy: { createdAt: 'desc' } }),
      prisma.eventRegistration.findMany({ where: { AND: [{ userId: user.id }, registrationsSeenBy(req)] }, select: TICKET_SELECT, orderBy: { createdAt: 'desc' } }),
      sameContact.length
        ? prisma.eventRegistration.findMany({ where: { AND: [{ userId: null, OR: sameContact }, registrationsSeenBy(req)] }, select: TICKET_SELECT, orderBy: { createdAt: 'desc' }, take: 50 })
        : Promise.resolve([]),
    ]);
    await audit(req, { action: 'view', entityType: 'members', entityId: user.id, summary: `Opened the record of ${user.name}`, sensitive: true });
    const shown = await shownStatuses(bookings);
    const [backs, tripUnchecked, ticketUnchecked] = await Promise.all([
      tripAmounts ? moneyBackFor(bookings) : Promise.resolve(new Map()),
      tripAmounts ? uncheckedIncome('bookingId', bookings.map((row) => row.id)) : Promise.resolve(new Map<string, number>()),
      ticketAmounts ? uncheckedIncome('registrationId', [...registrations, ...guestRegistrations].map((row) => row.id)) : Promise.resolve(new Map<string, number>()),
    ]);
    const tripRows = bookings.map(({ totalAmount, amountPaid, currency, refundDue, paymentStatus, ...row }) => {
      const base = { ...row, status: shown.get(row.id)! };
      if (!tripAmounts) return base;
      const back = backs.get(row.id);
      const money: MoneyLine = {
        currency,
        received: amountPaid + (back?.checking ?? 0) + (back?.returned ?? 0),
        unchecked: tripUnchecked.get(row.id) ?? 0,
        returned: back?.returned ?? 0,
        checking: back?.checking ?? 0,
        owed: back?.owed ?? 0,
        kept: back?.kept ?? 0,
        toPay: outstandingOf({ status: row.status, totalAmount, amountPaid, refundDue }),
      };
      return { ...base, paymentStatus, totalAmount, money };
    });
    const ticketRow = ({ refundDue, amountDue, currentValue, amountPaid, currency, ...row }: TicketRow) => {
      if (!ticketAmounts) return row;
      const figures = figuresOf({ ...row, amountDue, currentValue, amountPaid, refundDue });
      const money: MoneyLine = { currency, received: figures.received, unchecked: ticketUnchecked.get(row.id) ?? 0, returned: figures.returned, checking: figures.checking, owed: figures.owed, kept: figures.retained, toPay: figures.toPay };
      return { ...row, amountDue, currentValue, money };
    };
    const ticketRows = registrations.map(ticketRow);
    const own = [...(tripAmounts ? tripRows : []), ...(ticketAmounts ? ticketRows : [])].map((row) => (row as { money?: MoneyLine }).money).filter((line): line is MoneyLine => !!line);
    res.json({
      user: { ...user, interests: parseList(user.interests) },
      amounts: { trips: tripAmounts, tickets: ticketAmounts },
      summary: moneySummary(own),
      bookings: tripRows,
      registrations: ticketRows,
      possiblySame: { registrations: guestRegistrations.map(ticketRow), enquiries: guestEnquiries },
      activityRequests,
      enquiries,
      sessions,
      // Privacy (Repair 3 rule, as in the reports list): who reported and what they wrote
      // only for staff who can act on reports (reviews.edit).
      reports: reports.map((report) => (can(req, 'reviews.edit') ? readableReport(report) : { ...readableReport(report), reporterId: null, details: null })),
    });
  }),
);

const TICKET_SELECT = {
  id: true, reference: true, status: true, quantity: true, validQuantity: true, amountDue: true, currentValue: true, amountPaid: true, currency: true, createdAt: true,
  refundDue: { select: { amountDue: true, amountRecorded: true, amountVerified: true, amountRetained: true } },
  event: { select: { title: true, startsAt: true } },
} as const;
type TicketRow = Awaited<ReturnType<typeof prisma.eventRegistration.findMany<{ select: typeof TICKET_SELECT }>>>[number];

peopleRouter.post(
  '/members/:id/status',
  route(async (req, res) => {
    assertPermission(req, 'members.edit');
    const { status, reason } = z
      .object({ status: z.enum(['ACTIVE', 'SUSPENDED']), reason: z.string().trim().min(3, 'Give a reason.').max(500) })
      .parse(req.body);
    if (req.params.id === req.auth!.id) throw ApiError.badRequest('You cannot change your own account status.');
    const target = await prisma.user.findUniqueOrThrow({ where: { id: req.params.id }, select: TARGET_SELECT });
    // Deletion is final (B1): a deleted account is never reactivated or suspended.
    if (isDeletedAccount(target)) throw ApiError.unprocessable(DELETION_IS_FINAL, 'account_deleted');
    if (target.role === 'ADMIN') throw ApiError.forbidden('The owner account cannot be suspended.');
    if (target.role === 'STAFF') {
      assertPermission(req, 'staff.edit');
      // Team accounts: staff only act on those they strictly out-rank, after re-authenticating.
      assertCanActOn(req, target);
      await assertRecentAuth(req);
    }
    // Re-checked under the account lock: the owner is never changed through this route, even by a racing promotion.
    // `status: not DELETED` in the update itself: an account deleted while this request ran stays deleted.
    const user = await changeAccountKeepingAnOwner(target.id, 'refuse', (tx) => tx.user.update({ where: { id: target.id, status: { not: 'DELETED' } }, data: { status, statusReason: reason } }));
    if (status === 'SUSPENDED') {
      await prisma.session.updateMany({ where: { userId: user.id, revokedAt: null }, data: { revokedAt: new Date(), revokedBy: req.auth!.id } });
      await disconnectUser(user.id);
    }
    await audit(req, { action: 'security', entityType: 'members', entityId: user.id, summary: `${status === 'SUSPENDED' ? 'Suspended' : 'Reactivated'} ${user.name}: ${reason}`, before: { status: target.status }, after: { status }, sensitive: true });
    res.json({ id: user.id, status: user.status });
  }),
);

peopleRouter.get(
  '/export/members.csv',
  route(async (req, res) => {
    assertPermission(req, 'members.export');
    const rows = await prisma.user.findMany({ where: { isDemo: false }, select: MEMBER_SELECT, orderBy: { createdAt: 'asc' } });
    await audit(req, { action: 'export', entityType: 'members', summary: `Exported ${rows.length} member records to CSV`, sensitive: true });
    sendCsv(
      res,
      `enhakkore-members-${new Date().toISOString().slice(0, 10)}.csv`,
      ['Name', 'Email', 'Phone', 'Country', 'City', 'Account', 'Status', 'Joined', 'Last sign-in'],
      rows.map((row) => [row.name, row.email, row.phone, row.country, row.city, row.role, row.status, row.createdAt, row.lastLoginAt]),
    );
  }),
);

/* ---------------------------------- Roles --------------------------------- */

const VALID_PERMISSIONS = new Set<string>([
  '*',
  ...PERMISSION_MODULES.flatMap((module) => [`${module.key}.*`, ...PERMISSION_ACTIONS.map((action) => `${module.key}.${action.key}`)]),
  ...SPECIAL_PERMISSIONS.map((item) => item.key),
]);

peopleRouter.get(
  '/roles',
  route(async (req, res) => {
    assertPermission(req, 'staff.view');
    // Deleted accounts are not counted as holding a role (B17).
    const roles = await prisma.adminRole.findMany({ include: { _count: { select: { users: { where: { status: { not: 'DELETED' } } } } } }, orderBy: { name: 'asc' } });
    res.json({
      roles: roles.map((role) => ({ ...role, permissions: parseList(role.permissions) })),
      modules: PERMISSION_MODULES,
      actions: PERMISSION_ACTIONS,
      special: SPECIAL_PERMISSIONS,
      partnerPermissions: PARTNER_PERMISSIONS,
    });
  }),
);

/**
 * Older custom roles (B14): for each role, which saved permissions work, which work only on the person's own
 * listings, and which give nothing under the current rules, with how many people hold it. Owner only. Reads
 * only: any change is made afterwards in the role editor below (password confirmation and audit record).
 * Names no team member.
 */
peopleRouter.get(
  '/roles/review',
  requireAdmin,
  route(async (_req, res) => {
    const roles = await reviewRoles();
    res.json({ roles, needingReview: roles.filter((role) => role.needsReview).length, checkedAt: new Date().toISOString() });
  }),
);

const roleSchema = z.object({
  name: z.string().trim().min(2).max(60),
  description: z.string().trim().max(300).optional().nullable(),
  permissions: z.array(z.string()).max(400),
  scope: z.enum(['ALL', 'OWN']).default('ALL'),
});

/** A role limited to its own listings can only hold rights that have an owner to check. Says which ones do not. */
function assertPartnerSafe(role: { scope: string; permissions: string[] }): void {
  if (role.scope !== 'OWN') return;
  const bad = role.permissions.find((permission) => !PARTNER_PERMISSIONS.includes(permission));
  if (bad) throw ApiError.unprocessable(`A role that only sees its own listings cannot hold “${bad}”: that section has no owner to check. Remove it, or let the role see everything in its sections.`, 'not_partner_safe');
}

/** Only the owner shapes roles: a role that can grant itself more is no boundary at all. */
peopleRouter.post(
  '/roles',
  requireAdmin,
  requireRecentAuth,
  route(async (req, res) => {
    const input = roleSchema.parse(req.body);
    const bad = input.permissions.find((permission) => !VALID_PERMISSIONS.has(permission));
    if (bad) throw ApiError.badRequest(`Unknown permission: ${bad}`);
    assertPartnerSafe(input);
    const role = await prisma.adminRole.create({ data: { ...input, permissions: JSON.stringify(input.permissions) } });
    await audit(req, { action: 'permissions', entityType: 'roles', entityId: role.id, summary: `Created role “${role.name}”${input.permissions.includes('*') ? ' with FULL ACCESS (*)' : ''}`, after: input, sensitive: true });
    res.status(201).json({ ...role, permissions: input.permissions });
  }),
);

peopleRouter.patch(
  '/roles/:id',
  requireAdmin,
  requireRecentAuth,
  route(async (req, res) => {
    const input = roleSchema.partial().parse(req.body);
    const bad = input.permissions?.find((permission) => !VALID_PERMISSIONS.has(permission));
    if (bad) throw ApiError.badRequest(`Unknown permission: ${bad}`);
    const before = await prisma.adminRole.findUniqueOrThrow({ where: { id: req.params.id } });
    const { permissions, ...rest } = input;
    // Renaming an older role is allowed as it is; changing what it may do or whom it covers is checked whole.
    if (permissions || rest.scope) assertPartnerSafe({ scope: rest.scope ?? before.scope, permissions: permissions ?? parseList(before.permissions) });
    const role = await prisma.adminRole.update({
      where: { id: before.id },
      data: { ...rest, ...(permissions ? { permissions: JSON.stringify(permissions) } : {}) },
    });
    await audit(req, {
      action: 'permissions',
      entityType: 'roles',
      entityId: role.id,
      summary: `Changed role “${role.name}”${permissions?.includes('*') && !parseList(before.permissions).includes('*') ? ' and granted FULL ACCESS (*)' : ''}`,
      before: { ...before, permissions: parseList(before.permissions) },
      after: { ...role, permissions: parseList(role.permissions) },
      sensitive: true,
    });
    res.json({ ...role, permissions: parseList(role.permissions) });
  }),
);

peopleRouter.delete(
  '/roles/:id',
  requireAdmin,
  requireRecentAuth,
  route(async (req, res) => {
    if (req.query.confirm !== 'yes') throw new ApiError(428, 'Confirm to continue.', 'confirmation_required');
    const alive = { status: { not: 'DELETED' } };
    const role = await prisma.adminRole.findUniqueOrThrow({ where: { id: req.params.id }, include: { _count: { select: { users: { where: alive }, members: { where: { user: alive } } } } } });
    if (role._count.users + role._count.members > 0) throw ApiError.unprocessable('People still have this role. Move them to another role first.');
    // Only deleted accounts may still carry it (from before deletion removed roles): they lose it with the role.
    await prisma.$transaction([
      prisma.userAdminRole.deleteMany({ where: { roleId: role.id } }),
      prisma.user.updateMany({ where: { adminRoleId: role.id }, data: { adminRoleId: null } }),
      prisma.adminRole.delete({ where: { id: role.id } }),
    ]);
    await audit(req, { action: 'permissions', entityType: 'roles', entityId: role.id, summary: `Deleted role “${role.name}”`, sensitive: true });
    res.json({ ok: true });
  }),
);

/* ---------------------------------- Staff --------------------------------- */

peopleRouter.get(
  '/staff',
  route(async (req, res) => {
    assertPermission(req, 'staff.view');
    const staff = await prisma.user.findMany({
      // Deleted accounts are not part of the team (B17), including ones deleted before deletion removed the staff type.
      where: { role: { in: ['ADMIN', 'STAFF'] }, status: { not: 'DELETED' } },
      select: { ...MEMBER_SELECT, sessions: { where: { revokedAt: null, expiresAt: { gt: new Date() } }, select: { id: true } } },
      orderBy: [{ role: 'asc' }, { name: 'asc' }],
    });
    res.json(staff.map(({ sessions, ...user }) => ({ ...user, activeSessions: sessions.length })));
  }),
);

/**
 * Gives a team member access with one or more roles (permissions are the
 * union). Team accounts are invitation-only: a new person receives a one-time
 * link (72 hours) to choose their own password — no password is ever shown or
 * sent by the team. The link is EMAILED to the invitee and never returned in
 * this response (like password links, M-16): whoever holds the owner's session
 * cannot use it to set the new account's password and act as that person.
 * The reply says whether the email was handed to the provider and to which
 * (masked) address. Without an email service connected the invitee cannot
 * receive it; connect one (RESEND_API_KEY) to invite new team members.
 */
const roleIdsSchema = z
  .object({ roleIds: z.array(z.string().min(5)).max(10).optional(), roleId: z.string().min(5).nullable().optional() })
  .transform((value) => (value.roleIds ?? (value.roleId ? [value.roleId] : value.roleId === null ? [] : undefined)));

async function setRoles(userId: string, roleIds: string[]) {
  const roles = await prisma.adminRole.findMany({ where: { id: { in: roleIds } } });
  if (roles.length !== roleIds.length) throw ApiError.badRequest('Choose roles from the list.');
  // Under the account lock, and never on an owner: making an owner STAFF would demote them.
  await changeAccountKeepingAnOwner(userId, 'refuse', async (tx) => {
    await tx.userAdminRole.deleteMany({ where: { userId } });
    // Status is never touched here: giving someone a role must not quietly lift a suspension.
    await tx.user.update({ where: { id: userId }, data: { role: 'STAFF', adminRoleId: roles[0]!.id } });
    for (const role of roles.slice(1)) await tx.userAdminRole.create({ data: { userId, roleId: role.id } });
  });
  return roles;
}

peopleRouter.post(
  '/staff',
  requireAdmin,
  requireRecentAuth,
  route(async (req, res) => {
    const base = z.object({ email: z.string().trim().toLowerCase().email(), name: z.string().trim().min(2).max(80).optional() }).parse(req.body);
    const roleIds = roleIdsSchema.parse(req.body);
    if (!roleIds || roleIds.length === 0) throw ApiError.badRequest('Choose at least one role.');
    let user = await prisma.user.findUnique({ where: { email: base.email } });
    let invitation: { link: string; expiresAt: Date } | null = null;
    let emailed = false;
    if (user) {
      if (user.role === 'ADMIN') throw ApiError.badRequest('That is the owner account, which already has every permission.');
      if (user.role === 'ORGANIZER') throw ApiError.badRequest('That email belongs to a tour-operator account. Use a different email for staff access.');
      if (user.id === req.auth!.id) throw ApiError.forbidden('You cannot change your own role.');
      if (user.status !== 'ACTIVE') throw ApiError.unprocessable('That account is suspended or closed. Reactivate it first.');
    } else {
      if (!base.name) throw new ApiError(422, 'Please check the highlighted fields.', 'validation_error', { name: 'Give their name, to create the account.' });
      // An unusable random password: the person sets their own through the invitation link.
      user = await prisma.user.create({
        data: { email: base.email, name: base.name, role: 'STAFF', passwordHash: await hashPassword(crypto.randomBytes(32).toString('hex')) },
      });
      invitation = await createPasswordLink(user.id, 72);
      const sent = await sendEmail({
        to: user.email,
        subject: 'You have been invited to the Enhakkore team',
        text: `Hello ${user.name},\n\nYou have been given a team account on Enhakkore. Choose your password here (the link works once, for 72 hours):\n${invitation.link}\n\nThen sign in at ${env.appUrl}/admin/login.`,
        html: `<p>Hello ${user.name.replace(/[<>&]/g, '')},</p><p>You have been given a team account on Enhakkore. <a href="${invitation.link}">Choose your password</a> (the link works once, for 72 hours), then sign in at ${env.appUrl}/admin/login.</p>`,
      });
      emailed = sent.delivered;
    }
    const roles = await setRoles(user.id, roleIds);
    // A change of role takes effect on the next request; signing them out makes it obvious.
    await prisma.session.updateMany({ where: { userId: user.id, revokedAt: null }, data: { revokedAt: new Date(), revokedBy: req.auth!.id } });
    await disconnectUser(user.id);
    await audit(req, { action: 'permissions', entityType: 'staff', entityId: user.id, summary: `Gave ${user.name} (${user.email}) the role(s) ${roles.map((role) => `“${role.name}”`).join(', ')}`, sensitive: true });
    res.status(201).json({
      id: user.id,
      email: user.email,
      invited: !!invitation,
      emailed,
      sentTo: invitation ? maskEmail(user.email) : null,
      emailConnected: env.email.provider === 'resend',
      invitationExpiresAt: invitation?.expiresAt ?? null,
    });
  }),
);

peopleRouter.patch(
  '/staff/:id',
  requireAdmin,
  requireRecentAuth,
  route(async (req, res) => {
    const roleIds = roleIdsSchema.parse(req.body);
    if (roleIds === undefined) throw ApiError.badRequest('Choose roles, or remove access.');
    if (req.params.id === req.auth!.id) throw ApiError.forbidden('You cannot change your own role.');
    const target = await prisma.user.findUniqueOrThrow({ where: { id: req.params.id } });
    if (target.role === 'ADMIN') throw ApiError.badRequest('The owner account always has every permission.');
    // Only team accounts (or members being promoted through POST /staff) are managed here.
    if (target.role !== 'STAFF') throw ApiError.badRequest('That account is not a team member. Use “Add team member” instead.');
    if (roleIds.length === 0) {
      // Revoke access: back to an ordinary member account.
      await changeAccountKeepingAnOwner(target.id, 'refuse', async (tx) => {
        await tx.userAdminRole.deleteMany({ where: { userId: target.id } });
        await tx.user.update({ where: { id: target.id }, data: { role: 'TRAVELER', adminRoleId: null } });
      });
      await prisma.session.updateMany({ where: { userId: target.id, revokedAt: null }, data: { revokedAt: new Date(), revokedBy: req.auth!.id } });
      await disconnectUser(target.id);
      await audit(req, { action: 'permissions', entityType: 'staff', entityId: target.id, summary: `Revoked control-centre access for ${target.name}`, sensitive: true });
      return res.json({ ok: true });
    }
    const roles = await setRoles(target.id, roleIds);
    await audit(req, { action: 'permissions', entityType: 'staff', entityId: target.id, summary: `Set ${target.name}'s roles to ${roles.map((role) => `“${role.name}”`).join(', ')}`, sensitive: true });
    res.json({ ok: true });
  }),
);

/**
 * A new one-time password link for a team member or a member (M-16). The link
 * is EMAILED to the account holder and never returned to the person asking, so
 * a staff member cannot use it to take an account over. Owner accounts recover
 * with the server recovery token. Team accounts: owner only. Needs recent
 * re-authentication and is audit-logged. If the account has two-factor sign-in
 * on, the link alone is still not enough: the reset asks for the authenticator code.
 */
peopleRouter.post(
  '/people/:id/password-link',
  route(async (req, res) => {
    assertPermission(req, 'members.edit');
    const target = await prisma.user.findUniqueOrThrow({ where: { id: req.params.id }, select: TARGET_SELECT });
    // A deleted account is never given a new password (B1); the person registers again as a new member.
    if (isDeletedAccount(target)) throw ApiError.unprocessable(DELETION_IS_FINAL, 'account_deleted');
    if (target.role === 'ADMIN') throw ApiError.forbidden('The owner recovers access with the server recovery token, not a link.');
    if (target.role === 'STAFF' && req.auth!.role !== 'ADMIN') throw ApiError.forbidden('Only the owner can reset a team member’s password.');
    assertCanActOn(req, target);
    await assertRecentAuth(req);
    const hours = target.role === 'STAFF' ? 24 : 2;
    const result = await createPasswordLink(target.id, hours);
    const sent = await sendEmail({
      to: target.email,
      subject: 'Set a new password for your Enhakkore account',
      text: `Hello ${target.name},\n\nThe Enhakkore team created a link for you to set a new password (it works once, for ${hours} hours):\n${result.link}\n\nIf you did not ask the team for this, ignore this email and contact Enhakkore. Your current password keeps working until the link is used.`,
      html: `<p>Hello ${target.name.replace(/[<>&]/g, '')},</p><p>The Enhakkore team created a link for you to set a new password (it works once, for ${hours} hours): <a href="${result.link}">Set a new password</a>.</p><p>If you did not ask the team for this, ignore this email and contact Enhakkore. Your current password keeps working until the link is used.</p>`,
    });
    const emailed = sent.delivered;
    await audit(req, { action: 'security', entityType: 'users', entityId: target.id, summary: `Emailed a one-time password link to ${target.name}`, sensitive: true });
    res.json({ ok: true, emailed, sentTo: maskEmail(target.email), expiresAt: result.expiresAt });
  }),
);

function maskEmail(email: string): string {
  const [name, domain] = email.split('@');
  return `${(name ?? '').slice(0, 2)}${'•'.repeat(Math.max(1, (name ?? '').length - 2))}@${domain ?? ''}`;
}

/**
 * Lost authenticator: team-assisted two-factor recovery. Owner only, after
 * re-authentication, never for the owner's own account (which uses
 * OWNER_RECOVERY_TOKEN). The owner must first confirm the person's identity
 * outside Enhakkore (see SECURITY note in the report / runbook). This switches
 * two-factor off, signs the account out everywhere and emails the holder;
 * they then sign in (or reset by email) and set two-factor up again.
 */
peopleRouter.post(
  '/people/:id/two-factor/reset',
  requireAdmin,
  requireRecentAuth,
  route(async (req, res) => {
    const { reason } = z.object({ reason: z.string().trim().min(10, 'Say how you confirmed who they are.').max(500) }).parse(req.body);
    const target = await prisma.user.findUniqueOrThrow({ where: { id: req.params.id }, select: TARGET_SELECT });
    if (target.role === 'ADMIN') throw ApiError.forbidden('The owner account recovers two-factor with the server recovery token.');
    assertCanActOn(req, target);
    if (!target.totpEnabled) throw ApiError.unprocessable('Two-factor sign-in is not on for this account.');
    const now = new Date();
    await prisma.$transaction([
      prisma.user.update({ where: { id: target.id }, data: { totpEnabled: false, totpSecret: null } }),
      prisma.session.updateMany({ where: { userId: target.id, revokedAt: null }, data: { revokedAt: now, revokedBy: req.auth!.id } }),
    ]);
    void sendEmail({
      to: target.email,
      subject: 'Two-factor sign-in was switched off on your Enhakkore account',
      text: `Hello ${target.name},\n\nAt your request, the Enhakkore owner switched off two-factor sign-in on your account and signed it out everywhere. Sign in and set up your authenticator again.\n\nIf you did not ask for this, contact Enhakkore immediately.`,
      html: `<p>Hello ${target.name.replace(/[<>&]/g, '')},</p><p>At your request, the Enhakkore owner switched off two-factor sign-in on your account and signed it out everywhere. Sign in and set up your authenticator again.</p><p>If you did not ask for this, contact Enhakkore immediately.</p>`,
    });
    await audit(req, { action: 'security', entityType: 'users', entityId: target.id, summary: `Switched off two-factor sign-in for ${target.name} (lost authenticator): ${reason}`, sensitive: true });
    res.json({ ok: true });
  }),
);

/* ----------------------------- Security centre ---------------------------- */

peopleRouter.get(
  '/security/sessions',
  route(async (req, res) => {
    assertPermission(req, 'security.view');
    const onlyStaff = req.query.scope !== 'all';
    const sessions = await prisma.session.findMany({
      where: { revokedAt: null, expiresAt: { gt: new Date() }, ...(onlyStaff ? { user: { role: { in: ['ADMIN', 'STAFF'] } } } : {}) },
      select: { id: true, createdAt: true, lastSeenAt: true, ip: true, userAgent: true, user: { select: { id: true, name: true, email: true, role: true } } },
      orderBy: { lastSeenAt: 'desc' },
      take: 300,
    });
    res.json(sessions.map((session) => ({ ...session, current: session.id === req.auth!.sessionId })));
  }),
);

peopleRouter.post(
  '/security/sessions/:id/revoke',
  route(async (req, res) => {
    assertPermission(req, 'security.edit');
    const session = await prisma.session.findUniqueOrThrow({ where: { id: req.params.id }, include: { user: { select: TARGET_SELECT } } });
    if (session.user.role === 'ADMIN' && req.auth!.role !== 'ADMIN') throw ApiError.forbidden('Only the owner can sign the owner out.');
    if (session.user.id !== req.auth!.id) assertCanActOn(req, session.user);
    await prisma.session.update({ where: { id: session.id }, data: { revokedAt: new Date(), revokedBy: req.auth!.id } });
    await disconnectSession(session.id);
    await audit(req, { action: 'security', entityType: 'sessions', entityId: session.id, summary: `Signed out a session of ${session.user.name}`, sensitive: true });
    res.json({ ok: true });
  }),
);

/** Signs an account out everywhere, e.g. after a lost phone. */
peopleRouter.post(
  '/security/users/:id/revoke-all',
  route(async (req, res) => {
    assertPermission(req, 'security.edit');
    const user = await prisma.user.findUniqueOrThrow({ where: { id: req.params.id }, select: TARGET_SELECT });
    if (user.role === 'ADMIN' && req.auth!.role !== 'ADMIN') throw ApiError.forbidden('Only the owner can sign the owner out.');
    if (user.id !== req.auth!.id) assertCanActOn(req, user);
    const result = await prisma.session.updateMany({
      where: { userId: user.id, revokedAt: null, ...(user.id === req.auth!.id ? { id: { not: req.auth!.sessionId } } : {}) },
      data: { revokedAt: new Date(), revokedBy: req.auth!.id },
    });
    await revalidateUserSockets(user.id);
    await audit(req, { action: 'security', entityType: 'sessions', entityId: user.id, summary: `Signed ${user.name} out of ${result.count} session(s)`, sensitive: true });
    res.json({ revoked: result.count });
  }),
);

peopleRouter.get(
  '/security/logins',
  route(async (req, res) => {
    assertPermission(req, 'security.view');
    const page = pageParams(req.query as Record<string, unknown>, 50, 200);
    const where: Record<string, unknown> = {};
    if (req.query.failed === 'true') where.success = false;
    const q = str(req.query.q);
    if (q) where.email = textContains(q);
    const [items, total] = await Promise.all([
      prisma.loginEvent.findMany({ where, orderBy: { createdAt: 'desc' }, skip: page.skip, take: page.take }),
      prisma.loginEvent.count({ where }),
    ]);
    res.json(paginated(await maskDeletedSignIns(items), total, page));
  }),
);

peopleRouter.get(
  '/security/audit',
  route(async (req, res) => {
    assertPermission(req, 'security.view');
    const page = pageParams(req.query as Record<string, unknown>, 50, 200);
    const where: Record<string, unknown> = {};
    for (const key of ['action', 'entityType', 'actorId', 'entityId']) {
      const value = str(req.query[key]);
      if (value && value !== 'all') where[key] = value;
    }
    if (req.query.sensitive === 'true') where.sensitive = true;
    const q = str(req.query.q);
    if (q) Object.assign(where, { OR: [{ summary: textContains(q) }, { actorName: textContains(q) }], id: { notIn: await auditHiddenFromSearch(q) } });
    const [items, total] = await Promise.all([
      prisma.auditLog.findMany({ where, orderBy: { createdAt: 'desc' }, skip: page.skip, take: page.take }),
      prisma.auditLog.count({ where }),
    ]);
    res.json(paginated(await auditForReading(items), total, page));
  }),
);

peopleRouter.get(
  '/export/audit.csv',
  route(async (req, res) => {
    assertPermission(req, 'security.export');
    const rows = await auditForReading(await prisma.auditLog.findMany({ orderBy: { createdAt: 'asc' }, take: 50000 }));
    await audit(req, { action: 'export', entityType: 'audit', summary: `Exported ${rows.length} audit entries to CSV`, sensitive: true });
    sendCsv(
      res,
      `enhakkore-audit-${new Date().toISOString().slice(0, 10)}.csv`,
      ['When', 'Who', 'Action', 'Section', 'Summary', 'Sensitive', 'IP'],
      rows.map((row) => [row.createdAt.toISOString(), row.actorName, row.action, row.entityType, row.summary, row.sensitive ? 'yes' : '', row.ip]),
    );
  }),
);
