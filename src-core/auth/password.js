import { randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';
import { AppError } from '../errors.js';

const SALT_BYTES = 16;
const HASH_BYTES = 64;
const MAX_PASSWORD_BYTES = 1024;
const MIN_PASSWORD_LENGTH = 10;
const SALT_HEX_RE = /^[\da-f]{32}$/i;
const HASH_HEX_RE = /^[\da-f]{128}$/i;

// Versioned scrypt parameters. Version 1 is kept only to verify and transparently
// upgrade existing databases; all new/updated passwords use version 2.
// Version 2 uses N=2^17, r=8, p=1 (128 MiB work factor, OWASP-recommended range).
export const CURRENT_PASSWORD_VERSION = 2;
const PARAMS_BY_VERSION = Object.freeze({
  1: Object.freeze({ N: 16_384, r: 8, p: 1, maxmem: 64 * 1024 * 1024 }),
  2: Object.freeze({ N: 131_072, r: 8, p: 1, maxmem: 256 * 1024 * 1024 }),
});
const CURRENT_PARAMS = PARAMS_BY_VERSION[CURRENT_PASSWORD_VERSION];
const LEGACY_PARAMS = PARAMS_BY_VERSION[1];

// Precomputed dummy credentials used to equalize work (and therefore response
// time) when the username does not exist or the stored hash is unusable.
const DUMMY_PASSWORD = 'al-zaytouna-dummy-password-never-used';
const DUMMY_SALT_HEX = '9104676449883c7cd57f6ddbe04fd7e2';
const DUMMY_HASH_HEX = 'b36bf73dbdfb7c7b33bfe0317ac2e7cec78842deb0f98e5b28bd56a6f29d12482fc4bceaee7b4bc942fa3800f4fdd77b46e1dfe7f6e1810d2e4555cfa8fb851c';

function burnScryptCheck(params) {
  const actual = scryptSync(DUMMY_PASSWORD, Buffer.from(DUMMY_SALT_HEX, 'hex'), HASH_BYTES, params);
  const expected = Buffer.from(DUMMY_HASH_HEX, 'hex');
  timingSafeEqual(actual, expected);
}

/**
 * Performs the same scrypt work as a real verification without touching a
 * user record. Used for unknown/inactive usernames and malformed inputs so
 * login timing does not reveal whether an account exists.
 */
export function verifyDummyPassword() {
  burnScryptCheck(CURRENT_PARAMS);
  burnScryptCheck(LEGACY_PARAMS);
  return false;
}

export function validatePassword(password) {
  if (typeof password !== 'string' || password.length < MIN_PASSWORD_LENGTH
    || Buffer.byteLength(password, 'utf8') > MAX_PASSWORD_BYTES) {
    throw new AppError('WEAK_PASSWORD', 'يجب أن تتكون كلمة المرور من 10 أحرف على الأقل وألا تتجاوز 1024 بايت');
  }
}

export function hashPassword(password) {
  validatePassword(password);
  const salt = randomBytes(SALT_BYTES);
  const hash = scryptSync(password, salt, HASH_BYTES, CURRENT_PARAMS);
  return {
    password_salt: salt.toString('hex'),
    password_hash: hash.toString('hex'),
    password_version: CURRENT_PASSWORD_VERSION,
  };
}

/** True when a successfully verified password should be re-hashed with current parameters. */
export function passwordNeedsRehash(version) {
  return Number(version) !== CURRENT_PASSWORD_VERSION;
}

export function verifyPassword(password, saltHex, hashHex, version = 1) {
  const params = PARAMS_BY_VERSION[Number(version)];
  const wellFormed = Boolean(params)
    && typeof password === 'string'
    && typeof saltHex === 'string'
    && typeof hashHex === 'string'
    && SALT_HEX_RE.test(saltHex)
    && HASH_HEX_RE.test(hashHex)
    && Buffer.byteLength(password, 'utf8') <= MAX_PASSWORD_BYTES;

  if (!wellFormed) {
    verifyDummyPassword();
    return false;
  }

  const expected = Buffer.from(hashHex, 'hex');
  const actual = scryptSync(password, Buffer.from(saltHex, 'hex'), HASH_BYTES, params);
  const matches = timingSafeEqual(actual, expected);
  // Equalize failed-attempt work across stored hash versions: a v1 (legacy)
  // failure also burns a v2 check and vice versa.
  if (!matches) {
    burnScryptCheck(params === CURRENT_PARAMS ? LEGACY_PARAMS : CURRENT_PARAMS);
  }
  return matches;
}
