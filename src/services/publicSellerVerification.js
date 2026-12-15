import { createHash, randomBytes } from 'node:crypto';

export function createPublicSellerVerificationToken() {
  return randomBytes(32).toString('hex');
}

export function hashPublicSellerVerificationToken(token) {
  return createHash('sha256').update(token, 'utf8').digest('hex');
}

export function isPublicSellerVerificationToken(token) {
  return typeof token === 'string' && /^[a-f\d]{64}$/i.test(token);
}
