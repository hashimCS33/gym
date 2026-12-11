---
name: feature-handoff
description: Use at the end of a work session or when a feature is ready for review. Generates a manual test checklist and updates docs/handoff.md.
---

# Feature Handoff

1. **Collect context**
   - `git branch --show-current`
   - `git log main..HEAD --oneline`
   - `git diff main...HEAD --stat` (plus `git status --short` for uncommitted work)

2. **Run gates**: `pnpm lint && pnpm typecheck && pnpm test`.
   Record pass/fail per gate from the actual output. Never report green without output.

3. **Write a manual test checklist** (`- [ ]` items) covering the changes:
   - Happy path
   - Validation errors (bad/missing/extra fields)
   - Each role: allowed and denied
   - Cross-user access attempt (IDOR): another member's/gym's ID must return 404
   - Empty and edge states
   Give exact URLs or click steps for each item.

4. **Prepend a dated entry** to `docs/handoff.md` (create the file if missing), newest first:

   ```markdown
   ## YYYY-MM-DD · <branch>
   **Summary**
   - (≤5 bullets)
   **Files/areas changed:** ...
   **Migrations:** y/n (+ name)
   **Env vars added:** ... (names only, never values)
   **Gate results:** lint ✅/❌ · typecheck ✅/❌ · test ✅/❌
   **Manual test checklist**
   - [ ] ...
   **Known issues / TODO:** ...
   **Next steps:** ...
   ```

5. Keep each entry under ~40 lines. Do not commit unless the user asks.
