import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createPublicEnquiryTrackingToken,
  hashPublicEnquiryTrackingToken,
  isPublicEnquiryTrackingToken,
} from '../src/services/publicEnquiryTracking.js';

test('tracking tokens are unpredictable-looking opaque values and hash deterministically', () => {
  const first = createPublicEnquiryTrackingToken();
  const second = createPublicEnquiryTrackingToken();

  assert.equal(isPublicEnquiryTrackingToken(first), true);
  assert.equal(isPublicEnquiryTrackingToken(second), true);
  assert.notEqual(first, second);
  assert.notEqual(hashPublicEnquiryTrackingToken(first), first);
  assert.equal(hashPublicEnquiryTrackingToken(first), hashPublicEnquiryTrackingToken(first));
});

test('tracking tokens reject values outside the generated format', () => {
  assert.equal(isPublicEnquiryTrackingToken(''), false);
  assert.equal(isPublicEnquiryTrackingToken('abc123'), false);
  assert.equal(isPublicEnquiryTrackingToken('g'.repeat(64)), false);
});
