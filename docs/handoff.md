# Handoff Log

## 2026-12-11 · feat/core-schema-auth (Phase 1)
**Summary**
- Schema: `users`, `memberships`, `gym_classes`, `bookings` (uuid PKs, timestamptz, pgEnums, explicit `onDelete`, partial unique + expression indexes, CHECKs).
- Auth: Argon2id passwords; 32-byte tokens, only sha256 stored in Redis (7d sliding, 30d absolute); `__Host-session` cookie; revoke-all on password/role change; login rate limit 5/15min per IP+email plus 20/15min per email.
- RBAC/IDOR: permission map (`server/auth/permissions.ts`), `requireUser`/`requireRole`, data layer scoped by owner with explicit `:any` admin access; foreign/malformed ids → 404.
- `bookClass`: one transaction, `SELECT … FOR UPDATE` on the class, active membership required, partial unique index → 409 `already_booked`.
- Tests: 89 (unit + integration against `postgres-test` + Redis DB 1); mutation-checked IDOR scope and row lock.

**Files/areas changed:** `db/schema/*`, `db/client.ts`, `db/seed.ts`, `drizzle/0000_core_schema.sql`, `server/auth/*`, `server/data/*`, `server/{http,errors,validation}.ts`, `app/api/**`, `app/login/*`, `test/integration/*`, `vitest.config.mts`, `docker-compose.yml`, `.github/workflows/ci.yml`, `CLAUDE.md`.
**Migrations:** y: `0000_core_schema` (generated, not hand-edited; applied to local dev DB)
**Env vars added:** `DATABASE_URL_TEST`, `REDIS_URL_TEST` (tests only). Existing: `DATABASE_URL`, `REDIS_URL`. `SESSION_SECRET` not needed (random tokens, hashed).
**Gate results (local re-run at `5dee46b`, 2026-12-11):** lint ✅ · typecheck ✅ (`next typegen && tsc --noEmit`) · test ✅ (12 files, 89/89) · build ✅ (no warnings) · `pnpm audit --prod` ✅ (0 vulns). Earlier, at `686105a`: actionlint ✅ · `next start` smoke test ✅ (not re-run).
**CI:** PR #1, GitHub CI run #2 passed: 12 test files, 89/89 tests (reported by the repo owner; not checked from this session).
**API:** `POST /api/auth/{login,logout}` · `POST /api/account/password` · `GET|POST /api/bookings` · `GET /api/bookings/:id` · `POST /api/bookings/:id/cancel` · `GET /api/memberships/{me,:id}` · `POST /api/classes` · `GET /api/classes/:id/roster` · `PATCH /api/admin/users/:id/role`

**Manual test checklist** (`pnpm db:up && pnpm db:migrate && pnpm db:seed && pnpm dev`; password `gym-dev-password`)
- [ ] `/login` as `alice@gym.local` (Chrome/Firefox): DevTools shows `__Host-session` HttpOnly, Secure, SameSite=Lax, Path=/
- [ ] Wrong password and unknown email show the same message; 6th rapid attempt shows "Too many attempts"
- [ ] Signed in as alice: `GET /api/bookings` lists only alice's bookings; no `password` anywhere
- [ ] `POST /api/bookings` `{classId}` for the HIIT class (capacity 2, alice booked) as bob → 403 `membership_required` (bob's membership is expired)
- [ ] Alice books the same class twice → second 409 `already_booked`; cancel, then rebook → 201
- [ ] Alice opens another user's booking/membership id → 404
- [ ] `coach@gym.local`: `GET /api/classes/:id/roster` → 200 with names only; as alice → 403
- [ ] `admin@gym.local`: `POST /api/classes` → 201; as alice → 403; signed out → 401
- [ ] Admin `PATCH /api/admin/users/:aliceId/role` → alice's existing session now returns 401
- [ ] Sign out → `GET /api/bookings` returns 401

**Security audit (branch diff)**
- Fixed (High): login rate limit bypassable via forged `X-Forwarded-For` (leftmost hop). Now uses the rightmost hop and adds a per-email cap; regression tests added.
- Open (Medium): no security headers yet (CSP, `frame-ancestors`, Referrer-Policy, HSTS).
- Open (Medium): unhandled-error logs may include Drizzle query params (e.g. a password hash on a failed update). Sanitize logging.
- Open (Medium): per-email cap lets an attacker lock an account for 15 min (trade-off vs brute force).
- Open (Medium): rightmost-XFF assumes exactly one trusted proxy. Configure hops for the real deployment; if exposed directly, only the per-email cap holds.
- Open (Low): Redis sessions are not revoked on user deletion (no delete path yet); cancelling bookings for started classes is allowed; an admin can demote other admins.

**Known issues / TODO**
- `/login` is a test harness only (no redirects, no UI beyond forms). Safari needs `next dev --experimental-https` for the Secure cookie on localhost.
- Code stays in the root layout (`db/`, `server/`) per CLAUDE.md, not `src/` as the Phase 1 spec suggested.
- `5dee46b` changed `typecheck` to run `next typegen` first, so route types (e.g. `RouteContext`) exist before `tsc` in fresh checkouts and CI.

**Next steps**
- Review and approve PR #1, then merge (not merged yet).
- Address the open Medium findings (security headers, log sanitizing, trusted-proxy config).

## 2026-12-11 · feat/claude-code-guardrails
**Summary**
- Added Claude Code guardrails: `CLAUDE.md` plus `feature-handoff` and `security-audit` skills.
- Migrated npm → pnpm 12.29.0 (`packageManager` pinned; only `esbuild` build scripts allowed). Fixed `verify` typo.
- Infra: Docker Compose (Postgres 17, Redis 7, bound to 127.0.0.1), Drizzle (`db/`, empty schema), ioredis (`server/redis.ts`, `redisKey`).
- Env: pure Zod schema `env.schema.ts` + server-only `getEnv()` in `env.ts`; Vitest set up (9 tests).
- CI: `.github/workflows/ci.yml` runs `pnpm verify` on PRs to `main` with Postgres/Redis services; actions SHA-pinned.

**Files/areas changed:** `CLAUDE.md`, `.claude/skills/*`, `package.json`, `pnpm-lock.yaml`, `pnpm-workspace.yaml`, `.gitignore`, `.env.example`, `docker-compose.yml`, `drizzle.config.ts`, `drizzle/meta/`, `env.schema.ts`, `env.ts`, `db/`, `server/`, `test/stubs/`, `vitest.config.mts`, `*.test.ts`, `.github/workflows/ci.yml`. Removed `package-lock.json`.
**Migrations:** n (0 tables; `drizzle/meta/_journal.json` only)
**Env vars added:** `NODE_ENV`, `DATABASE_URL`, `REDIS_URL`
**Gate results:** lint ✅ · typecheck ✅ · test ✅ (9/9) · build ✅ · actionlint ✅ (0 errors) · CI steps reproduced locally ✅ (`pnpm install --frozen-lockfile` + `pnpm verify` with CI env)

**Manual test checklist**
- [ ] Fresh clone: `pnpm install --frozen-lockfile` succeeds with no lockfile changes
- [ ] `cp .env.example .env && pnpm db:up` → `docker compose ps` shows postgres + redis `healthy`
- [ ] `pnpm db:generate` → "No schema changes"
- [ ] `pnpm verify` and `pnpm build` both exit 0
- [ ] Remove `REDIS_URL` from `.env` → first `getEnv()` call throws naming `REDIS_URL`, without printing values
- [ ] Import `@/env` from a `"use client"` component → `pnpm build` fails (server-only guard); revert after
- [ ] `git status` does not show `.env`; it does show `.env.example`
- [ ] Push branch, open PR to `main` → CI job "Lint, typecheck, test" goes green
- [ ] Roles / IDOR: N/A, no business features or auth yet

**Known issues / TODO**
- CI workflow linted and reproduced locally, but not yet run on GitHub.
- `eslint-config-next@16.5.1` plugins declare peer `eslint <=9` while project uses eslint 10; lint passes.
- No git remote configured. Work committed on branch; not pushed or merged.
- `requireUser()`/`requireRole()` auth helpers referenced in `CLAUDE.md` do not exist yet.

**Next steps**
- Add remote; push branch and open first PR to validate CI on GitHub.
- Choose an auth approach and implement `server/auth` (`requireUser`/`requireRole`) with unauthorized-access tests.
- Define the first Drizzle tables (members, plans, memberships) with owner/tenant columns.
