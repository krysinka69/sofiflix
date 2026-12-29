# Streaming engine

Sofiflix's engine asks every add-on you installed for a film or episode, turns the answers into one format, and applies your rules. It follows the ideas of [AIOStreams](https://github.com/Viren070/AIOStreams). No code was copied: AIOStreams is AGPL, so only its public behaviour and settings were studied.

## What was there before

| Part | Decision |
| --- | --- |
| Four fixed kinds of provider (Premiumize, Stremio add-on, Internet Archive, own server) | Replaced by add-ons and services |
| Own-server protocol, invented for Sofiflix | Removed. The Stremio protocol does the same job. |
| Stremio protocol client, episode numbering, file name parser, safe fetching, encryption | Kept and extended |
| Fixed ranking, merging and "highest quality" rules in `discovery/` | Replaced by settings |
| Premiumize client, transfers | Kept. The engine sees Premiumize as one service of four. |
| Browser for the owner's own Premiumize files, and the built-in Internet Archive | Removed on request. No add-on is built in. |
| Encrypted source references, player, library, TMDB | Kept |

## Five separate jobs

1. **Add-on discovery** (`addons/`): read manifests and directories, install, configure.
2. **Aggregation** (`engine/`): ask, normalise, deduplicate, filter, sort, limit, format.
3. **Services** (`services/`): Premiumize, Real-Debrid, AllDebrid, TorBox. Say what is ready, open a torrent, fetch one.
4. **Resolution** (`resolution/`): turn the one source you chose into a media address.
5. **Playback** (`apps/web/src/player`): play that address.

A service never searches, and an add-on never needs to know which services you have.

## The pipeline

1. TMDB id → IMDb and TVDB ids, plus the episode numbering that goes with them.
2. Load the active configuration.
3. Ask every add-on that covers the type and id, at the same time, each with its own time limit. A failure becomes a line in the report.
4. Normalise each stream: from its fields, its file name, then its description.
5. Make one offer per torrent and connected service, and ask services what they have ready.
6. Drop offers by add-on, service and availability. This comes before merging, so a kept entry never depends on something you excluded.
7. Merge duplicates.
8. Filter by what the file is. Links that open a streaming site have no file, so only excluded words and patterns apply to them.
9. Score, sort, apply limits.
10. Format, and send the list. Steps 5 to 10 run again as slower add-ons answer.

## Marketplace

Nothing about specific add-ons is written into Sofiflix. The marketplace reads **directories**: a list of add-ons as JSON, or an add-on with the standard `addon_catalog` resource. Stremio's public directories are there from the start and you can add others. An add-on that is in no directory can be added by its link.

An add-on's settings come from its manifest. If it lists its options (`config`), Sofiflix shows a form. If it only has its own `/configure` page, you finish there and paste the link.

## Storage

D1 holds everything. `engine_configs` has the configurations and `engine_versions` earlier copies of them. Neither contains a key or an add-on link. Those are encrypted in `providers`, and configurations refer to them by id. Exports leave them out.

KV only caches directories.

## Cloudflare limits, and what follows from them

From [Cloudflare's documentation](https://developers.cloudflare.com/workers/platform/limits/):

| Limit | Free | Paid | What the engine does |
| --- | --- | --- | --- |
| Requests waiting for an answer at once | 6 | 6 | Asks five add-ons at a time and keeps one connection for services. An add-on's time limit starts when it is asked. |
| Outside requests per search | 50 | 10,000 | Asks a service about each torrent once, 100 at a time. |
| CPU time per search | 10 ms | 30 s | Groups answers that arrive together, and limits how much is read per add-on. |
| Memory | 128 MB | 128 MB | Caps the size of every answer. |

Nothing here needs Docker or a server of your own. Two things a Worker cannot do:

- **Run add-ons.** Add-ons are separate websites that Sofiflix asks. The Stremio protocol is the interface, so one you host yourself is added like any other.
- **Convert video.** The browser plays the file as it is, or the version a service prepared. Files it cannot play can be opened in VLC.
