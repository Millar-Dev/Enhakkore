import { Router } from 'express';
import { z } from 'zod';
import { IMPACT_CATEGORIES, money } from '@enhakkore/shared';
import { ApiError, pageParams, paginated, route } from '../lib/http';
import { prisma } from '../lib/prisma';
import { textContains } from '../lib/search';
import rateLimit from 'express-rate-limit';
import { env } from '../env';
import { paymentGateway } from '../services/payments';
import { MAX_CONTRIBUTION, assertGatewayUsable, chargeSettles, projectAcceptsContributions } from '../services/payments/policy';
import { paymentReference } from '../lib/ids';
import { requireAuth } from '../middleware/auth';
import { toImpactProjectDetail, toImpactProjectSummary } from '../serializers';
import { TRIP_SUMMARY_INCLUDE } from '../lib/includes';

export const impactRouter = Router();

const listQuery = z.object({
  category: z.string().trim().optional(),
  status: z.string().trim().optional(),
  q: z.string().trim().max(120).optional(),
  featured: z.coerce.boolean().optional(),
  page: z.coerce.number().int().positive().optional(),
  pageSize: z.coerce.number().int().positive().optional(),
});

impactRouter.get(
  '/projects',
  route(async (req, res) => {
    const query = listQuery.parse(req.query);
    const page = pageParams(query as Record<string, unknown>, 9, 48);

    const where: Record<string, unknown> = {
      // Drafts are internal; the public list shows live and finished work.
      status: { in: ['ACTIVE', 'FUNDED', 'COMPLETED'] },
    };

    const categories = (query.category ?? '')
      .split(',')
      .map((c) => c.trim().toUpperCase())
      .filter((c) => IMPACT_CATEGORIES.includes(c as never));
    if (categories.length) where.category = { in: categories };

    if (query.status) where.status = query.status.toUpperCase();
    if (query.featured) where.featured = true;
    if (query.q) {
      where.OR = [
        { title: textContains(query.q) },
        { summary: textContains(query.q) },
        { location: textContains(query.q) },
      ];
    }

    const [rows, total] = await Promise.all([
      prisma.impactProject.findMany({
        where,
        orderBy: [{ featured: 'desc' }, { createdAt: 'desc' }],
        skip: page.skip,
        take: page.take,
      }),
      prisma.impactProject.count({ where }),
    ]);

    res.json(paginated(rows.map(toImpactProjectSummary), total, page));
  }),
);

/** Headline numbers for the impact dashboard. Derived, never hand-entered. */
impactRouter.get(
  '/summary',
  route(async (_req, res) => {
    const [donationAgg, contributors, projects, communities, demoCount] = await Promise.all([
      prisma.donation.aggregate({ where: { status: 'SUCCEEDED' }, _sum: { amount: true }, _count: true }),
      prisma.donation.findMany({ where: { status: 'SUCCEEDED' }, select: { userId: true }, distinct: ['userId'] }),
      prisma.impactProject.findMany({
        where: { status: { in: ['ACTIVE', 'FUNDED', 'COMPLETED'] } },
        select: { id: true, status: true, location: true, country: true, category: true },
      }),
      prisma.impactProject.findMany({ select: { location: true }, distinct: ['location'] }),
      prisma.impactProject.count({ where: { isDemo: true } }),
    ]);

    const byCategory = projects.reduce<Record<string, number>>((acc, project) => {
      acc[project.category] = (acc[project.category] ?? 0) + 1;
      return acc;
    }, {});

    res.json({
      totalContributions: money(donationAgg._sum.amount ?? 0),
      contributionCount: donationAgg._count,
      travellersInvolved: contributors.filter((c) => c.userId).length,
      projectsSupported: projects.length,
      projectsCompleted: projects.filter((p) => p.status === 'COMPLETED').length,
      communitiesReached: communities.length,
      countries: [...new Set(projects.map((p) => p.country))].length,
      byCategory,
      // The client uses this to label demo figures rather than present them as
      // achievements.
      isDemoData: demoCount > 0,
    });
  }),
);

impactRouter.get(
  '/projects/:slug',
  route(async (req, res) => {
    const project = await prisma.impactProject.findUnique({
      where: { slug: req.params.slug },
      include: {
        updates: { where: { published: true }, orderBy: { publishedAt: 'desc' } },
        trips: {
          where: { status: 'PUBLISHED' },
          include: TRIP_SUMMARY_INCLUDE,
          take: 6,
        },
        donations: {
          where: { status: 'SUCCEEDED' },
          orderBy: { createdAt: 'desc' },
          take: 8,
          include: { user: { select: { name: true, status: true } } },
        },
      },
    });

    if (!project || project.status === 'DRAFT') {
      throw ApiError.notFound('We could not find that project.');
    }

    res.json(toImpactProjectDetail(project));
  }),
);

const donateSchema = z.object({
  amount: z
    .number()
    .int()
    .positive('Enter an amount greater than zero.')
    .max(MAX_CONTRIBUTION, 'That is more than we can accept online in one go. Please contact us to give by transfer.'),
  /** Must be the project's own currency; omitted means the project's currency. */
  currency: z.string().trim().toUpperCase().length(3).optional(),
  anonymous: z.boolean().default(false),
  message: z.string().trim().max(400).optional(),
  donorName: z.string().trim().max(80).optional(),
  donorEmail: z.string().trim().email().optional(),
  paymentMethod: z.enum(['MOCK', 'MOBILE_MONEY', 'CARD', 'BANK_TRANSFER']).default('MOCK'),
  paymentInstrument: z.string().trim().max(40).optional(),
});

const donateLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: env.isProduction ? 10 : 1000,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: { code: 'rate_limited', message: 'Too many attempts. Please try again a little later.' } },
});

/**
 * Standalone contribution to a project (outside a booking).
 *
 * Runs through the same payment gateway seam as checkout, so when a real rail is
 * connected donations settle through it too. Only settled charges move the
 * project's raised total — a simulated "success" never does where simulation
 * is not allowed (always in production), and then the route refuses up front.
 * Signing in is required, so no contribution is recorded for nobody; the
 * `anonymous` flag only hides the donor's name from the public page.
 */
impactRouter.post(
  '/projects/:slug/donate',
  donateLimiter,
  requireAuth,
  route(async (req, res) => {
    const input = donateSchema.parse(req.body);
    const gateway = paymentGateway();
    assertGatewayUsable(gateway, 'donation');

    const project = await prisma.impactProject.findUnique({ where: { slug: req.params.slug } });
    if (!project) throw ApiError.notFound('We could not find that project.');
    // Only open projects collect money: not drafts or paused ones, nor finished (FUNDED / COMPLETED) ones.
    if (!projectAcceptsContributions(project)) {
      throw ApiError.unprocessable('This project is not accepting contributions right now.', 'project_closed');
    }
    const currency = input.currency ?? project.currency;
    if (currency !== project.currency) {
      throw ApiError.badRequest(`Contributions to this project are taken in ${project.currency} only.`);
    }

    const donor = await prisma.user.findUnique({ where: { id: req.auth!.id } });
    if (!donor) throw ApiError.unauthorized();
    const donorName = input.anonymous ? null : donor.name;

    const charged = await gateway.charge({
      bookingId: `donation:${project.id}`,
      reference: paymentReference('DON'),
      amount: input.amount,
      currency,
      method: input.paymentMethod,
      instrument: input.paymentInstrument,
      customer: { id: donor.id, name: donor.name, email: donor.email },
    });
    // Defence in depth: never store a simulated "success" as money where simulation is not allowed.
    const result =
      charged.status === 'SUCCEEDED' && !chargeSettles(gateway, charged)
        ? { ...charged, status: 'FAILED' as const, failureCode: 'SIMULATED_NOT_ALLOWED', message: 'No real payment was taken.' }
        : charged;

    const donation = await prisma.donation.create({
      data: {
        projectId: project.id,
        userId: donor.id,
        amount: input.amount,
        currency,
        status: result.status,
        anonymous: input.anonymous,
        message: input.message ?? null,
        donorName,
      },
    });

    if (result.status === 'SUCCEEDED') {
      await prisma.impactProject.update({
        where: { id: project.id },
        data: { raised: { increment: input.amount }, contributorCount: { increment: 1 } },
      });
    }

    res.status(result.status === 'SUCCEEDED' ? 201 : 402).json({
      donationId: donation.id,
      status: result.status,
      simulated: result.simulated,
      message: result.message,
    });
  }),
);

impactRouter.get(
  '/projects/:slug/updates',
  route(async (req, res) => {
    const project = await prisma.impactProject.findUnique({
      where: { slug: req.params.slug },
      select: { id: true },
    });
    if (!project) throw ApiError.notFound('We could not find that project.');

    const updates = await prisma.impactUpdate.findMany({
      where: { projectId: project.id, published: true },
      orderBy: { publishedAt: 'desc' },
    });

    const { toImpactUpdate } = await import('../serializers');
    res.json({ items: updates.map(toImpactUpdate) });
  }),
);
