# Security fixes, Dec 16, 2026 (EASY approved)

1. **Boop codes can't be guessed.** New codes from /owner/devices are 10 characters from a 32-letter alphabet, picked with
   crypto.randomInt (about 50 bits). Codes already written on chips (6 characters, or custom) keep working. Claiming is rate
   limited in Mongo (claim API and sign-up with a code: 20 per visitor and 10 per account per 15 minutes), and /p/CODE views that
   don't land on a claimed profile are limited to 40 per visitor per 15 minutes. Taps on claimed Boops are never limited.
2. **Two-step login (authenticator app, TOTP) for the owner and admin accounts.** Opt-in, so nobody is locked out by the
   deploy. Turn it on at /owner/security. Codes can't be reused; 8 one-time recovery codes are shown once (hashes stored).
   Sign-in codes: 6 tries per account per 15 minutes. Emergency reset (lost phone and recovery codes): unset
   `twoStepEnabled`, `totpSecret`, `totpRecoveryHashes` on that user in Mongo.
3. **Form-origin (CSRF) check.** middleware.ts refuses POST/PUT/PATCH/DELETE to /api/* that carry the boop_session cookie
   unless Origin (or Referer) is this host or a boopbase.com host. Server-to-server calls (no cookie) are unchanged.

Tests: `npx tsx lib/loginSecurity.verify.ts` (no DB) and the local e2e (35 checks against a throwaway Mongo).
