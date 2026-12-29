# Development

## Layout

```
apps/api          Cloudflare Worker (Hono). All logic, secrets and outside requests.
apps/web          React app (Vite), served by Cloudflare Pages.
packages/shared   Types used by both.
tools/example-addon  A small Stremio add-on with open films, for trying things out.
tools/fixtures    Sample TMDB and Premiumize servers. Development and tests only.
scripts           Local setup, Cloudflare setup, deployment.
```

A request goes: browser → Pages → `functions/api/[[path]].ts` → service binding → API worker. The worker has no public address, so the site and API share one origin and no CORS headers are needed.

The worker starts in `src/worker.ts`, which adds the rooms (a Durable Object) to the app in `src/index.ts`. Tests load the app alone, because `cloudflare:workers` does not exist in Node.

## Commands

| Command | What it does |
| --- | --- |
| `npm run dev` | Site and API with the real services |
| `npm run dev:fixtures` | The same with sample data, in a separate local database |
| `npm run preview` | Production build on port 8788, through Pages. Needs one of the two above running. |
| `npm run check` | Type checks, tests and production build |

## Playing something

[docs/ENGINE.md](docs/ENGINE.md) describes the engine. In short:

1. `POST /api/discovery` asks every add-on in the active configuration and sends the list again as answers arrive (one JSON object per line).
2. The browser gets an encrypted reference per source, never an address. References last 12 hours.
3. `POST /api/resolution` turns the chosen reference into a media address, through a debrid service if it is a torrent. `/api/resolution/prepare` asks the service to fetch a torrent it does not have.
4. The video loads directly from its host, not through the worker. That is why its address is visible to the signed-in browser. API keys never are.

### Preferred sound language

One preference, `audioLanguage` (English at first, null for none), decides two things:

- **The source list** (`rules.ts`). This comes before any of the owner's own sorting rules. For an English title: files with only English, then files that have it next to a dub (`mixedSound`), then files that must be fetched first, then those that only name other languages (`otherLanguage`). A release that names no language counts as the original language of the title. "MULTi" and "DUAL" mean the original plus a dub, often French or Portuguese, and such a file often starts in the dub, with English in a format that browsers cannot decode. Of a foreign title they may have no English at all, so there they come after the original, except "Dual Audio" as anime releases spell it. Nothing is removed. Both marks reach the page, so the next episode and moving on after a failure stay in the right language too.
- **The player** (`languages.ts`). It starts with the first track in that language that is not a commentary. HLS streams and Safari's MP4 files are switched through the browser. Other browsers have no list of sound tracks, so when a file name mentions several languages the player looks inside, and reads the file itself if it would start in another one.

When the preferred language only exists in a format nobody here can decode, such as DTS, the file starts in another one.

### Dolby sound and MKV files

Chrome plays files with Dolby sound silently, and Safari does not open MKV files at all. `apps/web/src/player/sound.ts` looks inside a file whose name does not promise common sound. If the main track is one the browser cannot decode, or it is an MKV file in a browser without MKV, it plays the file through MediaSource:

- `connection.ts` reads the file with range requests over a single connection. Hosts answer up to ten times slower while a second one is open, so a jump takes the connection over.
- The picture is copied as it is. `fragments.ts` writes it as fragmented MP4, because the library only cuts at key frames and those can be ten seconds apart.
- Sound the browser knows is copied as it is, which in Safari includes Dolby Digital. Other sound is decoded by FFmpeg as WebAssembly (`@mediabunny/ac3`), encoded again as stereo AAC and written by `mediabunny`. Both load only when a file needs them (about 510 kB). The decoder needs `'wasm-unsafe-eval'` in the content security policy.

When a file that the player reads itself starts partway in, it jumps there first and plays only after that. Told to do both at once, Safari often freezes on the first picture. iPhones have MediaSource only as `ManagedMediaSource` (iOS 17.1 or newer), which may drop parts it already holds. The player notices that when playback waits and reads them again. Such files cannot be sent to a television with AirPlay, and Dolby Vision without normal HDR would lose its colours, so it is not offered there.

It keeps 20 seconds ahead. If a file cannot be read like this, for example because its host allows no requests from scripts, the browser gets it directly and the player says that there is no sound.

### Subtitles

The player draws subtitles itself (`subtitle-layer.tsx`), because browsers cannot restyle or move their own. `lines.ts` reads SRT, VTT and ASS and splits text into plain pieces; nothing in a subtitle is treated as HTML. `use-subtitles.ts` collects what there is, chooses, loads and times it:

- **Built-in**, from `.mkv` files (`built-in.ts`). If the player reads the file itself because of its sound, `Sieve` picks the subtitles out of the bytes passing by. If the browser reads the file, `BuiltIn` follows the file's index and fetches about 1.2 kB per line, two minutes ahead. Files whose index does not list subtitles have none on this second way. Picture-based ones (Blu-ray, DVD) are only counted.
- **In the stream** (HLS), **with the film** (files in the same torrent), **your own file**, and **add-ons**, sorted by how much the release name resembles the playing file.

`POST /api/resolution/subtitles` sends a line after each add-on that has answered, like the source search, so a slow one holds up nobody. It passes on up to 25 per language and 300 in total from each, taking every language in turn. Each answer says who was asked, how many they found and what went wrong. The Subtitles screen shows that when an add-on had nothing, with a button to look again, and an empty answer is not kept.

Most films come as MP4 without subtitles inside, so at least one good subtitle add-on is needed. The owner's setup uses Stremio's official one, `https://opensubtitles-v3.strem.io/manifest.json`. It has to be added again on a new installation, or comes along with an exported configuration. Stremio's protocol has no field for the release name: `releaseName` reads the fields of that add-on, or the id or address where others put it.

"Fix it for me" (`findDelay`) compares when lines start with the film's own subtitles, in any language, and says so if they do not fit. Without those, the viewer marks when a line is spoken and picks its words. A delay belongs to one subtitle and lasts until the player closes. The look is a preference (`subtitleStyle`) and is stored on the server.

iPhones in full screen and picture in picture show the video alone. There the lines are copied into a normal text track, in the browser's own style.

### When it is paused

After about three seconds without a touch, the controls and subtitles make way for `pause-screen.tsx`: the title's logo from TMDB, the episode and what it is about, over the dimmed picture. Any movement brings the controls back. The logo is the best-voted one in the catalogue's language, then in English. A black one is shown in white, and a title without one is written out.

### Intros and credits

`GET /catalog/segments/:type/:id` says where the recap, the intro and the credits of a file are. The times come from two open databases that viewers fill in, and neither needs a key (`services/skips.ts`):

- **TheIntroDB** (`theintrodb.org/openapi.yaml`) comes first. It takes TMDB's numbers and the length of the file, and answers with the times for that version.
- **IntroDB** (`introdb.app/docs`), the one Nuvio uses, fills in what is missing. It takes the IMDb id and numbering.

Only the title and the length are sent. Found times are kept in KV for a day, "nobody knows" for two hours, and half an answer not at all. `fit` drops what cannot be right: an intro late in the episode, credits before the last 30%, and times from a version whose length differs by more than five minutes. Films get credits only, because their "intros" are the logos of the studios.

`player/skips.ts` decides what the player does with them:

- **Skip recap, intro, outro or credits** shows for ten seconds, and after that together with the controls. The key is I. When watching together, it skips for everybody.
- Credits can only be skipped when something follows them, such as a scene. When nothing does, the card for the next episode comes up as they start. Without times it comes up 35 seconds before the end, as before.
- An episode counts as watched once its credits have started (`finished` in `PUT /library/progress`).

In full screen on an iPhone, Safari shows its own player, without any of these buttons.

### When a source fails

`usePlayback` in `watch.tsx` renews a link once, or twice if it had been playing. After that the next best source takes over (`nextBest`, at most five in a row). Failed sources stay marked in the list.

### Watching together

`POST /rooms` makes a room with a random code, and `/together/CODE` is the link to it. A room belongs to the account, so its link is of no use without the password. Each room is one Durable Object, with a WebSocket per open page.

- `packages/shared/src/room.ts`: what pages and rooms say to each other. `positionAt` turns the room's state into the place where the film is now.
- `apps/api/src/rooms/room.ts`: the rules, as plain functions. `keeper.ts` adds connections, storage and limits, and `watch-room.ts` ties that to Cloudflare. After every message the room is stored and each connection carries its own seat, because the object sleeps in between.
- `apps/web/src/player/use-room.ts`: the connection. It finds out the server's time, and connects again when the line is lost, a phone wakes up or the network changes.
- `apps/web/src/player/follow.ts`: keeps a video in step. Small gaps are closed with up to 8% more or less speed, gaps over 2 seconds with a jump. It also passes on what is done with the keys of a headset.

How it behaves:

- After a skip, a new source or a new episode, the film goes on when everybody has loaded (`step` counts these). Whoever takes longer than 25 seconds is left behind and catches up, and is not waited for again for a minute. The others can also go on at once.
- Newcomers do not stop the film. Neither does a phone in the background.
- Everybody opens the same source, each with a link of their own. A device that cannot play it says so, and the others go on. Whoever picks another source picks it for everybody.
- After a change of episode one device (`lead`) looks for the source, and the others wait for it.
- Positions, history, subtitles and volume stay with each profile. Speed is shared.
- A browser that wants a tap before it plays sound shows "Tap to start watching".
- An empty room stays open for 12 hours, which is as long as its source can be opened.

A missing or full room is refused with an ordinary answer before the connection is made. A line that closes right away may never say why.

It fits the free plan: 100,000 requests a day, of which twenty messages count as one, and a sleeping room costs nothing.

## Security

- One password for everybody, compared in constant time. Attempts are counted before the password is checked and limited to 6 per address and 40 overall in 15 minutes. A test walks through every route of the app and fails if any but the sign-in answers without a session.
- The session cookie is `HttpOnly`, `Secure`, `SameSite=Strict` and `__Host-` prefixed. Only its hash is stored.
- Requests that change something must come from the same origin.
- Service keys, add-on links, the TMDB key and playback references are encrypted with AES-GCM. Each is bound to its purpose, so one cannot stand in for another.
- Add-on addresses must be public `https` hosts. Private addresses are refused, and every redirect is checked before it is followed (`lib/public-fetch.ts`). `ALLOW_LOCAL_ADDONS` relaxes this for local development only.
- Everything that comes in from outside is checked against a schema. Logs leave out keys and query strings.
- Live connections to a room are refused without a session, from another origin, and for another profile. A connection may send 80 messages in 10 seconds, and each is checked against a schema.
- Strict headers are in `apps/web/public/_headers`. `media-src` and `connect-src` allow any `https:` host, because providers serve video from changing addresses.
- `apps/web/public/assets/404.html` must stay. Without it, Pages answers a missing file under `/assets` with `index.html`, and the headers let Cloudflare and browsers keep that answer for a year. It happened right after an upload, while the new version was still spreading. With it, a missing file is a 404 that nobody keeps. After an upload, compare the files with `?check=…` behind the address first.

## Data

The schema is in `apps/api/migrations`. Every table has a `user_id`.

### Profiles

A profile is a row in `users`. `owner` is the main one and the account; the others point to it with `account_id`, at most `MAX_PROFILES` (30) in all. `sessions.profile_id` remembers who is watching on a device, and is empty until somebody was chosen.

`c.get('user')` has two ids, and mixing them up mixes up people:

- `profileId`: lists, positions, history, recommendations and preferences.
- `userId`: the account. Connections, engine configurations, the TMDB key, its cache, references and sessions.

Only the main profile may change what is shared (`mainProfile` in `middleware/security.ts`). That guards against accidents and is no lock: everybody uses the same password and can choose any profile. Pages send `x-profile`, and `sameProfile` refuses a request made for somebody else, so a tab left open after a switch cannot write into the wrong history. Deleting a profile takes all its data along.

### Profile pictures

A picture comes from a link or a file. `POST /profiles/picture` fetches a link with the same address checks as add-ons, goes by the first bytes of the file rather than by what the host claims, and refuses SVG. The browser cuts the result to a 384 pixel JPEG (`lib/picture.ts`), and only that is stored, in `profile_pictures`. So a picture stays when its link dies, and the page never loads anything from the other site.

### Recommendations

`services/recommend.ts` is pure and has its own tests. `pickSeeds` takes the last eight titles that were finished or watched for at least a quarter (newer ones count more), four favourites and three from the watchlist. `recommend` merges TMDB's recommendations for them, puts titles that several lead to first, and leaves out everything already watched or saved. The one or two latest titles also get a row of their own, "Because you watched …".

Titles are copied into the library tables when saved, so lists and history load without TMDB. TMDB answers are cached in KV, and an old answer is used if TMDB is down.

## Extending it

- **An add-on** needs no change here. Install it by its manifest link.
- **A debrid service** is a file in `apps/api/src/services`, listed in `registry.ts`.

Services use documented APIs. Nothing here gets around sign-ins, DRM or access rules.

## Saving in the engine pages

`useSection(key)` returns `[value, save]`. `save` takes a function of the latest value, so two quick changes never overwrite each other.

## Look

One theme, taken from the owner's own sites. There is no colour setting. The tokens are at the top of `apps/web/src/index.css`.

- Mona Sans for text, set wide (`display`) for titles. Numbers come from Archivo through the `Figures` font face.
- `#181818` with white text. Red is for lines and the main button, never for words. Green, amber and light red only tell a state.
- Film pictures are rounded (`rounded-cover`, `rounded-still`). Under a cover stand the title and the year, nothing else: no rating and no type. Those are on a title's own page and on the card below.
- After 2.5 seconds on a cover, the mouse opens a bigger card over it (`components/cover-preview.tsx`): wide picture, logo, facts, description, watchlist, and `watched` for films. It is 2.4 covers wide, and reaches a little above its cover and mostly below it. It opens once its pictures have loaded, moves with the page, and closes when the mouse leaves. Touch and keyboard go straight to the title's page.
- A title's own page and the list of sources show its logo from TMDB (`components/title-logo.tsx`) instead of its name. Without one, the name is written out.
- A computer always shows six covers next to each other (`--across` in `index.css`), whatever the window's width. Touch screens show two to six.
- The featured picture runs on behind the first section and fades out there. `Backdrop` shows a light version until the sharp one has loaded.
- Everything else has square corners and thin lines. Lists share their borders (`-space-y-px`) instead of being separate cards.
- Titles rise word by word (`components/lift.tsx`), the rest arrives in one movement. `Reduce motion` and the system setting stop both.
- Messages (`lib/toast.ts`, `components/messages.tsx`) hang under the top bar, or at the top left on pages without one (`data-bar='none'`).

Sofiflix shows no files from the owner's Premiumize account. That was built and removed on request: Premiumize only opens what add-ons find. Do not bring it back.

## State of things

Watching together (28 December 2026) was checked with two people in two tabs, against the sample servers and a local film: joining, play, pause, skipping, a slow and a failing device, changing the source, episodes, leaving, lost connections, a restarted server and phone width. Both players stayed within about 0.1 seconds. It went online on 29 December 2026. Not checked yet: a signed-in room on the live site, real phones, and Premiumize with several streams at once.

Skipping intros and credits (29 December 2026) was checked in a browser with real times from both databases and sample films of the right length: intro, two sets of credits with a scene in between, the next episode, the watched mark, two tabs in a room and phone width. It went online the same day. Not checked: real files, whose times can be off by a few seconds, the signed-in live site, and a real iPhone.

The order of mixed files (MULTi, DUAL, named dubs) was changed on 29 December 2026, after a French MULTi release came first for an American series. Covered by tests; the order has not been looked at on the live site while signed in.

The site can be added to a phone's home screen (`manifest.webmanifest`). iPhones do not take SVG icons, so `apple-touch-icon.png` and the `icon-*.png` files in `apps/web/public` are the drawing of `icon.svg` as pictures. The Apple and "maskable" ones are square, because the phone rounds the corners. Change all of them together. Not tried on a real phone yet.

`npm run deploy` updates the site online, and `npm run copy:online` copies this computer's setup to it (`scripts/copy-setup.mjs` reads the local database and enters everything through the normal API, so the two encryption keys never meet). The data on this computer and the data online are separate: `preview_database_id` and `preview_id` in `wrangler.jsonc` keep the local ones where they were. The ids of the online ones, and the site's address, are in `apps/api/.cloudflare.json`, which is not committed. The scripts write `wrangler.online.jsonc` from both before anything goes online; by hand, add `--config wrangler.online.jsonc`.

Built: catalogue, library, player, the engine with all its pages, deployment scripts.

Checked in a browser with real TMDB and Premiumize keys: adding an add-on by link, installing from the marketplace, reordering, switching off, settings, removal, filters, sorting, duplicates, formats, versions, export and import, films, episodes, next episode, subtitles (built-in, from add-ons, own files, timing, look), switching source during playback, failing add-ons, and phone width.

Checked online on 24 December 2026, with free films: copying the setup, searching, opening, playing an MP4 and subtitles from add-ons.

Not checked yet:

- **Subtitles on a real iPhone or in Safari.** The text track that stands in there was only tested in Chrome.
- **CPU time per search.** The free plan allows 10 ms. Online searches with up to 11 sources all worked; one with hundreds has not been tried, and the time itself has not been measured.
- **"Fetch with Premiumize" on a real account.** Covered by simulated tests.
- **Real-Debrid and TorBox with real accounts.** AllDebrid was compared with real replies to its public demo key.
- **Playing in sample mode** (`npm run dev:fixtures`) since the engine was added. Signing in, the catalogue, the engine and the settings work there.

Each search tells the server what the browser can play (`apps/web/src/lib/formats.ts`), and `lib/playability.ts` judges every file by that.

Known limits: DTS and TrueHD have no sound anywhere. Converted Dolby sound is stereo. Its conversion was only tested in Chrome. MKV in Safari was tested in Safari's engine on a Mac with `MediaSource` removed, as on an iPhone, not on a real iPhone. Real-Debrid and AllDebrid cannot say in advance what they have ready.
