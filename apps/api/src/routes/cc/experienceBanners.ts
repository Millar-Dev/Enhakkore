import { Router } from 'express';
import { z } from 'zod';
import { ApiError, route } from '../../lib/http';
import { assertPermission } from '../../middleware/auth';
import { audit } from '../../services/audit';
import { BANNER_KEYS, ensureBanners, readBanners, setOwnBanner, type BannerKey } from '../../services/experienceBanners';
import { uploadedFile } from '../../services/safety';

/** Admin → Content → Experience banners: see each category's photo, take the next suitable one, or use your own. */
export const experienceBannersRouter = Router();

const keyOf = (value: string): BannerKey => {
  const key = value.toUpperCase();
  if (!(BANNER_KEYS as readonly string[]).includes(key)) throw new ApiError(404, 'not_found', 'Unknown category.');
  return key as BannerKey;
};

experienceBannersRouter.get('/experience-banners', route(async (req, res) => {
  assertPermission(req, 'catalogue.view');
  const set = await readBanners();
  res.json({ banners: BANNER_KEYS.map((key) => ({ key, photo: set[key] ?? null })) });
}));

/** Finds photos for any empty category (Wikimedia Commons, free licences only). */
experienceBannersRouter.post('/experience-banners/fill', route(async (req, res) => {
  assertPermission(req, 'catalogue.edit');
  const result = await ensureBanners();
  await audit(req, { action: 'update', entityType: 'experience-banners', entityId: 'all', summary: `Filled Experiences banner photos: ${result.stored.join(', ') || 'none'}` });
  res.json(result);
}));

/** Replaces one category's photo with the next suitable one; the old photo is not offered again. */
experienceBannersRouter.post('/experience-banners/:key/next', route(async (req, res) => {
  assertPermission(req, 'catalogue.edit');
  const key = keyOf(req.params.key!);
  const result = await ensureBanners({ replace: key });
  await audit(req, { action: 'update', entityType: 'experience-banners', entityId: key, summary: `Changed the ${key} banner photo` });
  res.json({ ...result, photo: (await readBanners())[key] ?? null });
}));

/** Uses a photo staff uploaded themselves. */
experienceBannersRouter.put('/experience-banners/:key', route(async (req, res) => {
  assertPermission(req, 'catalogue.edit');
  const key = keyOf(req.params.key!);
  const input = z.object({ url: z.string().url().max(600), credit: z.string().max(160).nullish() }).parse(req.body);
  if (!uploadedFile(input.url, req.get('host'))) throw new ApiError(400, 'invalid_url', 'Upload the photo first.');
  const photo = await setOwnBanner(key, input.url, input.credit ?? null);
  await audit(req, { action: 'update', entityType: 'experience-banners', entityId: key, summary: `Set an own photo for the ${key} banner` });
  res.json({ photo });
}));
