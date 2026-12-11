---
name: security-audit
description: Use before PRs or when asked to review security. Audits the current branch diff for authorization, IDOR, input validation, and OWASP Top 10 risks.
---

# Security Audit

1. **Scope**: `git diff main...HEAD` plus any file the user names. Review only the diff and the code it touches; don't audit the whole repo unless asked.

2. **Check every changed Server Action, Route Handler and server data function for:**
   - **A01 Broken Access Control**: missing `requireUser`/`requireRole`; queries not scoped by owner/tenant; client-supplied IDs or roles trusted; reliance on `proxy.ts` or hidden UI for auth.
   - **A03 Injection**: SQL built by string interpolation (`sql.raw`, template concatenation); unsafe `dangerouslySetInnerHTML`; `child_process`/exec use.
   - **Input validation**: external input not parsed by Zod; non-`.strict()` schemas; mass assignment (spreading body into insert/update).
   - **A02/A04/A05**: secrets reachable from client bundles; missing `import "server-only"`; cookies without `httpOnly`, `secure`, `sameSite`; verbose error responses; missing security headers.
   - **A07 Auth failures**: no rate limit on login/sensitive mutations; session fixation (session not rotated on login); missing CSRF protection on non-Server-Action POSTs.
   - **A08/A10**: unverified webhook signatures; SSRF via user-supplied URLs.
   - **Data exposure**: over-selected columns; PII in logs; Redis keys without TTL.
   - **Dependencies**: run `pnpm audit --prod` and report high/critical issues.

3. **Output** a findings table, most severe first:

   | Severity | File:line | Issue | Concrete fix |
   |---|---|---|---|

   Severity is one of Critical, High, Medium, Low. If nothing is found, say so explicitly and list what was checked.

4. **Don't auto-fix.** Propose fixes and apply them only after the user confirms. Each applied fix gets a regression test.
