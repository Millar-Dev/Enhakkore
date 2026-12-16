import { env } from '../env';
import { xpAdmin, xpMember, xpPublic } from './xp';
import { explorePublic } from './explore';
import { sportsPublic } from './sports';
import { localSportsAdmin, localSportsMember, localSportsPublic } from './sportsLocal';
import { Router } from 'express';
import { prisma } from '../lib/prisma';
import { route } from '../lib/http';
import { paymentGateway } from '../services/payments';
import { hasDemoData, platformStats } from '../services/stats';
import { adminRouter } from './admin';
import { authRouter } from './auth';
import { bookingsRouter } from './bookings';
import { conversationsRouter } from './conversations';
import { destinationsRouter } from './destinations';
import { impactRouter } from './impact';
import { meRouter } from './me';
import { organizersRouter } from './organizers';
import { requestsRouter } from './requests';
import { tripsRouter } from './trips';
import { uploadsRouter } from './uploads';
import { controlCentreRouter } from './cc';
import { communityRouter, profilePublic } from './community';
import { publicRouter } from './public';
import { experiencesMember, experiencesPublic } from './experiences';
import { geoMember, geoPublic } from './geo';
import { globePublic } from './globe';
import { passesRouter } from './passes';
import { groupChatsRouter } from './groupChats';
import { tripPaymentsAdmin, tripPaymentsMember } from './tripPayments';
import { studyGroupsRouter } from './studyGroups';
import { assistantRouter } from './assistant';
import { hostingAdmin, hostingMember } from './hosting';
import { socialRouter } from './social';
import { nearbyRouter } from './nearby';
import { niaAdmin, niaRouter } from './nia';
import { gamingMember, gamingPublic } from './gaming';
import { hubMember, hubPublic } from './gamingHub';
import { groupsMember, groupsPublic } from './groups';
import { messagesRouter } from './messages';
import { recapsRouter } from './recaps';
import { centreRouter } from './centre';
import { discoverPublic } from './discover';
import { hostRouter } from './host';
import { hostBuilderRouter } from './hostBuilder';
import { votingAdmin, votingRouter } from './voting';
import { mapsPublic } from './maps';
import { predictionsAdmin, predictionsMember, predictionsPublic } from './predictions';

export const apiRouter = Router();

/**
 * Health checks.
 *
 * GET /health is polled all day (Render's health check, the keep-awake pings),
 * so it must not touch the database each time: the database (Neon) sleeps
 * after a few quiet minutes and is billed for every minute it is awake. It
 * checks the database once, on the first call after the API starts — so a
 * deploy whose new instance cannot reach the database still fails Render's
 * health check and the old version keeps serving — and after that it only
 * reports that the API process is up.
 *
 * GET /health/db checks the database on every call (and wakes it). Use it by
 * hand or from monitoring that runs rarely; never poll it every few minutes.
 */
let databaseConfirmedSinceStart = false;

function healthBody() {
  const gateway = paymentGateway();
  return {
    status: 'ok',
    time: new Date().toISOString(),
    // Which commit is actually serving. Render sets RENDER_GIT_COMMIT on every
    // deploy; a failed build keeps the previous commit running, and this is
    // how to tell from outside.
    version: process.env.RENDER_GIT_COMMIT?.slice(0, 7) ?? 'local',
    // Stated plainly so no client has to guess whether money can actually move.
    payments: { provider: gateway.name, live: gateway.isLive },
    // Whether emails (password-reset codes and links) are actually sent.
    email: { connected: env.email.provider === 'resend' },
  };
}

apiRouter.get(
  '/health',
  route(async (_req, res) => {
    if (!databaseConfirmedSinceStart) {
      await prisma.$queryRaw`SELECT 1`;
      databaseConfirmedSinceStart = true;
    }
    res.json({ ...healthBody(), database: 'checked at start' });
  }),
);

apiRouter.get(
  '/health/db',
  route(async (_req, res) => {
    const started = process.hrtime.bigint();
    try {
      await prisma.$queryRaw`SELECT 1`;
    } catch {
      res.status(503).json({ ...healthBody(), status: 'degraded', database: { reachable: false } });
      return;
    }
    const ms = Math.round(Number(process.hrtime.bigint() - started) / 1e6);
    databaseConfirmedSinceStart = true;
    res.json({ ...healthBody(), database: { reachable: true, ms }, demoData: await hasDemoData() });
  }),
);

/**
 * Settings for the Enhakkore phone apps (iOS/Android). Read-only and public:
 * it says which app versions are still supported, which sections are switched
 * on, and whether a maintenance notice should be shown. Values come from the
 * server environment, so a release can be steered without a store update.
 * The website does not use this.
 */
const appVersionPattern = /^\d+\.\d+\.\d+$/;
function appVersionEnv(name: string, fallback: string): string {
  const value = process.env[name]?.trim();
  return value && appVersionPattern.test(value) ? value : fallback;
}
apiRouter.get(
  '/app/config',
  route(async (_req, res) => {
    const features = (process.env.APP_FEATURES ?? '')
      .split(',')
      .map((item) => item.trim().toLowerCase())
      .filter((item) => /^[a-z0-9-]{1,40}$/.test(item));
    const maintenance = process.env.APP_MAINTENANCE_MESSAGE?.trim().slice(0, 300) || null;
    res.set('Cache-Control', 'public, max-age=300');
    res.json({
      minimumVersion: {
        ios: appVersionEnv('APP_MIN_VERSION_IOS', '0.0.0'),
        android: appVersionEnv('APP_MIN_VERSION_ANDROID', '0.0.0'),
      },
      latestVersion: appVersionEnv('APP_LATEST_VERSION', '0.0.0'),
      features: [...new Set(features)],
      maintenance,
    });
  }),
);

/** Public counters used by the homepage and the impact dashboard. */
apiRouter.get(
  '/stats',
  route(async (_req, res) => {
    const stats = await platformStats();
    res.json({
      travellersInvolved: stats.totalTravellers,
      projectsSupported: stats.projectsSupported,
      communitiesReached: stats.communitiesReached,
      totalContributions: stats.impactContributions,
      publishedTrips: stats.publishedTrips,
      activeOrganizers: stats.activeOrganizers,
      isDemoData: stats.isDemoData,
    });
  }),
);

apiRouter.use('/auth', authRouter);
apiRouter.use('/trips', tripsRouter);
apiRouter.use('/destinations', destinationsRouter);
apiRouter.use('/organizers', organizersRouter);
apiRouter.use('/bookings', bookingsRouter);
apiRouter.use('/impact', impactRouter);
apiRouter.use('/conversations', conversationsRouter);
apiRouter.use('/requests', requestsRouter);
apiRouter.use('/uploads', uploadsRouter);
apiRouter.use('/me', meRouter);
apiRouter.use('/admin', adminRouter);
apiRouter.use('/public', publicRouter);
apiRouter.use('/public', experiencesPublic);
apiRouter.use('/public', geoPublic);
apiRouter.use('/public', globePublic);
apiRouter.use('/public', profilePublic);
apiRouter.use('/community', experiencesMember);
apiRouter.use('/community', geoMember);
apiRouter.use('/community', communityRouter);
apiRouter.use('/passes', passesRouter);
apiRouter.use('/experience-chats', groupChatsRouter);
apiRouter.use('/community', tripPaymentsMember);
apiRouter.use('/community/study-groups', studyGroupsRouter);
apiRouter.use('/cc/assistant', assistantRouter);
apiRouter.use('/cc', tripPaymentsAdmin);
apiRouter.use('/community', hostingMember);
apiRouter.use('/cc', hostingAdmin);
apiRouter.use('/community/groups', groupsMember);
apiRouter.use('/public', groupsPublic);
apiRouter.use('/nia', niaRouter);
apiRouter.use('/cc', niaAdmin);
apiRouter.use('/social', socialRouter);
apiRouter.use('/nearby', nearbyRouter);
apiRouter.use('/gaming', gamingMember);
apiRouter.use('/public', gamingPublic);
apiRouter.use('/gaming', hubMember);
apiRouter.use('/public', hubPublic);
apiRouter.use('/messages', messagesRouter);
apiRouter.use('/recaps', recapsRouter);
apiRouter.use('/public', xpPublic);
apiRouter.use('/public', explorePublic);
apiRouter.use('/public', sportsPublic);
apiRouter.use('/public', localSportsPublic);
apiRouter.use('/community', localSportsMember);
apiRouter.use('/cc', localSportsAdmin);
apiRouter.use('/community', xpMember);
apiRouter.use('/cc', xpAdmin);
apiRouter.use('/account', centreRouter);
apiRouter.use('/public', discoverPublic);
// Before /host so the builder's paths are matched first.
apiRouter.use('/host/builder', hostBuilderRouter);
apiRouter.use('/host', hostRouter);
apiRouter.use('/public', mapsPublic);
apiRouter.use('/public', predictionsPublic);
apiRouter.use('/community', predictionsMember);
apiRouter.use('/cc', predictionsAdmin);
apiRouter.use('/voting', votingRouter);
apiRouter.use('/cc', votingAdmin);
apiRouter.use('/cc', controlCentreRouter);
