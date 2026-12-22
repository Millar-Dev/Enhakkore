import { Router } from 'express';
import { z } from 'zod';
import { route } from '../../lib/http';
import { assertPermission, can } from '../../middleware/auth';
import { switchTheme, themeAdminState } from '../../services/themes';

/**
 * Control centre → Theme Management. Uses the website settings permissions:
 * `settings.view` to see it, `settings.edit` to change a switch.
 */
export const themesAdminRouter = Router();
const MANAGE = 'settings.edit';

themesAdminRouter.get(
  '/themes',
  route(async (req, res) => {
    assertPermission(req, 'settings.view');
    res.json(await themeAdminState(can(req, MANAGE)));
  }),
);

themesAdminRouter.put(
  '/themes/:id',
  route(async (req, res) => {
    assertPermission(req, MANAGE);
    const { enabled, version } = z.object({ enabled: z.boolean(), version: z.number().int().min(0) }).strict().parse(req.body);
    const result = await switchTheme(req, req.params.id!, enabled, version);
    res.json({ ...(await themeAdminState(true)), ...result });
  }),
);
