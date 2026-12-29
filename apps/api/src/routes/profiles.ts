import { MAX_PROFILES, PROFILE_COLORS } from '@sofiflix/shared';
import { Hono } from 'hono';
import { z } from 'zod';
import { changeProfile, createProfile, deleteProfile, listProfiles, readPicture } from '../db/profiles';
import type { AppBindings } from '../env';
import { fromBase64 } from '../lib/crypto';
import { AppError } from '../lib/errors';
import { body, params } from '../lib/validate';
import { limitLookups } from '../middleware/security';
import { fetchPicture, pictureType } from '../services/picture';

const profileId = z.object({ id: z.string().regex(/^[\w-]{1,40}$/) });
/** Pictures arrive as small squares, cut by the browser. */
const LARGEST_PICTURE = 150_000;
const isJpeg = (text: string) => /^[A-Za-z0-9+/]+={0,2}$/.test(text) && text.length % 4 === 0 && pictureType(fromBase64(text.slice(0, 16))) === 'image/jpeg';
const details = z.object({
  name: z.string().trim().min(1, 'Enter a name.').max(20, 'Use 20 characters at most.'), color: z.enum(PROFILE_COLORS),
  picture: z.string().min(100).max(LARGEST_PICTURE).refine(isJpeg, 'That is not a picture.').nullish(),
});
const MAX_BODY = LARGEST_PICTURE + 1000;

const missing = () => new AppError('not_found', 'That profile no longer exists.');

/** Each change answers with the whole list. */
export const profiles = new Hono<AppBindings>()
  // Hands the picture behind a link to the browser, which cuts it to size. Nothing is stored yet.
  .post('/picture', limitLookups, async (c) => {
    const { link } = await body(c, z.object({ link: z.string().trim().min(3).max(4000) }));
    const { bytes, type } = await fetchPicture(c.env, link);
    return c.body(bytes as Uint8Array<ArrayBuffer>, 200, { 'content-type': type, 'cache-control': 'no-store', 'content-security-policy': "default-src 'none'; sandbox" });
  })
  .get('/:id/picture', async (c) => {
    const data = await readPicture(c.env.DB, c.get('user').userId, params(c, profileId).id);
    if (!data) throw new AppError('not_found', 'This profile has no picture.');
    return c.body(fromBase64(data), 200, { 'content-type': 'image/jpeg', 'cache-control': 'private, max-age=31536000, immutable', 'content-security-policy': "default-src 'none'; sandbox" });
  })
  .post('/', async (c) => {
    const { userId } = c.get('user');
    const { name, color, picture } = await body(c, details, MAX_BODY);
    if (!await createProfile(c.env.DB, userId, name, color, picture)) throw new AppError('invalid_input', `There is room for ${MAX_PROFILES} profiles. Delete one first.`);
    return c.json(await listProfiles(c.env.DB, userId));
  })
  .put('/:id', async (c) => {
    const { userId } = c.get('user');
    const { name, color, picture } = await body(c, details, MAX_BODY);
    if (!await changeProfile(c.env.DB, userId, params(c, profileId).id, name, color, picture)) throw missing();
    return c.json(await listProfiles(c.env.DB, userId));
  })
  .delete('/:id', async (c) => {
    const { userId } = c.get('user');
    const { id } = params(c, profileId);
    if (id === userId) throw new AppError('invalid_input', 'The main profile holds the keys and add-ons, so it cannot be deleted.');
    if (!await deleteProfile(c.env.DB, userId, id)) throw missing();
    return c.json(await listProfiles(c.env.DB, userId));
  });
