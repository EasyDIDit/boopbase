import crypto from 'crypto';

/**
 * Two-step login (TOTP, RFC 6238: 30-second steps, 6 digits, SHA-1), the format every authenticator app reads
 * (Google Authenticator, Authy, 1Password, Microsoft Authenticator). No paid service. Recovery codes are stored as hashes only.
 */
const B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
export const STEP_SECONDS = 30;

export function base32Encode(buf: Buffer): string {
  let bits = 0;
  let value = 0;
  let out = '';
  for (const byte of buf) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      out += B32[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) out += B32[(value << (5 - bits)) & 31];
  return out;
}

export function base32Decode(text: string): Buffer {
  const clean = text.toUpperCase().replace(/[^A-Z2-7]/g, '');
  let bits = 0;
  let value = 0;
  const out: number[] = [];
  for (const ch of clean) {
    value = (value << 5) | B32.indexOf(ch);
    bits += 5;
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 255);
      bits -= 8;
    }
  }
  return Buffer.from(out);
}

export function newTotpSecret(): string {
  return base32Encode(crypto.randomBytes(20));
}

export function stepAt(nowMs: number): number {
  return Math.floor(nowMs / 1000 / STEP_SECONDS);
}

export function hotp(secret: Buffer, counter: number, digits = 6): string {
  const msg = Buffer.alloc(8);
  msg.writeBigUInt64BE(BigInt(counter));
  const mac = crypto.createHmac('sha1', secret).update(msg).digest();
  const off = mac[mac.length - 1] & 0xf;
  const bin = ((mac[off] & 0x7f) << 24) | (mac[off + 1] << 16) | (mac[off + 2] << 8) | mac[off + 3];
  return String(bin % 10 ** digits).padStart(digits, '0');
}

/**
 * The matching step for a 6-digit code (one step either side for clock drift), or null.
 * A code at or before lastStep is refused, so a code can't be used twice.
 */
export function verifyTotp(secretB32: string, code: string, nowMs: number, lastStep = -1): number | null {
  const digits = String(code || '').replace(/\s/g, '');
  if (!/^\d{6}$/.test(digits)) return null;
  const key = base32Decode(secretB32);
  if (key.length < 10) return null;
  const now = stepAt(nowMs);
  for (const s of [now - 1, now, now + 1]) {
    if (s <= lastStep) continue;
    const want = Buffer.from(hotp(key, s));
    if (crypto.timingSafeEqual(want, Buffer.from(digits))) return s;
  }
  return null;
}

export function otpauthUrl(secretB32: string, account: string, issuer = 'BOOP'): string {
  const label = encodeURIComponent(`${issuer}:${account}`);
  return `otpauth://totp/${label}?secret=${secretB32}&issuer=${encodeURIComponent(issuer)}&algorithm=SHA1&digits=6&period=30`;
}

/** Shown as "ABCD EFGH ..." so it is easy to type into an app. */
export function groupKey(secretB32: string): string {
  return secretB32.replace(/(.{4})/g, '$1 ').trim();
}

const RC_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
export function newRecoveryCodes(count = 8): string[] {
  return Array.from({ length: count }, () => {
    let c = '';
    for (let i = 0; i < 10; i++) c += RC_ALPHABET[crypto.randomInt(RC_ALPHABET.length)];
    return `${c.slice(0, 5)}-${c.slice(5)}`;
  });
}

export function hashRecoveryCode(code: string): string {
  const clean = String(code || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  return crypto.createHash('sha256').update(`boop-rc:${clean}`).digest('hex');
}

export function looksLikeRecoveryCode(code: string): boolean {
  return /^[A-Z0-9]{10}$/.test(String(code || '').toUpperCase().replace(/[^A-Z0-9]/g, ''));
}
