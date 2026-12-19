# Known issues

Open problems that have no fix yet. There's no issue tracker for this repo,
so they're tracked here. Remove an entry when it's fixed.

## KI-1: archived.test.ts and lifecycle.test.ts clash when run in parallel

- **Found:** 2026-12-18, while adding the archived-plan protection.
- **Symptom:** a submit in `tests/e2e/archived.test.ts` sometimes fails with
  500 when the backend suite runs files in parallel.
- **Cause:** submitting a plan notifies every committee user. Cleanup in
  `tests/e2e/lifecycle.test.ts` deletes its own committee user. If that
  deletion lands between the submit reading the committee and writing the
  notifications, the insert breaks the `notifications` foreign key to the user.
  The test files share one database and the set of users, so they aren't
  isolated from each other.
- **Today:** `vitest.config.ts` runs up to 3 files at once, so `npm test`
  can hit it. Run the DB suites one file at a time
  (`npx vitest run --no-file-parallelism`) until it's fixed. There's no
  backend CI workflow yet; when one is added, give it that flag. Production
  code isn't affected: the same race there needs a committee account deleted
  in the middle of a submit.
- **Fix ideas:** give each test file its own committee users and limit the
  submit's notifications to them (for example a per-file faculty), or have
  cleanup soft-delete users. Then run the suite in parallel again.
