@AGENTS.md

# Gym Management System

Next.js 16.5 (App Router, React 19), TypeScript strict, PostgreSQL via Drizzle ORM, Redis.
Local Postgres + Redis run via Docker Compose. Package manager: pnpm only (never npm/yarn).
Next 16: `middleware.ts` is now `proxy.ts`. Read `node_modules/next/dist/docs/` before using unfamiliar APIs.

Key paths (`@/*` maps to repo root; create missing dirs as needed):
- `app/` routes, layouts, Server Actions
- `server/auth/` sessions + RBAC (`requireUser`, `requireRole`; permission map in `permissions.ts`)
- `server/data/` data access: session user is always the first arg; queries scoped by owner. `server/http.ts` `route()` wraps every Route Handler
- Tests: `*.test.ts` unit, `*.int.test.ts` integration (needs `pnpm db:up`; `DATABASE_URL_TEST`/`REDIS_URL_TEST`)
- `db/schema/` Drizzle schema · `drizzle/` generated migrations
- `env.schema.ts` pure Zod env schema · `env.ts` server-only `getEnv()` (app code reads env only via this)
- `docs/handoff.md` session handoff log · `docker-compose.yml` local Postgres + Redis (`pnpm db:up`)

## Git workflow
- Never commit, push, merge, rebase or reset on `main`. If on `main`, create `feat/<short-kebab-name>` before editing anything.
- One feature per branch. Small commits, conventional messages (`feat:`, `fix:`, `chore:`).
- Never force-push or rewrite shared history. Never commit `.env*` or secrets.

## Quality gates
All must pass before claiming work is done or committing:
- `pnpm lint` · `pnpm typecheck` · `pnpm test`
- On failure, fix the cause. Never disable lint rules, add `@ts-ignore`/`@ts-expect-error`/`any`, or skip/delete tests to get green.
- New server logic needs tests, including at least one unauthorized-access test.

## Security rules (non-negotiable)
- **Server-side RBAC**: every Server Action, Route Handler and server data fetch calls `requireUser()`/`requireRole()` from `server/auth` first.
  Hiding UI is not authorization. `proxy.ts` alone is not sufficient.
- **IDOR prevention**: scope every query by owner/tenant, e.g.
  `where(and(eq(t.id, id), eq(t.ownerId, user.id)))`.
  Never trust IDs or roles from params, body or form data. Return 404 (not 403) for resources the user can't access.
- **Zod validation**: parse all external input (body, params, searchParams, form data, headers, webhooks, env) at the boundary with `.parse`/`.safeParse` and `.strict()` objects.
  Never spread raw input into inserts/updates. Read env only via `getEnv()` from `@/env`; never `process.env` in app code.
- **Data access**: Drizzle query builders or `sql` tagged templates only; never build SQL by string interpolation.
  Select explicit columns; never return password hashes, tokens or internal fields to the client.
- **Secrets**: server-only modules `import "server-only"`. Never expose non-`NEXT_PUBLIC_` env to the client.
- **Redis**: namespace keys `app:<domain>:<id>`, always set a TTL. Rate-limit auth and mutation endpoints.
- **Errors**: log details server-side; return generic messages to clients.

## Database
- Schema changes only via `pnpm drizzle-kit generate` migrations. Never edit applied migrations.
- Never run destructive SQL (DROP, TRUNCATE, mass DELETE) against non-local databases.

## Session end
- Run the `feature-handoff` skill.
- Run the `security-audit` skill before opening a PR that touches auth, data access or input handling.
