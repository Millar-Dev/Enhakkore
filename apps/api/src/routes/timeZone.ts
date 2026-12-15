import { Router } from 'express';
import { route } from '../lib/http';
import { headerZone, memberZoneInfo, zoneDependent } from '../lib/memberZone';

/**
 * GET /api/public/time-zone — the zone the server will read this request in
 * (saved zone → valid X-Time-Zone header → Africa/Dar_es_Salaam), and where
 * it came from. Clients use it to show which zone is in effect; it is also the
 * reference for the zone-dependent caching rule: it varies by X-Time-Zone.
 */
export const timeZoneRouter = Router();

timeZoneRouter.get(
  '/time-zone',
  route(async (req, res) => {
    zoneDependent(res);
    const { timeZone, source } = await memberZoneInfo(req);
    res.json({ timeZone, source, device: headerZone(req) });
  }),
);
