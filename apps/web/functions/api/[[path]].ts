interface Env {
  API: Fetcher;
}

/** The API worker has no public address. This is the only way in, on the site's own origin. */
export const onRequest: PagesFunction<Env> = ({ request, env }) => env.API.fetch(request);
