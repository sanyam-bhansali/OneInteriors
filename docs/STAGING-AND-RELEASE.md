# Staging and release

Owner, 3 Dec 2026: *"Staging environment chahiye"* — every change goes to
staging first and only then to production, and a set of basic scenarios runs
before anything reaches production and says exactly which functionality the
last change broke, so the error reaches us and not the studios and clients.
Nothing is tested on production.

This is the standard way of shipping from now on.

---

## The flow

```
 claude/<work> branch ──PR──▶ staging ──"Release" PR──▶ main
                         │               │                │
          CI: Typecheck, test, build     │                │
          CI: Pre-production scenarios   │                │
                                         ▼                ▼
                    staging-studio.oneinteriors.in   studio.oneinteriors.in
                    (staging database, fake data)    (production)
```

1. **Work branch → `staging`.** Every PR targets `staging`, not `main`. Two
   checks run on it and both must be green before it can merge:
   - **Typecheck, test, build** (as today: ~4,700 unit tests).
   - **Pre-production scenarios** (new): the real app, built the way Vercel
     builds it, clicked through in a browser against a throwaway database.
     If one fails, the run's summary page lists, in words,
     `BROKEN  Leads › Pool: search by society finds the lead` with the reason
     and a screenshot.
2. **Merging into `staging`** deploys to `staging-studio.oneinteriors.in`
   (Vercel, the staging Supabase project, made-up data only). Look at the
   change there yourself: sign in with a staging login and click it through.
   Migrations go to the staging database first (below), so a migration
   mistake breaks staging, not production.
3. **Release: `staging` → `main`.** Open a PR from `staging` into `main`
   ("Release 3 Dec"). The same two checks run again on exactly what will ship.
   Run the migrations on production (as today, from the prod-migrate worktree),
   then merge. Merging to `main` is what deploys production.

Hotfix when production is down: branch from `main`, PR into `main` (both
checks still required), then merge `main` back into `staging` so the two do
not drift.

### Migrations, in order

| When | Where | Command (PowerShell, from the prod-migrate worktree at the right branch) |
|---|---|---|
| Before merging a PR into `staging` | staging DB | `powershell -ExecutionPolicy Bypass -File C:\Sanyam\OneInteriors\scripts\with-env.ps1 -Staging npx prisma migrate deploy` |
| Before merging the release PR into `main` | production DB | `powershell -ExecutionPolicy Bypass -File C:\Sanyam\OneInteriors\scripts\with-env.ps1 npx prisma migrate deploy` |

`with-env.ps1 -Staging` loads `.env.staging.local` instead of `.env.local`
(owner step 4 below). The scenarios already apply every migration to their own
throwaway database on every run, so a migration that does not apply at all
fails there first.

---

## The pre-production scenarios

What they are: Playwright tests in `e2e/scenarios/`, one file per area, each
test named for the functionality it proves (`Pool: search by society finds the
lead`). The full list, and what each one checks, is in `e2e/README.md`.

What they run against: a Postgres that lives in memory on 127.0.0.1 for the
length of the run (PGlite), with **every migration applied** and a made-up
studio seeded (`e2e/seed/world.ts`: "E2E Interiors", its team with test
passwords, a society, leads, a quotation, a project). Never the staging or the
production database, and the app under test gets no real keys: no email, SMS,
WhatsApp, Meta, Razorpay or Supabase storage call can leave the machine.

### Run them on your laptop

From a **worktree** (not the main `C:\Sanyam\OneInteriors` folder: its
`.env.local` holds production keys, and the runner refuses to start next to
any `.env` file):

```powershell
cd C:\Sanyam\OneInteriors\.claude\worktrees\<name>
```

```powershell
npm ci
```

```powershell
npx playwright install chromium
```

```powershell
npm run e2e
```

About 6–10 minutes: build ~3, scenarios ~4. At the end it prints either
`✓ All N scenarios work.` or the `BROKEN` list.

| You want | Command |
|---|---|
| Only some scenarios | `npm run e2e -- -g "Pool"` |
| Watch the browser click | `npm run e2e -- --headed` |
| Skip the build (code unchanged since the last run) | `npm run e2e -- --skip-build` |
| No build at all (dev server; slower pages) | `npm run e2e -- --dev` |
| Open the last report (screenshots, step-by-step trace) | `npm run e2e:report` |

### Adding a scenario

When a PR adds or changes a functionality, it adds or changes its scenario in
the same PR. Name it the way the failure should read: area in the `describe`,
the functionality in the test title. Use the logins and records in
`e2e/support/world.ts` rather than inventing new ones; add to
`e2e/seed/world.ts` if a scenario needs something the world does not have.

---

## Owner setup (one time)

These need your accounts, money or secrets, so they are yours. Nothing here
needs a key typed into chat or into a file in the repo.

### 1. Stop preview deployments from using the production database — first

Today, on Vercel, `DATABASE_URL`, `SESSION_SECRET`, `REDIS_URL`, the WhatsApp,
Razorpay, escrow, KYC and S3 keys, and `ANTHROPIC_API_KEY` are set for
**Production and Preview**. Every branch pushed to GitHub gets a preview
deployment, so every preview today reads and writes the **production
database** with production keys.

Vercel → project **one-interiors** → Settings → Environment Variables. For
each of those variables: ⋯ → **Edit** → untick **Preview** → Save. (Keep
Production ticked.) Step 3 then gives Preview its own staging values.

### 2. Create the staging Supabase project

Supabase dashboard → **New project**:

- Organization: the one that holds production.
- Name: `one-interiors-staging`.
- Database password: **Generate a password**, then save it in your password
  manager (it is shown once).
- Region: **South Asia (Mumbai)** — same as production.
- Plan: Free is enough (no real users; it pauses after a week idle — Restore
  it from the dashboard when that happens).

When it is ready:

1. Project Settings → **Database** → Connection string:
   - **Transaction pooler** (port 6543) → this is staging `DATABASE_URL`; add
     `?pgbouncer=true&connection_limit=1` at the end.
   - **Session pooler** (port 5432) → this is staging `DIRECT_URL`.
2. Project Settings → **API Keys**: note the project URL, the publishable key
   and the secret key (for Vercel only, step 3).
3. Storage → **New bucket** for each bucket production has (same names, all
   **private**): look at production's Storage page for the list (today
   `floor-plans`, `lead-files`, and the studio, portfolio, archive and
   document buckets). Give `lead-files` the same 50 MB limit as production.

### 3. Vercel: the staging deployment

Vercel → **one-interiors** → Settings.

**a. Domain.** Domains → **Add** → `staging-studio.oneinteriors.in` → in the
dialog choose **Preview** and **Git branch: `staging`** → Add. Vercel shows a
DNS record (a `CNAME` to `cname.vercel-dns.com` usually); add it at your DNS
provider (wherever `studio.oneinteriors.in` is set up), name `staging-studio`.

**b. Environment variables**, each with **Environment: Preview** and **Git
branch: `staging`** (the "Preview (staging)" scope), values from step 2 unless
said:

| Variable | Value |
|---|---|
| `DATABASE_URL` | staging transaction pooler string (step 2.1) |
| `DIRECT_URL` | staging session pooler string |
| `SESSION_SECRET` | a NEW random value (PowerShell: `[Convert]::ToBase64String((1..32 \| % {Get-Random -Max 256}))`) — never production's |
| `STUDIO_TOKEN_KEY` | a NEW random value, same way |
| `NEXT_PUBLIC_SUPABASE_URL` | staging project URL |
| `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` | staging publishable key |
| `SUPABASE_SECRET_KEY` | staging secret key |
| `STUDIO_HOST` | `staging-studio.oneinteriors.in` |
| `OPS_HOST`, `PUBLIC_HOST`, `APP_HOST` | leave **unset** for this scope, so staging answers every product on its one host |
| `NEXT_PUBLIC_SITE_URL` | `https://staging-studio.oneinteriors.in` |
| `CUSTOMER_LIVE`, `CUSTOMER_PROJECTS_LIVE` | same as production |
| `DEV_SHOW_OTP_ON_SCREEN` | `1` (staging only: sign-in codes show on the page, no SMS) |
| `ANTHROPIC_API_KEY` | optional; production's key works, or leave unset (photo checks then off) |

**Leave unset on staging** (so nothing can reach a real person or real money):
`RESEND_API_KEY`, `EMAIL_FROM`, all `WHATSAPP_*`, all `META_*`,
`NEXT_PUBLIC_FIREBASE_*`, `FIREBASE_PROJECT_ID`, all `RAZORPAY_*`,
`ESCROW_*`, `KYC_*`, `S3_*`, `CRON_SECRET`, `NEXT_PUBLIC_POSTHOG_*`,
`REDIS_URL`.

**c. Other previews (every other branch).** With step 1 done they have no
database at all and run on the fixture studios, which is safe. To have them
use staging too, add the same `DATABASE_URL` / `DIRECT_URL` /
`SESSION_SECRET` with scope **Preview** (all branches).

**d. Protect it.** Settings → Deployment Protection → **Vercel
Authentication: Standard Protection** (on by default on Hobby). Staging then
asks for your Vercel login before the app; only people on your Vercel team
can open it.

Crons (`vercel.json`) run only on production; staging has none, which is what
we want.

### 4. Your laptop: a staging env file

In `C:\Sanyam\OneInteriors` (next to `.env.local`), create
`.env.staging.local` with two lines, values from step 2.1 (paste them
yourself; this file is git-ignored):

```
DATABASE_URL="<staging transaction pooler string>"
DIRECT_URL="<staging session pooler string>"
```

Then apply every migration and seed the made-up studio into staging (from the
prod-migrate worktree on the `staging` branch, see "Migrations, in order"):

```powershell
powershell -ExecutionPolicy Bypass -File C:\Sanyam\OneInteriors\scripts\with-env.ps1 -Staging npx prisma migrate deploy
```

```powershell
$env:STAGING_PASSWORD = Read-Host "Password for the staging test logins"; powershell -ExecutionPolicy Bypass -File C:\Sanyam\OneInteriors\scripts\with-env.ps1 -Staging npx tsx --conditions=react-server e2e/seed/world.ts
```

The seed refuses to run against production (it checks the project ref in the
URL) and, on any database that is not the local throwaway one, uses the
password you typed for every test login instead of the one in the repo — the
repo is public, so staging must not use its password. It refuses to start
without it. Logins it creates are printed (names and mobiles, not the
password).

### 5. GitHub: the `staging` branch and the required checks

After this PR is merged into `main`:

```powershell
git fetch origin; git push origin origin/main:refs/heads/staging
```

Then GitHub → repository → Settings → Branches:

- **main** → Edit → Require status checks → add **Pre-production scenarios**
  next to **Typecheck, test, build** → Save.
- **Add branch protection rule** → Branch name pattern `staging` → tick
  *Require a pull request before merging*, *Require status checks to pass*
  (add both checks), *Require branches to be up to date* → Create.
- Settings → General → **Default branch** → `staging`, so new PRs target it
  without anyone remembering to.

Optional, recommended: the repository is **public** today (docs/DEPLOY-CHECKLIST.md
says it should be private: `docs/` carry pricing and the Hauspire arrangement).
Settings → General → Danger Zone → Change visibility → Private. Branch
protection on private repositories needs GitHub Pro (US$4/month); without it
the checks still run and show red, they just do not block the merge button.

### 6. Tell the agents

Sessions read `CONTRIBUTING.md` and the memory notes: from now on PRs target
`staging`, and "merge" means merge into `staging`; a release is a separate
`staging → main` PR the owner merges after the production migration.
