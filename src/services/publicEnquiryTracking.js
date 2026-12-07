import { createHash, randomBytes } from 'node:crypto';

export function createPublicEnquiryTrackingToken() {
  return randomBytes(32).toString('hex');
}

export function hashPublicEnquiryTrackingToken(token) {
  return createHash('sha256').update(token, 'utf8').digest('hex');
}

export function isPublicEnquiryTrackingToken(token) {
  return typeof token === 'string' && /^[a-f\d]{64}$/i.test(token);
}
