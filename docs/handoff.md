# Handoff Log

## 2026-12-12 · feat/phase-3-staff-class-ops (PR review fixes, unstaged on top of the staged Phase 3 diff)
**Summary** (PR Review Toolkit: code, tests, errors, types → fixes → re-run twice; every finding checked against the source first)
- Attendance is history: a booking with a recorded mark is never released by pause/deactivate, and class cancel / member cancel → 409 `ATTENDANCE_RECORDED` (UI explains it).
- Session revocation: email change, password reissue, own password change, deactivation and role change revoke sessions + devices **before** the change (fails closed) and again **after commit** (100 ms/400 ms backoff, then a log): `server/auth/revoke.ts`. Index sets are `SREM`ed, not deleted, so a racing login stays revocable. Predictable refusals (taken email, same role, coach with upcoming classes) are checked first and sign no one out. Password changed but new session failed → 503 "sign in with your new password".
- DB integrity (migration `0004_integrity_checks`): paused-at/resume-on ↔ status, plan+price together, attendance ↔ marked-at, cancellation source only when cancelled, temporary password ↔ expiry.
- Resilience: thrown requests (book, cancel, staff actions, attendance) say "couldn't confirm… reload to check" and keep the idempotency key instead of claiming nothing changed; a refreshed server state wins over the Book button's retry view. Revalidation failing after a commit is logged and still reports success. Logout never throws. Unmapped error codes warn. Maintenance job: phases independent, failures rethrown as one `AggregateError`; a failed lock release can't hide the error. Audit paging cursor compared in SQL. Check-in auto-checks-in only on an exact email/phone. Route `error.tsx` for root, staff and coach. INVALID_REQUEST names the fields ("Check the resume date…"). Rate-limit text states the real wait. Name max 80 everywhere (`lib/limits.ts`).

**Files/areas changed:** `server/auth/{revoke(new),session-store,device,service}.ts`, `server/data/{members,users,scope,bookings,class-ops,membership-lifecycle,audit,check-ins}.ts`, `server/{ops-boundary,booking-boundary,validation}.ts`, `server/jobs/membership-maintenance.ts`, `db/schema/{bookings,memberships,users}.ts`, `drizzle/0004_*`, `lib/{ops-messages,ops-result,booking-result,limits}.ts`, `app/{error,(staff)/error,(coach)/error}.tsx`, `app/account/actions.ts`, `components/{route-error,booking/*,coach/attendance-toggle,staff/*}`, tests (9 new files; many extended).
**Migrations:** y · `0004_integrity_checks` (generated; drops 1 check, adds 6). Applied cleanly to a scratch copy of the dev DB (dropped afterwards). The dev DB itself is still at `0001`: run `pnpm db:migrate`. · **Env vars added:** none
**Gate results (final working tree, Docker Postgres 17 + Redis 7):** lint ✅ · typecheck ✅ · test ✅ (59 files, 579/579, +130, no stderr) · concurrency suites (11 files, 140 tests) 3× ✅ · build ✅ (25 routes, no warnings) · `pnpm audit --prod` ✅ (0) · `drizzle-kit generate` no drift
**Verified:** each fix's test was run red first. Tests that pin behaviour already present (job both-phases/lock-release, attendance toggle revert) passed first time; the lock-release one was mutation-checked (fails with the `.catch` removed). Final review re-run: 0 Critical/Important; its Book-button, message and field-label findings fixed.
**Existing tests changed (not weakened):** plans-audit (audit allowlist now throws `invalid audit event: …` with the ZodError as cause); check-in-desk (rate-limit text now "Wait 30 seconds"; two titles renamed).

**Manual test checklist** (after `pnpm db:migrate`; replaces two Phase 3 steps below)
- [ ] `/staff/check-in`: `bob` (partial) → one-click choice, not an instant check-in (the Phase 3 "bob → lime" step now needs that click); bob's exact email → checked in
- [ ] coach marks alice Attended, then desk pauses alice → that booking stays; alice cancels it → "attendance is already recorded"; admin cancels that class → refused
- [ ] Sign in as alice in two browsers; desk changes alice's email → both signed out; desk enters a taken email → refused, alice still signed in
- [ ] DevTools offline, then Book → "couldn't confirm… reload"; back online, Try again → one booking only

**Security audit (working tree):** no Critical/High/Medium. Low: `searchParams` schemas use `z.object` (unknown keys stripped, not rejected; policy deviation only); a refusal found only under the lock (or BUSY) after the pre-revoke still signs the user out; best-effort logout leaves the Redis record to idle out. Info: pure modules (`permissions`, `temp-password`, `errors`, `jobs/config`, `validation`) lack `server-only` (no secrets).
**Known issues / limitations:** revoke after commit can still fail after retries → sessions created during the change survive until idle timeout (logged); email changes aren't covered by the login re-check. Logs carry `safeErrorSummary` only (no message/stack, by the Phase 2 rule), no per-action label, and the scheduler logs a job `AggregateError` by name only. A swallowed revalidation leaves the staff view stale until the next navigation. pause-race still synchronises with a sleep. Deferred type suggestions: `OpsFailure` as a mapped union, audit actions as a tuple, `temporaryPassword` naming, branded ids. Nothing committed.
**Next steps:** review the unstaged diff, then commit on `feat/phase-3-staff-class-ops` (e.g. `fix(auth): …`, `fix(data): …`, `test: …`), push, open PR. Phase 4 not started.

## 2026-12-12 · feat/phase-3-staff-class-ops (Phase 3a + 3b, uncommitted on `d39efc3`)
**Summary**
- 3a · `staff` role (front desk) + `/staff` area: member directory (search `/`, status filter, keyset 50), create account with one-time 16-char temporary password (72 h, forced change, never stored/replayed), edit details, reset password (step-up for coach/staff targets), admin deactivate/reactivate.
- 3a · Membership plans (admin `/staff/plans`) and lifecycle: sell / renew / pause (releases future bookings) / resume (end date shifts) / cancel; hourly expiry + auto-resume job; every change audited (`/staff/audit`, admin). `/account` + `/account/password`; login goes to each role's home.
- 3b · Admin `/staff/classes`: create (or weekly series 2–12), edit (capacity ≥ booked), cancel with reason (bookings → "Cancelled by the gym"; `bookClass` → `CLASS_CANCELLED`). `/coach`: rosters + Attended/No-show (15 min before → 24 h after, optimistic with rollback). `/staff/check-in` (one field, Enter; typed denials) and `/staff` overview tiles.
- Lock order kept everywhere (user → membership → class asc → bookings); 200-op mixed stress has no deadlock; Phase 2 race suites 3× green.

**Files/areas changed:** `db/schema/*` (+`membership-plans`, `audit-events`, `check-ins`), `server/auth/{permissions,session*,page-guard,service,temp-password}.ts`, `server/data/{idempotent-tx,ops-tx,scope,members,membership-lifecycle,membership-jobs,plans,audit,class-ops,attendance,check-ins,ops,bookings,classes,users,memberships}.ts`, `server/{ops-boundary,page-data,rate-limit,validation,errors}.ts`, `server/jobs/membership-maintenance.ts`, `instrumentation.ts`, `lib/{ops-result,ops-messages,home,audit-labels,attendance,class-series,gym-time}.ts`, `app/(staff)/**`, `app/(coach)/**`, `app/account/**`, `app/login/*`, `app/(member)/{bookings,classes/[id],layout}`, `components/{staff,coach,account}/**`, `components/{membership,main-nav}.tsx`, booking/schedule components, `db/seed.ts`, tests.
**Migrations:** y · `0002_staff_memberships`, `0003_class_ops_attendance` (both generated; additive except the one-current-membership index swap; preflight 0 conflicts) · **Env vars added:** none
**Gate results (working tree):** lint ✅ · typecheck ✅ · test ✅ (50 files, 449/449, +231) · build ✅ (no warnings) · `pnpm audit --prod` ✅ (0) · `db:generate` no changes
**Verified:** new tests red first; mutations killed: redaction, IDOR scope ×2, `recordAudit`, membership `FOR SHARE` (gated pause race), check-in row lock, `CLASS_CANCELLED`, cancelled-class coach check, deactivated coach. Edge headless on `next start` (fresh DB `gym_preview_p3`): all role pages 0 console/CSP errors, no horizontal scroll at 390/1280; flows: desk creates account → member forced to change password → books; sell, pause, check-in (denied/ok/repeat/no match), admin cancels class, coach marks attendance, audit shows all.
**Existing tests:** additions only, except `instrumentation.test.ts` (job-count assertion → lookup by name, ruled).

**Manual test checklist** (`pnpm db:migrate && pnpm db:seed` on a fresh DB; password `gym-dev-password`; pat = `PENDINGPASSWD234`)
- [ ] desk@ → lands on `/staff`; `/staff/members/new` creates "Nina" → password shown once with Copy; reload → gone; same email again → "Another account already uses this email"
- [ ] Sign in as Nina with it → `/account/password` only (other URLs redirect); same password as new → refused; new password → `/schedule`, book a class
- [ ] desk@ → bob → Sell Monthly → bob books within a minute; alice → Pause (panel says "Releases N upcoming bookings") → alice sees "Paused until …" and Past labels "Membership paused"; Resume moves the end date; Keep never sends anything
- [ ] `/staff/check-in`: `alice@gym.local` + Enter → orange "Not checked in · Membership paused until …"; bob → lime; again → "Already checked in"; `zz` → no match; `stella` → expired; deactivated member → deactivated
- [ ] admin@ → `/staff/classes`: add class repeating 4 weeks; edit capacity below booked → refused; cancel with reason → alice sees struck-through class "Cancelled by the gym", Book shows Cancelled
- [ ] coach@ → `/coach`: Lunch Strength toggles work; a later class shows "Attendance opens 15 minutes before"
- [ ] admin@ → `/staff/plans` edit/archive/restore; `/staff/audit` filters; reset Cory Coach's password asks for your password; deactivate Cory with upcoming classes → refused
- [ ] Denied: desk@ → `/staff/plans`, `/staff/audit`, `/staff/classes` → 404; alice/coach → `/staff` → 404; alice → `/coach` → 404; desk@ → `/staff/members/<admin id>` → 404; malformed id → 404
- [ ] Empty states: search with no match; member without memberships; coach with no classes; plan list empty (archive all, then New plan)

**Security audit (branch working tree):** no Critical/High/Medium. Low: admin can change a coach/staff email without step-up (no email-based reset exists, audited); each check-in denial writes an audit row (bounded by 120/min per desk).
**Known issues / TODO:** out-of-role pages render the 404 page with HTTP 200 (streamed after the PPR shell, like `/classes/<bad id>`); membership price shown in USD (no currency snapshot); series step exactly 7×24 h (gym zone is UTC); login page no longer has a Sign out button (it's on `/account` and the staff rail). Rulings: `.superpowers/sdd/…/progress.md` (git-ignored). Nothing committed or pushed.
**Next steps:** review the diff; commit on `feat/phase-3-staff-class-ops` (e.g. `feat(staff): …`, `feat(classes): …`, `test: …`), push, open PR. Phase 4 not started.

## 2026-12-12 · fix/security-followups (Phase 3.0, uncommitted on `0550a49`)
**Summary** (closes the open Phase 1/2 findings, plus a login race found in the Phase 3 review)
- M · `clientIp()` honours `TRUSTED_PROXY_HOPS` (0–5, default 1 = previous behaviour): the Nth entry from the right; 0 ignores XFF.
- M · per-email lockout: OWASP device cookie `__Host-device` (HttpOnly, Secure, SameSite=Strict, 90 d, rotated every login; Redis keeps only sha256 → account). A trusted device of *that* account skips and doesn't consume the per-email cap; the per IP+email cap still applies. Password change revokes all devices.
- L→fixed · login race: after `createSession`, login re-reads role + password hash; a change committed mid-login deletes the new session (generic 401). Previously a 7-day session with the old role/password could survive a revoke-all.
- L · members cancelling a started class → 409 `CLASS_STARTED` (admins still can); UI shows "already started". Role changes to/from admin need the actor's password (`currentPassword`, 5/15 min `app:ratelimit-stepup:<id>`); one tx locks actor, target and admins in id order and re-checks the actor is still admin (two admins demoting each other → one 403). Coaches with upcoming classes can't be demoted (409); `createClass` locks the coach `FOR SHARE`. Seed logs `safeErrorSummary`.

**Files/areas changed:** `server/auth/{cookie,device*,step-up*,rate-limit,service}.ts`, `server/http.ts`, `server/data/{users,bookings,classes}.ts`, `server/validation.ts`, `app/api/auth/login/route.ts`, `app/login/actions.ts`, `components/booking/cancel-booking.tsx`, `env.schema.ts`, `.env.example`, `db/seed.ts`, tests (`*` new).
**Migrations:** n · **Env vars added:** `TRUSTED_PROXY_HOPS` (optional)
**Gate results (working tree):** lint ✅ · typecheck ✅ · test ✅ (27 files, 218/218, +22; existing test files additions only) · build ✅ · `pnpm audit --prod` ✅ (0)
**Verified:** new tests red before each fix (login race: 2/2 red); 8 mutations (device bypass, started check, step-up, actor re-check, coach check, `FOR SHARE`, device revoke, login re-check) each killed by its test.
**Breaking (API):** `PATCH /api/admin/users/:id/role` to/from `admin` now needs `currentPassword` (403 `reauth_required`); member cancel after start → 409.

**Manual test checklist** (`pnpm dev`; password `gym-dev-password`)
- [ ] Sign in as alice on `/login` → DevTools shows `__Host-device` (HttpOnly, Secure, SameSite=Strict, Path=/, ~90 d) next to `__Host-session`; sign in again → its value changes
- [ ] From another browser (no device cookie) send 21 wrong logins for alice with rotating `X-Forwarded-For` → 429; in the first browser alice can still sign in; the second browser with the right password stays 429
- [ ] alice changes password (`POST /api/account/password`) → device record gone (`redis-cli KEYS 'app:login-devices:*'`)
- [ ] `TRUSTED_PROXY_HOPS=2`: `X-Forwarded-For: 6.6.6.6, 198.51.100.7, 10.0.0.2` buckets on 198.51.100.7 (`redis-cli KEYS 'app:ratelimit-login:*'` changes only when that hop changes)
- [ ] admin `PATCH /api/admin/users/<aliceId>/role {"role":"admin"}` → 403 `reauth_required`; wrong `currentPassword` → 403; 6th attempt → 429 + Retry-After; correct → 200 and alice's session is gone
- [ ] admin `{"role":"coach","userId":"…"}` → 400; as alice → 403; signed out → 401; unknown id → 404; own id → 409
- [ ] admin demotes Cory Coach (has upcoming classes) → 409 `coach_has_upcoming_classes`
- [ ] Book a class, move it into the past in psql (`starts_at = now() - interval '1 hour'`, `ends_at = now() + interval '1 hour'`), alice `POST /api/bookings/<id>/cancel` → 409 `CLASS_STARTED`; as admin → 200; alice → another member's booking id → 404

**Security audit (working tree):** no Critical/High/Medium. Low: with `TRUSTED_PROXY_HOPS=0` the IP falls back to `X-Real-IP`, which a directly exposed client can set (per-email cap still bounds guessing); the per-user device set grows with each new browser (only after a correct password; 90 d TTL). Info: device records store an unsalted email hash (same as the existing login limiter keys).
**Known issues / TODO:** `gh` not installed here, so no PR yet; nothing committed or pushed. Last-admin is guaranteed by "no self-change + actor must still be admin under lock" (a concurrent loser gets 403, not the planned 409).
**Next steps:** review; commit (`fix(security): …`, `test: …`), push, open PR; then Phase 3a `feat/staff-memberships`.

## 2026-12-11 · feat/booking-concurrency (Phase 2 · security follow-up, merged in PR #2 as `7d21317`)
**Summary** (closes every Medium/Low from the Phase 2 audit below)
- M · log sanitizing: `route()` and `loginAction` log `safeErrorSummary()` (+ method, path without query) instead of raw errors (Drizzle query/params).
- M · security headers: `security-headers.ts` via `next.config.ts` `headers()` on `/:path*`: CSP, HSTS (prod), XFO `DENY`, nosniff, Referrer-Policy, COOP, Permissions-Policy; `poweredByHeader: false`.
- L · pool: booking txs capped per process at `floor(pool/2)` (`server/concurrency.ts`; queue ≤200, wait ≤1s → `BUSY`); `lock_timeout` 5s→2s, `statement_timeout` 10s→5s.
- L · purge: `instrumentation.ts` schedules it hourly (first run +60s); `SET NX EX` lock `app:jobs:idempotency-purge` = once per window across instances; deletes in 1000-row batches.
- L · `bookingId` max 64 chars (longer → 400 `INVALID_REQUEST`); REST cancel path id goes through `parseIdOr404` (any malformed id → 404).

**Files/areas changed:** `server/{http,concurrency,validation}.ts`, `server/data/{bookings,idempotency}.ts`, `server/jobs/{schedule,config,idempotency-purge}.ts`, `instrumentation.ts`, `security-headers.ts`, `next.config.ts` (now a phase function), `db/index.ts` (`dbPoolMax`), `app/login/actions.ts`, `app/api/bookings/[id]/cancel/route.ts`, tests.
**Migrations:** n · **Env vars added:** none
**Gate results (working tree):** lint ✅ · typecheck ✅ · test ✅ (25 files, 196/196, +26; timing-sensitive files re-run 3× green) · build ✅ (no warnings) · `pnpm audit --prod` ✅ (0)
**Verified:** red before each fix; mutation-checked (limiter off → pool-starvation test fails, read blocked >1s; no lock release → purge retry test fails). `next start`: headers on pages, API and `_next/static`; Edge (headless) on `/login`, `/schedule`, `/bookings` in prod and dev: hydrated, client navigation OK, 0 CSP violations or console errors; purge ran (lock TTL ≈3216s).

**Manual test checklist** (`pnpm build && pnpm start`; alice / `gym-dev-password`)
- [ ] `curl -sI localhost:3000/login` and `curl -sI -X POST localhost:3000/api/bookings` → CSP with `frame-ancestors 'none'`, HSTS, `X-Frame-Options: DENY`, nosniff; no `X-Powered-By`
- [ ] `pnpm dev`: CSP adds `'unsafe-eval'`/`ws:`, no HSTS; DevTools console on `/login`, `/schedule`, `/bookings`, `/classes/<id>` shows no CSP errors; Book + Cancel still work
- [ ] From another origin (e.g. DevTools on example.com) inject `<iframe src="http://localhost:3000/schedule">` → refused
- [ ] alice `POST /api/bookings/<300×a>/cancel` → 404; signed out → 401; alice cancelling another member's booking id → 404
- [ ] `docker compose stop postgres`, signed-in `GET /api/bookings` → 500 `internal_error`; server log line has only method/path/name/pgCode (no SQL, params, emails); restart Postgres
- [ ] `DATABASE_POOL_MAX=4 pnpm dev`; in psql hold `BEGIN; SELECT 1 FROM gym_classes WHERE id='<id>' FOR NO KEY UPDATE;` and fire 6 bookings → `/schedule` still loads, extra requests get 503 `BUSY` after ~1s; `ROLLBACK`
- [ ] Insert an `idempotency_keys` row with `created_at = now() - interval '25 hours'`, `redis-cli DEL app:jobs:idempotency-purge`, `pnpm start`, wait 70s → row gone, `redis-cli TTL app:jobs:idempotency-purge` > 0

**Security audit (repeat, branch diff + working tree):** no Critical/High/Medium. Low: CSP keeps `script-src 'unsafe-inline'` (PPR/Cache Components rule out nonces); the booking cap is per process, so a multi-account burst can still return `BUSY` for others (but cannot starve the pool). Info: `db/seed.ts` logs `error.message` (local CLI only).
**Known issues / TODO**
- Deploy over HTTPS only: HSTS uses `includeSubDomains` and the CSP has `upgrade-insecure-requests`. Size Postgres `max_connections` ≥ instances × `DATABASE_POOL_MAX`.
- The purge timer runs inside the Node server process (self-hosted). On serverless, call `runIdempotencyPurge()` from an external cron instead. `instrumentation.ts` reads `process.env.NEXT_RUNTIME` directly: Next's documented runtime switch, not config.
- Still open from Phase 1 (out of scope here): Medium: rightmost-XFF assumes exactly one proxy; per-email login cap allows a 15-min lockout. Low: no session revoke on user delete; cancelling started classes allowed; admins can demote admins.
- Local dev DB is the older seed (no noor/maya, no bookable classes for alice), so the browser check covered render, hydration and navigation, not a Book click.

**Next steps:** review, then commit as `fix(security): …`/`test: …` (nothing committed, not pushed); then push and open the PR. Decide the Phase 1 items.

## 2026-12-11 · feat/booking-concurrency (Phase 2)
**Summary**
- `bookClass`/`cancelMyBooking(user, { …, idempotencyKey })` return a typed Result (`lib/booking-result.ts`): 401/403/404/409 `ALREADY_BOOKED`·`CLASS_FULL`·`CLASS_STARTED`/422 `IDEMPOTENCY_MISMATCH`/503 `BUSY`, plus 400 `INVALID_REQUEST`, 429 `RATE_LIMITED`, 500 `INTERNAL_ERROR`.
- **Lock order** (every path): idempotency key → class row `FOR UPDATE` → bookings, READ COMMITTED, `lock_timeout 5s`/`statement_timeout 10s`. Partial unique index is the backstop (savepoint → `ALREADY_BOOKED`).
- **Idempotency:** key unique per (user, scope, key); same key + same payload replays the stored status/body (no work); different payload → 422. Business rejections commit with their stored response; lock timeout/deadlock roll back incl. the key → `BUSY` + `Retry-After`, retryable with the same key. REST: `Idempotency-Key` header (missing → server-generated, no replay).
- Redis rate limit 30 booking mutations/min/user (`app:ratelimit-booking:<id>`). UI: `/schedule`, `/classes/[id]`, `/bookings`; `BookButton` reuses one key per intent; layout-level toasts.
- Tests 170 (+81): 10-way last-seat race ×20 (1 winner, 9 `CLASS_FULL`), idempotency, cancel, IDOR, actions, UI (jsdom). Mutation-checked: no row lock → race fails; fresh key per click → UI retry test fails.

**Files/areas changed:** `db/schema/{idempotency-keys,gym-classes,enums}.ts`, `drizzle/0001_*`, `db/seed.ts`, `server/data/{bookings,classes,idempotency}.ts`, `server/{booking-boundary,rate-limit,request-hash,errors,validation}.ts`, `server/auth/{permissions,page-guard}.ts`, `app/api/bookings/**`, `app/(member)/**`, `components/**`, `lib/**`, `app/{layout,page,globals.css}`, tests, `vitest.config.mts`, `package.json`.
**Migrations:** y: `0001_booking_idempotency` (generated, additive: `idempotency_keys`, `gym_classes.type` enum default `strength`, `gym_classes.room`; applied to local dev DB)
**Env vars added:** `DATABASE_POOL_MAX` (optional, default 10; integration tests set 20)
**Gate results (`e24c01a`):** lint ✅ · typecheck ✅ · test ✅ (19 files, 170/170) · build ✅ (no warnings) · `pnpm audit --prod` ✅ (0)
**Breaking (API):** booking error codes are now uppercase; a repeated cancel returns 200 (was 409). Existing tests updated, no scenario removed.

**Manual test checklist** (`pnpm db:migrate && pnpm db:seed` on an empty DB, `pnpm dev`; password `gym-dev-password`; members alice, noor, maya…)
- [ ] Double-click **Book** on `/schedule` as alice → one "Holding seat…" → "Booked" + "You're in"; `bookings` has one row
- [ ] Two browsers (alice, noor) on tomorrow's "Power Hour" (1 spot left, orange) click Book together → one "Booked", one "Class full" + "Someone took the last spot. No booking was made."
- [ ] `/bookings` → Cancel → "Release your spot? Keep / Cancel booking"; Keep sends nothing; Cancel booking → toast, card leaves Upcoming; rebook on the class page → 201
- [ ] alice `POST /api/bookings/<noor's bookingId>/cancel` → 404, and `GET /api/bookings/<id>` → 404
- [ ] bob (expired membership) → button reads "Get a membership"; `POST /api/bookings` → 403 `FORBIDDEN`
- [ ] DevTools offline → Book → "Try again"; back online → Try again → Booked; same `Idempotency-Key`, one row
- [ ] `POST /api/bookings` with `Idempotency-Key: 1` → 400; with `{classId, userId}` → 400; same key twice → identical 201 bodies
- [ ] 31 booking requests within a minute → 429 `RATE_LIMITED` + `Retry-After`
- [ ] Signed out → `/schedule` redirects to `/login`; coach sees schedule without Book buttons; "Sprint Intervals" shows muted "Class full"
- [ ] 390px and 1280px: no horizontal scroll; sidebar stacks under the list on mobile

**Security audit (branch diff):** no Critical/High. Open: Medium: `route()` logs raw unexpected errors (Drizzle params) on the REST booking paths (use `safeErrorSummary`); security headers still missing (pre-existing). Low: 5s lock waits can tie up the pool under cross-user bursts; purge not scheduled; `bookingId` string unbounded.

**Known issues / TODO**
- `purgeExpiredIdempotencyKeys()` exists and is tested but nothing schedules it. Times use fixed `GYM_TIME_ZONE = "UTC"` (`lib/gym-time.ts`).
- "Membership"/"Get a membership" link to `/bookings#membership` (no purchase flow). Cancelling a started class is still allowed.
- Visual check used Edge via a cached playwright-core (Playwright MCP needs Chrome, not installed); Safari not checked. Local DB `gym_preview` + Redis DB 2 were created for it and can be dropped.

**Next steps**
- Review, push `feat/booking-concurrency` and open the PR (not pushed).
- Fix the Medium/Low audit items; schedule the purge; make the gym time zone configurable.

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
