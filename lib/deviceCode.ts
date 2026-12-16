import crypto from 'crypto';

/**
 * Boop device codes (the /p/CODE on the chip). New codes are 10 characters from a 32-letter alphabet picked with
 * crypto.randomInt (about 50 bits), so they can't be guessed. Older 6-character codes already on chips keep working:
 * lookups never check the length.
 */
export const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
export const NEW_CODE_LENGTH = 10;

export function makeDeviceCode(length = NEW_CODE_LENGTH): string {
  let code = '';
  for (let i = 0; i < length; i++) code += CODE_ALPHABET[crypto.randomInt(CODE_ALPHABET.length)];
  return code;
}
