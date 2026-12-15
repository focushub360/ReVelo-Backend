import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeSellerEmail } from '../src/services/publicSellerEnquiry.js';

test('seller email is normalized for contact matching', () => {
  assert.equal(normalizeSellerEmail('  Seller@Example.COM  '), 'seller@example.com');
});

test('seller email remains optional', () => {
  assert.equal(normalizeSellerEmail('  '), undefined);
  assert.equal(normalizeSellerEmail(undefined), undefined);
});
