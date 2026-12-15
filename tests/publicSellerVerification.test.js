import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createPublicSellerVerificationToken,
  hashPublicSellerVerificationToken,
  isPublicSellerVerificationToken,
} from '../src/services/publicSellerVerification.js';

test('seller verification tokens are opaque and hash deterministically', () => {
  const token = createPublicSellerVerificationToken();
  assert.equal(isPublicSellerVerificationToken(token), true);
  assert.equal(hashPublicSellerVerificationToken(token), hashPublicSellerVerificationToken(token));
  assert.notEqual(hashPublicSellerVerificationToken(token), token);
});

test('seller verification tokens reject malformed values', () => {
  assert.equal(isPublicSellerVerificationToken(''), false);
  assert.equal(isPublicSellerVerificationToken('not-a-token'), false);
  assert.equal(isPublicSellerVerificationToken('a'.repeat(63)), false);
});
