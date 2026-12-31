import { randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';
import { AppError } from '../errors.js';

const SALT_BYTES = 16;
const HASH_BYTES = 64;
const SCRYPT_OPTIONS = Object.freeze({ N: 16_384, r: 8, p: 1, maxmem: 64 * 1024 * 1024 });
const MAX_PASSWORD_BYTES = 1024;
const MIN_PASSWORD_LENGTH = 10;

export function validatePassword(password) {
  if (typeof password !== 'string' || password.length < MIN_PASSWORD_LENGTH
    || Buffer.byteLength(password, 'utf8') > MAX_PASSWORD_BYTES) {
    throw new AppError('WEAK_PASSWORD', 'يجب أن تتكون كلمة المرور من 10 أحرف على الأقل وألا تتجاوز 1024 بايت');
  }
}

export function hashPassword(password) {
  validatePassword(password);
  const salt = randomBytes(SALT_BYTES);
  const hash = scryptSync(password, salt, HASH_BYTES, SCRYPT_OPTIONS);
  return {
    password_salt: salt.toString('hex'),
    password_hash: hash.toString('hex'),
    password_version: 1,
  };
}

export function verifyPassword(password, saltHex, hashHex) {
  if (typeof password !== 'string' || typeof saltHex !== 'string' || typeof hashHex !== 'string') return false;
  if (!/^[\da-f]{32}$/i.test(saltHex) || !/^[\da-f]{128}$/i.test(hashHex)) return false;
  if (Buffer.byteLength(password, 'utf8') > MAX_PASSWORD_BYTES) return false;
  const expected = Buffer.from(hashHex, 'hex');
  const actual = scryptSync(password, Buffer.from(saltHex, 'hex'), HASH_BYTES, SCRYPT_OPTIONS);
  return timingSafeEqual(actual, expected);
}
