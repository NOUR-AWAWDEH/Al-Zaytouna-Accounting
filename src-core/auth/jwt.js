import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { AppError } from '../errors.js';
import { getSigningKeyBytes } from './key-provider.js';

const ISSUER = 'al-zaytouna-local';
const AUDIENCE = 'al-zaytouna-desktop';
const ACCESS_TTL_SECONDS = 15 * 60;

function signingKey() {
  try {
    return getSigningKeyBytes();
  } catch (error) {
    if (error instanceof AppError) throw error;
    throw new AppError('AUTH_KEY_UNAVAILABLE', 'تعذّر تهيئة مفتاح جلسة الدخول المحمي');
  }
}

function base64url(value) {
  return Buffer.from(value).toString('base64url');
}

function sign(input) {
  return createHmac('sha256', signingKey()).update(input).digest('base64url');
}

export function issueAccessToken(user, nowSeconds = Math.floor(Date.now() / 1000)) {
  const header = base64url(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
  const claims = base64url(JSON.stringify({
    iss: ISSUER,
    aud: AUDIENCE,
    sub: String(user.id),
    iat: nowSeconds,
    exp: nowSeconds + ACCESS_TTL_SECONDS,
    jti: randomBytes(16).toString('hex'),
    typ: 'access',
    ver: Number(user.auth_version || 0),
  }));
  const body = `${header}.${claims}`;
  return `${body}.${sign(body)}`;
}

export function verifyAccessToken(token, nowSeconds = Math.floor(Date.now() / 1000)) {
  try {
    if (typeof token !== 'string' || token.length > 4096) throw new Error('bad token');
    const parts = token.split('.');
    if (parts.length !== 3) throw new Error('bad token');
    const [headerPart, claimsPart, signature] = parts;
    const header = JSON.parse(Buffer.from(headerPart, 'base64url').toString('utf8'));
    const claims = JSON.parse(Buffer.from(claimsPart, 'base64url').toString('utf8'));
    if (header.alg !== 'HS256' || header.typ !== 'JWT' || claims.typ !== 'access') throw new Error('bad token');
    const expected = Buffer.from(sign(`${headerPart}.${claimsPart}`), 'base64url');
    const actual = Buffer.from(signature, 'base64url');
    if (actual.length !== expected.length || !timingSafeEqual(actual, expected)) throw new Error('bad signature');
    if (claims.iss !== ISSUER || claims.aud !== AUDIENCE) throw new Error('bad audience');
    if (!/^\d+$/.test(claims.sub) || !Number.isInteger(claims.iat) || !Number.isInteger(claims.exp)
      || claims.exp <= nowSeconds || claims.iat > nowSeconds + 60 || claims.exp - claims.iat > ACCESS_TTL_SECONDS
      || typeof claims.jti !== 'string') throw new Error('expired');
    if (!Number.isInteger(claims.ver) || claims.ver < 0) throw new Error('bad version');
    return { userId: Number(claims.sub), tokenId: claims.jti, version: claims.ver };
  } catch {
    throw new AppError('AUTH_REQUIRED', 'انتهت جلسة الدخول أو أنها غير صالحة؛ يرجى تسجيل الدخول مجدداً');
  }
}

export const authTokenConstants = Object.freeze({
  accessTtlSeconds: ACCESS_TTL_SECONDS,
  refreshTtlSeconds: 30 * 24 * 60 * 60,
});
