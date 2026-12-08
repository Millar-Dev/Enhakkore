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
import { mapsPublic } from './maps';
import { predictionsAdmin, predictionsMember, predictionsPublic } from './predictions';

export const apiRouter = Router();

apiRouter.get(
  '/health',
  route(async (_req, res) => {
    await prisma.$queryRaw`SELECT 1`;
    const gateway = paymentGateway();
    res.json({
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
      demoData: await hasDemoData(),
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
apiRouter.use('/host', hostRouter);
apiRouter.use('/public', mapsPublic);
apiRouter.use('/public', predictionsPublic);
apiRouter.use('/community', predictionsMember);
apiRouter.use('/cc', predictionsAdmin);
apiRouter.use('/cc', controlCentreRouter);
