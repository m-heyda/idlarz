# Idle Realm

An idle / incremental territory game. Start with a castle on an unbounded map, buy adjacent tiles that turn into biomes (forest, plains, hills, swamp, tundra, lake, coast), then right-click any explored tile to build on it, grow your income, upgrade the castle (levels 1-10, timed builds), raise farm animals, trade with the merchant, fight the rats (and the Rat King) that wander onto your land, collect and equip gear, level up and spend stat points. Once the castle is strong enough you can **Rebirth** for permanent Ember bonuses.

The game is played with an account. The server places the monsters and chests, runs every fight (a click on a monster starts it; the server then swings both ways on its own, and auto-battle unlocks after the first rebirth), rolls chests and kills, and pays time away. Progress is saved automatically in the browser (localStorage) and in the account, and can be exported and imported as one line of text.

Live: https://idler-rose.vercel.app/

## Tech stack

- **Next.js 15.5** (App Router) · **React 19** · **TypeScript 5.9**
- **Tailwind CSS 4** · `clsx` + `tailwind-merge`
- **Zustand 5** with `persist` into localStorage as one line of text (Settings → Save & backup: export / import)
- **Supabase** for accounts, cloud saves and the server ledger (only the `/api/*` route handlers talk to it)

## Getting started

```bash
npm install
npm run dev      # http://localhost:3000 (dev build shows a cheat/debug panel bottom-left)
#                 # http://localhost:3000/map-lab: art playground, no login or Supabase needed (see `@category Architecture` JSDoc)
npm run build
npm run lint
npm test         # node:test over tests/**/*.test.ts
npm run e2e      # browser smoke test with the test account; you sign in by hand (`@category Ops` JSDoc)
```

## Accounts and server setup (Supabase)

The game sits behind email/password login and **cannot be played without a working server**. The one exception is the **guest game** (`/guest`, the landing's "Play as guest" button): the real game against a local copy of the server engine, saved in the browser only, never ranked and never calling the server (`src/lib/guest`). The browser never talks to Supabase: the `/api/auth/*` route handlers do, with HttpOnly cookies. The account holds the character name and hero (`profiles`), a verified copy of the save (`player_saves`) and the ledger that decides spawns, fights, rewards and gems (`player_ledger`).

1. Supabase → Authentication → Providers: Email on, **Confirm email off**.
2. Database: on a **fresh** project run [`supabase/schema.sql`](supabase/schema.sql) in the SQL editor (profiles, cloud save and ledger tables, access rules, the atomic save function). A project with an older version runs the files in [`supabase/migrations/`](supabase/migrations) instead, **in this order**: `autosave_history_by_time.sql`, `offline_ledger.sql`, `combat_ledger.sql`, `inventory_ledger.sql`, and before deploying the code that needs them.
3. Pull the Vercel Development variables using the steps below, or copy `.env.example` to `.env.local` and fill in the variables manually. Configure the same variables on Vercel as server-side env vars (no `NEXT_PUBLIC_`).
4. Restart `npm run dev`. On localhost every browser key the game writes carries a `.dev` suffix (`src/lib/storageScope.ts`), so a dev session starts from a fresh local game and never touches a save of the real site; the account (cloud) save is the same wherever you sign in.

| Variable | Needed for | If missing |
| --- | --- | --- |
| `SUPABASE_URL`, `SUPABASE_ANON_KEY` (publishable key) | login and every route | the game shows the "accounts unavailable" screen with a retry button |
| `SUPABASE_SERVICE_ROLE_KEY` (secret key) | the ledger and cloud saves (`/api/save`, `/api/offline`, `/api/spawn`, `/api/chest`, `/api/fight`) | those routes answer 503: nothing spawns, no fight starts, nothing reaches the account |
| `LOOT_SECRET` (16+ characters, its own value for every deployment; generate one, never reuse a committed one) | sealing spawns, chests and fights | `/api/offline`, `/api/spawn`, `/api/chest` and `/api/fight` answer 503 `not_configured`; the game loads, but nothing spawns and the offline claim times out after 6 s |

See the `@category Saves & Server` JSDoc (`grep -rn "@category Saves" src`).

### Sync local development variables from Vercel

With the [Vercel CLI](https://vercel.com/docs/cli) installed, run these from the checkout where you will run `npm run dev`:

```bash
vercel login
vercel link
npm run env:pull
npm run dev
```

During `vercel link`, select the existing Vercel project connected to `m-heyda/idlarz`. The link is per checkout and is stored in the ignored `.vercel/` directory. `npm run env:pull` downloads the project's **Development** variables to the ignored `.env.development.local`, which Next.js gives precedence over `.env.local` in dev mode. Rerun the pull and restart the server after changing the variables in Vercel.

Make sure Development has the full set of required variables listed above for the same development backend. Use that backend for account and cloud-save testing. Keep local credentials in ignored env files.

## Documentation

The code is the documentation: how the game works (formulas, rules, the server's guarantees, operator guides) is written as **JSDoc next to the functions that implement it**, and is found with `grep -rn "@category" src` (`@category Economy/Tiles`, `Combat`, `Loot`, `Saves & Server`, ...). There is no generated copy. The plans for what is not built are
in [`docs/plan/`](docs/plan/ROADMAP.md) (ROADMAP, RELEASE-PLAN). See [`docs/README.md`](docs/README.md).

Pixel art is made in Sprite Fusion and committed; the terrain is built by `python scripts/pixel/terrain_build.py` (style rules in `scripts/pixel/reference/STYLE.md`).

Measured tables and pacing numbers in `docs/generated/` come from the real config. After tuning balance run `npm run docs:gen` (it runs `report`, `sim`, `catalog-report`, `fight-sim -- --md` and `loot-sim -- --md`) and commit the diff.
