import { Router } from 'express';
import { requireAuth, requireStaff } from '../../middleware/auth';
import { coreRouter } from './core';
import { financeRouter } from './finance';
import { operationsRouter } from './operations';
import { registrationsRouter } from './registrations';
import { eventCancellationRouter } from './eventCancellation';
import { financeReviewsRouter } from './financeReviews';
import { refundsDueRouter } from './refundsDue';
import { peopleRouter } from './people';
import { resourcesRouter } from './resources';
import { ccExperiencesRouter } from './experiences';
import { r8AdminRouter } from './r8Admin';
import { gamingHubAdmin } from './gamingHubAdmin';

/**
 * The control centre's API. Every route requires a signed-in team member, and
 * every route then checks the specific permission it needs.
 */
import { announcementsRouter } from './announcements';
import { placesImportRouter } from './placesImport';
import { groupsAdminRouter } from './groupsAdmin';
import { eventCategoriesRouter } from './eventCategories';
import { experienceBannersRouter } from './experienceBanners';
import { nearbyAdminRouter } from './nearby';
import { builderAdminRouter } from './builderAdmin';
import { moderationRouter } from './moderation';
import { ageReviewRouter } from './ageReview';
import { contentModerationRouter } from './contentModeration';
import { themesAdminRouter } from './themes';
export const controlCentreRouter = Router();

controlCentreRouter.use(requireAuth, requireStaff);
controlCentreRouter.use('/r', resourcesRouter);
controlCentreRouter.use('/finance', financeRouter);
controlCentreRouter.use('/people', peopleRouter);
controlCentreRouter.use(ccExperiencesRouter);
controlCentreRouter.use(r8AdminRouter);
controlCentreRouter.use(gamingHubAdmin);
controlCentreRouter.use(announcementsRouter);
controlCentreRouter.use(placesImportRouter);
controlCentreRouter.use(groupsAdminRouter);
controlCentreRouter.use(eventCategoriesRouter);
controlCentreRouter.use(experienceBannersRouter);
controlCentreRouter.use(nearbyAdminRouter);
controlCentreRouter.use(builderAdminRouter);
controlCentreRouter.use(moderationRouter);
controlCentreRouter.use(contentModerationRouter);
controlCentreRouter.use(themesAdminRouter);
controlCentreRouter.use(ageReviewRouter);
controlCentreRouter.use(refundsDueRouter);
controlCentreRouter.use(operationsRouter);
controlCentreRouter.use(registrationsRouter);
controlCentreRouter.use(eventCancellationRouter);
controlCentreRouter.use(financeReviewsRouter);
controlCentreRouter.use(coreRouter);
