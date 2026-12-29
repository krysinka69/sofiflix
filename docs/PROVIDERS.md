# Writing an add-on

Sofiflix uses the Stremio add-on protocol, so anything that speaks it can be installed by its manifest link under **Engine, Add-ons**. Nothing in Sofiflix has to change. The protocol is documented in the [Stremio add-on SDK](https://github.com/Stremio/stremio-addon-sdk/tree/master/docs).

`tools/example-addon/server.mjs` is a small working example. Start it with `npm run example-addon`, then add `http://127.0.0.1:7010/demo/manifest.json`. Local add-ons need `ALLOW_LOCAL_ADDONS=true` in `apps/api/.dev.vars`.

## What Sofiflix asks for

| Address | When |
| --- | --- |
| `/manifest.json` | When you add or check the add-on |
| `/stream/movie/{imdb}.json` | When you play a film |
| `/stream/series/{imdb}:{season}:{episode}.json` | When you play an episode |
| `/subtitles/{type}/{id}.json` | If the manifest lists subtitles |

An add-on is only asked about the types and ID prefixes in its manifest.

## Rules for an online add-on

- The address must be public `https`. Private addresses are refused, also after a redirect.
- Answer within the time limit set in the engine. A late add-on is reported and the others still show.
- `url` should lead to the video itself or an HLS playlist, not to a web page.
- Support range requests, otherwise skipping ahead does not work.
- HLS playlists and segments need `Access-Control-Allow-Origin` for your site. Plain files do not.
