# Custom Nuzlocke Tracker

A web app to track a custom Pokémon Nuzlocke — solo or as a two-player **Soullink** — with live sync between both players. A **session** holds **routes** and one or more **runs (attempts)**; each run records the **encounter(s)** on each route: Pokémon (name + sprite from [PokeAPI](https://pokeapi.co/)), a **nickname**, and a **status**.

## Access model

- **Log in with Discord** to own sessions — your list of sessions is private to you.
- Or open a session via its **share link** (`/s/<share-id>`): anyone with the link can view *and* edit it (collaborative, e.g. a Soullink partner).
- **Guests** (not logged in) can create sessions too; they're reachable only by their share link and are auto-deleted after a year without access.

## Stack

Bun + `@libsql/client` + `Bun.serve` (HTTP + WebSocket), with a dependency-free vanilla-JS SPA. The client is authored as ES modules in `src/client/` and bundled to a single minified `public/app.js` by Bun's bundler (`bun run build`); the server hashes that bundle and `styles.css` and stamps `?v=<hash>` on their references for cache-busting. Login is Discord OAuth via a stateless signed cookie.

## Run

```sh
bun install      # first time only (pulls bun-types)
bun run dev      # builds the client bundle, then serves with --watch
# or
bun run build    # produce public/app.js (generated; not committed)
bun run start
```

`public/app.js` is generated from `src/client/`, so run `bun run build` once after cloning (`bun run dev` does it for you). For client-side iteration, `bun run build:client` rebuilds the bundle on save.

The server binds `0.0.0.0` and serves three pages: `/login`, `/sessions` (your sessions), and `/s/<share-id>` (a full-page session view). Discord login needs env vars (below); guest sessions work without them.

## Features

- **Sessions & runs** — a session holds the routes; within it you keep multiple **runs (attempts)**, switched with a run-number select. **"+ New run"** copies the current routes + level caps with **empty encounters** and stays on the page.
- **Routes** — free-text names you add as you play (e.g. `Route 1`, `Viridian Forest`); drag the grip handle to reorder.
- **Encounters** — pick a Pokémon (sprite-thumbnail dropdown backed by the full PokéAPI list, cached in `localStorage`), give it a **nickname**, set a **status** (`Alive` / `Boxed` / `Fainted` / `Missed`; defaults to *Alive* on capture). Per encounter: an **info** modal (base stat total + ability effects) and an **evolve** button.
- **Soullink mode** — two encounters per route, one per player. Status is linked: if one side **faints** or is **missed**, the partner's becomes **"Bro failed"**; if one is **boxed**, the partner is boxed too, and setting one back to **alive** takes a boxed partner out of the box with it. Otherwise *alive* stays independent.
- **Level caps**, a per-generation **type chart**, and a **type-matchup** calculator (rom-hack typings supported).
- **Live sync** — everyone viewing a session connects over WebSocket; any change appears for the others instantly (green dot = connected).
- **Dupes clause** — warns if a Pokémon's evolution line is already an encounter elsewhere in the run.
- **Light and dark themes** — follows the system setting; the sun/moon button in the top bar overrides it.
- Sprites and names are stored in the DB, so saved runs render even if PokeAPI is offline later.

## Data

Uses **libSQL** (`@libsql/client`) — SQLite-compatible. Two modes, chosen by env:

- **Local (default):** a SQLite file at `data/nuzlocke.db` (override with `NUZLOCKE_DB`).
- **Hosted:** set `TURSO_DATABASE_URL` (and `TURSO_AUTH_TOKEN`) to use a [Turso](https://turso.tech) database instead, for hosts without a persistent disk.

Schema: `users` own `sessions`; a session has `runs` (attempts); each run has `routes` → `encounters` (one per slot; soullink uses slots 0 and 1) + `level_caps`. Tables auto-create on first run. Ownerless (guest) sessions are pruned after a year without access.

## Deploy

Docker Compose on a VPS, behind toon-household's Caddy: see [docs/deployment.md](docs/deployment.md). Every push to `main` builds and publishes the image `ghcr.io/toonvish/nutzelock-tracker`.

| Var | Value |
|---|---|
| `SESSION_SECRET` | Long random string that signs the login cookies. Required once Discord login is configured. |
| `DISCORD_CLIENT_ID` / `DISCORD_CLIENT_SECRET` | From <https://discord.com/developers/applications> → OAuth2, with the redirect URL `https://<hostname>/auth/discord/callback` (and `http://localhost:3001/auth/discord/callback` for local dev). Empty = guest sessions only. |
| `DISCORD_REDIRECT_URI` | Optional; otherwise derived from the request's host. |
| `TRUST_PROXY` | `1` behind a proxy that sets `X-Forwarded-For`; used for the limit on new guest sessions (30 per hour and address). |
| `PORT`, `NUZLOCKE_DB` | Default to `3001` and `data/nuzlocke.db`. |

## Build a single binary

```sh
bun run build:win        # dist/nuzlocke-win.exe
bun run build:linux-x64
bun run build:pi
```
