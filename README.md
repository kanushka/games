# games.kanushka.com

Small browser games by Kanushka Gayan. Static files, deployed by Cloudflare Pages (no build step).

- `/` — games list
- `/mirrorline/` — Mirrorline (moved from kanushka.com/flip-ball/)

## Accounts and leaderboards

Playing never needs an account; getting on a leaderboard does. One Kanushka Games account (Google sign-in via Firebase Auth, plus a unique public nickname) works across all games.

- `account/` — shared client: sign-in, nickname dialog, Turnstile, `window.kgAccount`
- `functions/api/` — Pages Functions: `config`, `me`, `players`, `scores`, `leaderboard`
- `migrations/` — D1 schema (`games`, `players`, `scores`)
- `mirrorline/board.js` — Mirrorline's game-over strip and leaderboard view

Scores store the run seed and an input log, so a replay check can be added on the server later.

### Local

```bash
cp .dev.vars.example .dev.vars
npx wrangler@4 d1 migrations apply games --local
npx wrangler@4 pages dev . --port 8788
node --test tests/
```

With `DEV_AUTH=1` and no Firebase vars, sign-in asks for a dev name instead of Google (localhost only).

### Setup

Firebase console:

1. Create a project (Analytics not needed).
2. Authentication → Sign-in method → Google → Enable, pick a support email, Save.
3. Authentication → Settings → Authorized domains → add `games.kanushka.com` (`localhost` is there already).
4. Project settings → General → Your apps → add a Web app (no Hosting). Note `apiKey`, `authDomain`, `projectId`, `appId`.

Cloudflare:

1. `npx wrangler@4 d1 create games`, then put the printed `database_id` in `wrangler.toml`.
2. `npx wrangler@4 d1 migrations apply games --remote`
3. Turnstile → Add widget: hostname `games.kanushka.com`, mode Invisible. Note the site key and secret key.
4. Pages project `games` → Settings → Variables and Secrets (Production), all as Secret type: `FIREBASE_PROJECT_ID`, `FIREBASE_API_KEY`, `FIREBASE_AUTH_DOMAIN`, `FIREBASE_APP_ID`, `TURNSTILE_SITE_KEY`, `TURNSTILE_SECRET`. Never set `DEV_AUTH` there.

The D1 binding comes from `wrangler.toml`, so there is no binding to add in the dashboard.
