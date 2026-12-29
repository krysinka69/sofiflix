import type { SessionInfo } from '@sofiflix/shared';
import { Hono } from 'hono';
import { z } from 'zod';
import { chooseProfile, listProfiles } from '../db/profiles';
import type { AppBindings } from '../env';
import { admitLogin, createSession, deleteAllSessions, deleteSession, findSession, forgiveLogin } from '../db/sessions';
import { secretsMatch, sha256 } from '../lib/crypto';
import { AppError } from '../lib/errors';
import { body } from '../lib/validate';
import { clearSessionCookie, clientKey, readSessionCookie, requireSession, writeSessionCookie } from '../middleware/security';

const MIN_PASSWORD = 10;
const isConfigured = (password: string | undefined): password is string => (password?.length ?? 0) >= MIN_PASSWORD;

export const session = new Hono<AppBindings>()
  .get('/', async (c) => {
    const token = readSessionCookie(c);
    const found = token ? await findSession(c.env.DB, await sha256(token)) : null;
    return c.json({
      authenticated: !!found, configured: isConfigured(c.env.OWNER_PASSWORD), profile: found?.profile_id ?? null, profiles: found ? await listProfiles(c.env.DB, found.user_id) : [],
    } satisfies SessionInfo);
  })
  .post('/', async (c) => {
    const { password } = await body(c, z.object({ password: z.string().min(1).max(200) }));
    if (!isConfigured(c.env.OWNER_PASSWORD)) {
      throw new AppError('not_configured', `Set the OWNER_PASSWORD secret first, with at least ${MIN_PASSWORD} characters.`);
    }
    const key = await clientKey(c);
    if (!(await admitLogin(c.env.DB, key))) throw new AppError('rate_limited', 'Too many attempts. Try again in 15 minutes.');
    if (!(await secretsMatch(password, c.env.OWNER_PASSWORD))) throw new AppError('forbidden', 'That password is not right.');
    await forgiveLogin(c.env.DB, key);
    writeSessionCookie(c, await createSession(c.env.DB, 'owner'));
    return c.json({ authenticated: true, configured: true, profile: null, profiles: await listProfiles(c.env.DB, 'owner') } satisfies SessionInfo);
  })
  .put('/profile', requireSession, async (c) => {
    const { id } = await body(c, z.object({ id: z.string().min(1).max(40) }));
    const { userId } = c.get('user');
    if (!await chooseProfile(c.env.DB, userId, c.get('sessionHash'), id)) throw new AppError('not_found', 'That profile no longer exists.');
    return c.json({ authenticated: true, configured: true, profile: id, profiles: await listProfiles(c.env.DB, userId) } satisfies SessionInfo);
  })
  .delete('/', requireSession, async (c) => {
    if (c.req.query('everywhere') === '1') await deleteAllSessions(c.env.DB, c.get('user').userId);
    else await deleteSession(c.env.DB, c.get('sessionHash'));
    clearSessionCookie(c);
    return c.body(null, 204);
  });
