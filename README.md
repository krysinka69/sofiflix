# Sofiflix

A private site for finding films and TV shows, and playing them from the add-ons and debrid services you choose. It runs on Cloudflare's free plan, on your own domain.

![The home page, with the sample catalogue](docs/home.jpg)

## What it does

- Titles, artwork and episodes come from [TMDB](https://www.themoviedb.org).
- Sources come from Stremio-compatible add-ons. Install them from the marketplace or by manifest link, under **Engine**.
- Premiumize, Real-Debrid, AllDebrid and TorBox can open the torrents that add-ons find.
- Filters, sorting, duplicates and the text of each source are yours to set, in as many configurations as you like.
- Up to 30 profiles, each with their own picture, watchlist, favourites, history, positions, recommendations and settings, stored in your own database.
- **Skip intro and outro**: buttons for the recap, the intro and the credits, with times from the open databases TheIntroDB and IntroDB. Not every episode has them.
- **Watch together**: send a link from the player, and play, pause and skip happen for everybody. Each person streams their own copy, so the debrid service counts it once per person.
- **Plays more than a browser does by itself**: MKV files in Safari and Dolby sound in Chrome are converted on the way, inside the browser.
- Subtitles from the file, from add-ons or from your own disk, with timing and look.

It is made for one household with one password. Add-ons, filters and keys are shared, and only the main profile changes them. It comes with no add-ons, no films and no keys.

![The engine, where add-ons, services and rules are set](docs/engine.jpg)

## How it is built

TypeScript throughout: React, Vite, Tailwind and TanStack Query for the site, and a Cloudflare Worker with Hono for the API, with D1 for data, KV as a cache and a Durable Object for each room of people watching together.

- Keys are stored encrypted and are never sent back to the browser. Add-ons and services are asked by the Worker, which checks addresses first. Only the film itself goes straight from its host to the browser.
- Over 360 automated tests cover the engine, the API, sign-in and the player.
- [DEVELOPMENT.md](DEVELOPMENT.md) explains the decisions.

## Try it on your computer

You need Node.js 22 or newer.

```bash
npm install
npm run setup:local
npm run dev:fixtures
```

Open <http://127.0.0.1:5173>. The sign-in password is `OWNER_PASSWORD` in `apps/api/.dev.vars`.

`dev:fixtures` is sample mode. It shows a small built-in catalogue and a pretend Premiumize account (connect it with the key `sample-key-123`), and keeps its data apart from the real one.

To use the real services, stop it and run:

```bash
npm run dev
```

Then add your keys in the app:

| Key | Where to get it | Where to enter it |
| --- | --- | --- |
| TMDB API Read Access Token (free) | [TMDB, API settings](https://www.themoviedb.org/settings/api) | Settings, Catalogue |
| Premiumize API key, or another service's | [Premiumize, Account](https://www.premiumize.me/account) | Engine, Services |

## Put it online

You need a Cloudflare account. Sign in, then run the setup:

```bash
npx wrangler login
npm run setup:cloudflare
```

The setup creates the database and cache, keeps their ids in `apps/api/.cloudflare.json` (never committed), asks you to choose a password (at least 10 characters), generates the encryption key, and publishes the site. If it stops halfway, run it again: it skips what is done.

Later versions go online with:

```bash
npm run deploy
```

This runs every check first and stops if one fails.

### Take your setup with you

The online Sofiflix starts empty. This copies what you set up on this computer: the TMDB key, service keys, add-ons, filters, sorting and preferences. What you watched stays where it is.

```bash
npm run copy:online -- https://movies.example.com
```

To leave out the address, add it to `apps/api/.cloudflare.json` as `"site"`.

It signs in with the password in `apps/api/.dev.vars`, or asks for the online one if that is different. Add `--check` to only see what it would copy.

### Use your own domain

1. In the Cloudflare dashboard open **Workers & Pages**, then **sofiflix**, then **Custom domains**.
2. Add an address such as `movies.example.com`.
3. If the domain's DNS is at Cloudflare, that is all. If it is somewhere else, add a CNAME record there from `movies` to the project's `pages.dev` address.

## Settings on the server

Secrets are set with `npm exec -w @sofiflix/api -- wrangler secret put NAME`. Locally they live in `apps/api/.dev.vars`, which is never committed.

| Name | Kind | What it does |
| --- | --- | --- |
| `OWNER_PASSWORD` | secret, required | The sign-in password. Below 10 characters nobody can sign in. |
| `ENCRYPTION_KEY` | secret, required | 32 random bytes in base64. Encrypts the stored keys. It also encrypts add-on links. If you replace it, enter your keys and add your add-ons again. |
| `TMDB_ACCESS_TOKEN` | secret, optional | Used when no TMDB key is entered in Settings. |
| `ALLOW_LOCAL_ADDONS` | `.dev.vars` only | `true` accepts add-ons running on this computer. Never set it online. |
| `ALLOWED_ORIGINS` | `wrangler.jsonc` | Other sites that may call the API. Leave it empty online. |

## What plays in a browser

Chrome plays MP4 and MKV files, with H.264, HEVC (on most computers) or AV1 video. Safari does not open MKV files by itself, so there the player repackages them while they play. On an iPhone that needs iOS 17.1 or newer.

Chrome cannot decode Dolby sound, so the player converts it during playback. Nothing has to be installed. No browser decodes DTS or TrueHD, and the player cannot convert those either: such files play without sound unless they also have a second track. Sofiflix says so in the list and puts files that work fully first. The same goes for Dolby Vision files without normal HDR inside, which Chrome shows in wrong colours.

When a source does not open, breaks off or delivers nothing for 30 seconds, the player goes on with the next best one at the same moment of the film. It tries up to five in a row. To skip the list altogether, turn on "Start the best source" in the settings.

If Premiumize has prepared a browser version of a video, Sofiflix uses that one.

## More

- [DEVELOPMENT.md](DEVELOPMENT.md): how it is built, decisions and progress.
- [docs/ENGINE.md](docs/ENGINE.md): how sources are found, filtered and sorted.
- [docs/PROVIDERS.md](docs/PROVIDERS.md): writing an add-on, for example for a media server you run.

This product uses the TMDB API but is not endorsed or certified by TMDB. Only play files you have the right to use.
