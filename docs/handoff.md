# Handoff Log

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
