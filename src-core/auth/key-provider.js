import { AppError } from '../errors.js';

/**
 * Platform boundary for access-token signing keys.
 *
 * Desktop production: Tauri loads a Windows DPAPI-protected key and injects it
 * into the short-lived core process. Development: the local bridge supplies an
 * ephemeral process key. A future web backend can inject a server-held secret
 * without changing the authentication service or token validation logic.
 */
export function getSigningKeyBytes() {
  const value = process.env.AZ_AUTH_SIGNING_KEY || '';
  if (!/^[\da-f]{64,}$/i.test(value)) {
    throw new AppError('AUTH_KEY_UNAVAILABLE', 'تعذّر تهيئة مفتاح جلسة الدخول المحمي');
  }
  return Buffer.from(value, 'hex');
}
