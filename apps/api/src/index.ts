import type { ApiErrorBody } from '@sofiflix/shared';
import { Hono } from 'hono';
import { secureHeaders } from 'hono/secure-headers';
import type { ContentfulStatusCode } from 'hono/utils/http-status';
import type { AppBindings } from './env';
import { AppError, isAppError } from './lib/errors';
import { logError } from './lib/log';
import { mainProfile, originGuard, requireSession, sameProfile } from './middleware/security';
import { catalog } from './routes/catalog';
import { discovery } from './routes/discovery';
import { engine } from './routes/engine';
import { library } from './routes/library';
import { profiles } from './routes/profiles';
import { resolution } from './routes/resolution';
import { rooms } from './routes/rooms';
import { session } from './routes/session';
import { settings } from './routes/settings';

const app = new Hono<AppBindings>().basePath('/api');

app.onError((error, c) => {
  const known = isAppError(error) ? error : new AppError('internal', 'Something went wrong on the server.');
  if (!isAppError(error)) logError('unhandled', error, { path: c.req.path });
  return c.json({ error: { code: known.code, message: known.message } } satisfies ApiErrorBody, known.status as ContentfulStatusCode);
});
app.notFound((c) => c.json({ error: { code: 'not_found', message: 'There is nothing at this address.' } } satisfies ApiErrorBody, 404));

const withHeaders = secureHeaders({ crossOriginResourcePolicy: 'same-origin', referrerPolicy: 'no-referrer', xFrameOptions: 'DENY' });
// The answer that opens a live connection is passed on untouched.
app.use((c, next) => (c.req.header('upgrade') ? next() : withHeaders(c, next)));
app.use(originGuard);

// Open to anyone: whether you are signed in, and signing in.
app.route('/session', session);

// Everything below needs a session.
app.use(requireSession);
app.route('/profiles', profiles);
// And everything from here on belongs to whoever is watching.
app.use(sameProfile);
app.route('/catalog', catalog);
app.route('/library', library);
app.route('/settings', settings);
// The list of sources shows what is connected, so everybody may read that much.
app.use('/engine/*', (c, next) => (c.req.method === 'GET' && c.req.path === '/api/engine' ? next() : mainProfile(c, next)));
app.route('/engine', engine);
app.route('/discovery', discovery);
app.route('/resolution', resolution);
app.route('/rooms', rooms);

export default app;
