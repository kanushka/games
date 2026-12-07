# games.kanushka.com

K7 Arcade: small browser games by Kanushka Gayan. Static files, deployed by Cloudflare Pages (no build step).

- `/` — games list
- `/mirrorline/` — Mirrorline (moved from kanushka.com/flip-ball/)

## Accounts and leaderboards

Playing never needs an account; getting on a leaderboard does. One K7 Arcade account (Google sign-in via Firebase Auth, plus a unique public nickname) works across all games.

- `account/` — shared client: sign-in, nickname dialog, Turnstile, `window.kgAccount`
- `functions/api/` — Pages Functions: `config`, `me`, `players`, `scores`, `leaderboard`
- `migrations/` — D1 schema (`games`, `players`, `scores`)
- `mirrorline/board.js` — Mirrorline's game-over strip and leaderboard view

Leaderboard runs start with `POST /api/runs` (server-issued id and seed); scores must name an unused run and carry a plausible input log, so a replay check can be added on the server later. Set `scores.hidden = 1` to take a bad entry off the boards.

### Local

```bash
cp .dev.vars.example .dev.vars
npx wrangler@4 d1 migrations apply games --local
npx wrangler@4 pages dev . --port 8788
node --test tests/
```

With `DEV_AUTH=1` and no Firebase vars, sign-in asks for a dev name instead of Google (localhost only).

### Setup

Done: Firebase project `kanushka-games` (Google sign-in on, `games.kanushka.com` authorized, web app registered), D1 `games` created and migrated, Turnstile widget `games.kanushka.com` (Managed). Public Firebase IDs and the D1 binding live in `wrangler.toml`.

Secrets, set once on the Pages project (dashboard → `games` → Settings → Variables and Secrets → Production, type Secret, or the commands below):

- `FIREBASE_API_KEY` — Firebase console → Project settings → Your apps → web app config `apiKey`
- `TURNSTILE_SITE_KEY`, `TURNSTILE_SECRET` — Cloudflare → Turnstile → `games.kanushka.com` widget

```bash
npx wrangler@4 pages secret put FIREBASE_API_KEY --project-name games
```

Never set `DEV_AUTH` in production.
