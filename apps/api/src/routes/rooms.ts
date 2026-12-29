import { Hono } from 'hono';
import { z } from 'zod';
import { listProfiles } from '../db/profiles';
import type { AppBindings } from '../env';
import { randomToken } from '../lib/crypto';
import { AppError } from '../lib/errors';
import { body, params, query } from '../lib/validate';
import { chosenSource, roomRate, roomSeconds, roomTitle } from '../rooms/keeper';
import type { Seat } from '../rooms/room';

const code = z.object({ code: z.string().regex(/^[\w-]{12}$/) });
/** Chosen by the page, so that it keeps its place when the connection is lost for a moment. */
const member = z.string().regex(/^[\w-]{8,40}$/);
const gone = () => new AppError('not_found', 'This room is closed, or the link is incomplete.');

/** Watching together. Rooms belong to the account, so a link is of no use without the password. */
export const rooms = new Hono<AppBindings>()
  .post('/', async (c) => {
    const room = await body(c, z.object({ title: roomTitle, source: chosenSource, member, playing: z.boolean(), position: roomSeconds, rate: roomRate }));
    const name = randomToken(9);
    await c.env.ROOMS.getByName(`${c.get('user').userId}:${name}`).open(room);
    return c.json({ code: name }, 201);
  })
  .get('/:code', async (c) => {
    const room = await c.env.ROOMS.getByName(`${c.get('user').userId}:${params(c, code).code}`).look();
    if (!room) throw gone();
    return c.json(room);
  })
  .get('/:code/live', async (c) => {
    if (c.req.header('upgrade')?.toLowerCase() !== 'websocket') throw new AppError('invalid_input', 'This address is only for a live connection.');
    // Browsers cannot send headers of their own here, so who is watching stands in the address.
    const { member: id, profile } = query(c, z.object({ member, profile: z.string().max(40) }));
    const { userId, profileId } = c.get('user');
    if (profile !== profileId) throw new AppError('profile_changed', 'Somebody else is watching on this device now. Reload the page.');
    const person = (await listProfiles(c.env.DB, userId)).find((one) => one.id === profileId);
    if (!person) throw new AppError('not_found', 'That profile no longer exists.');
    const { name, color, picture } = person;
    const seat = { id, person: { profile: profileId, name, color, picture } } satisfies Pick<Seat, 'id' | 'person'>;
    return c.env.ROOMS.getByName(`${userId}:${params(c, code).code}`).fetch('https://room/live', { headers: { upgrade: 'websocket', 'x-seat': encodeURIComponent(JSON.stringify(seat)) } });
  });
