// Run: npx tsx lib/loginSecurity.verify.ts  (no network, no database)
// Dec 16, 2026 security fixes: device codes, two-step login (TOTP), two-step tickets, form-origin (CSRF) check.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { CODE_ALPHABET, NEW_CODE_LENGTH, makeDeviceCode } from './deviceCode';
import { base32Decode, base32Encode, hashRecoveryCode, hotp, looksLikeRecoveryCode, newRecoveryCodes, newTotpSecret, otpauthUrl, stepAt, verifyTotp } from './totp';
import { csrfBlocked } from './csrf';
import { signTwoStepTicket, usernameFromSessionToken, usernameFromTwoStepTicket } from './session';
import { twoStepEligible } from './twoStep';

let checks = 0;
const ok = (c: unknown, m: string) => { assert.ok(c, m); checks++; };

// Device codes: crypto random, 10 chars, alphabet only, no repeats in a big sample.
const seen = new Set<string>();
for (let i = 0; i < 5000; i++) {
  const c = makeDeviceCode();
  ok(c.length === NEW_CODE_LENGTH && [...c].every((ch) => CODE_ALPHABET.includes(ch)), 'code shape');
  seen.add(c);
}
ok(seen.size === 5000, 'no repeated codes in 5000');
const route = readFileSync('app/api/devices/route.ts', 'utf8');
ok(!/Math\.random/.test(route), 'devices route no longer uses Math.random');
ok(NEW_CODE_LENGTH * Math.log2(CODE_ALPHABET.length) >= 50, 'at least 50 bits per new code');

// TOTP: RFC 6238 SHA-1 vectors (secret "12345678901234567890"), 6-digit truncation of the 8-digit values.
const rfcKey = Buffer.from('12345678901234567890');
ok(hotp(rfcKey, Math.floor(59 / 30), 8) === '94287082', 'RFC 6238 T=59');
ok(hotp(rfcKey, Math.floor(1111111109 / 30), 8) === '07081804', 'RFC 6238 T=1111111109');
ok(hotp(rfcKey, Math.floor(20000000000 / 30), 8) === '65353130', 'RFC 6238 T=20000000000');
const b32 = base32Encode(rfcKey);
ok(b32 === 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ', 'base32 encode');
ok(base32Decode(b32).equals(rfcKey), 'base32 round trip');
const secret = newTotpSecret();
ok(base32Decode(secret).length === 20, '160-bit secret');
const now = 1_800_000_000_000;
const cur = hotp(base32Decode(secret), stepAt(now));
ok(verifyTotp(secret, cur, now) === stepAt(now), 'current code accepted');
ok(verifyTotp(secret, cur, now + 30_000) === stepAt(now), 'one step late accepted (clock drift)');
ok(verifyTotp(secret, cur, now + 95_000) === null, 'old code rejected');
ok(verifyTotp(secret, cur, now, stepAt(now)) === null, 'replayed code rejected');
ok(verifyTotp(secret, 'abcdef', now) === null && verifyTotp(secret, '', now) === null, 'junk rejected');
ok(otpauthUrl(secret, 'peasy1').startsWith('otpauth://totp/BOOP%3Apeasy1?secret='), 'otpauth url');
const rcs = newRecoveryCodes();
ok(rcs.length === 8 && new Set(rcs).size === 8 && rcs.every(looksLikeRecoveryCode), 'recovery codes');
ok(hashRecoveryCode(rcs[0]) === hashRecoveryCode(rcs[0].toLowerCase().replace('-', ' ')), 'recovery code hash ignores case and dash');
ok(!looksLikeRecoveryCode('123456'), 'a TOTP code is not a recovery code');

// Eligibility: owner and admin accounts only.
ok(twoStepEligible('peasy1') && twoStepEligible('pez') && twoStepEligible('easydidit'), 'owner/admin eligible');
ok(!twoStepEligible('someone') && !twoStepEligible(null), 'regular accounts not eligible');

// Two-step tickets never pass as a session, and sessions never pass as tickets.
const saved = process.env.SESSION_SECRET;
process.env.SESSION_SECRET = '9f2c1b7e4a6d8c0e3b5a7f9d1c3e5a7b';
const ticket = signTwoStepTicket('PEASY1');
ok(usernameFromTwoStepTicket(ticket) === 'peasy1', 'ticket verifies');
ok(usernameFromSessionToken(ticket) === null, 'ticket is not a session cookie');
ok(usernameFromTwoStepTicket(ticket + 'x') === null, 'tampered ticket rejected');
if (saved) process.env.SESSION_SECRET = saved; else delete process.env.SESSION_SECRET;

// Login route: two-step accounts get a ticket, not a session.
const login = readFileSync('app/api/login/route.ts', 'utf8');
ok(login.indexOf('twoStepEnabled') > -1 && login.indexOf('twoStepEnabled') < login.indexOf('setSessionCookie(request'), 'two-step check comes before the session cookie');

// CSRF
const base = { pathname: '/api/save-dashboard', hasSessionCookie: true, referer: null, requestHost: 'www.boopbase.com' };
ok(csrfBlocked({ ...base, method: 'POST', origin: 'https://evil.example' }), 'foreign origin blocked');
ok(csrfBlocked({ ...base, method: 'POST', origin: null }), 'missing origin and referer blocked');
ok(csrfBlocked({ ...base, method: 'POST', origin: 'null' }), 'opaque origin blocked');
ok(csrfBlocked({ ...base, method: 'POST', origin: 'https://boopbase.com.evil.example' }), 'look-alike host blocked');
ok(!csrfBlocked({ ...base, method: 'POST', origin: 'https://www.boopbase.com' }), 'own origin allowed');
ok(!csrfBlocked({ ...base, method: 'POST', origin: 'https://boopbase.com' }), 'apex allowed');
ok(!csrfBlocked({ ...base, method: 'DELETE', origin: null, referer: 'https://www.boopbase.com/dashboard' }), 'referer fallback allowed');
ok(!csrfBlocked({ ...base, method: 'POST', origin: 'https://boopbase-abc-easy-did-it-all.vercel.app', requestHost: 'boopbase-abc-easy-did-it-all.vercel.app' }), 'preview host allowed on itself');
ok(!csrfBlocked({ ...base, method: 'GET', origin: 'https://evil.example' }), 'GET not affected');
ok(!csrfBlocked({ ...base, method: 'POST', origin: null, hasSessionCookie: false }), 'no cookie (server to server) not affected');
ok(!csrfBlocked({ ...base, method: 'POST', origin: 'https://evil.example', pathname: '/login' }), 'non-api paths not affected');

console.log(`loginSecurity.verify: ${checks} checks passed`);
