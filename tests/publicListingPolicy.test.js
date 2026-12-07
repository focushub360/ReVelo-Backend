import test from 'node:test';
import assert from 'node:assert/strict';
import { canPublishVehicle, isDemoListing, publicListingFilter } from '../src/services/publicListingPolicy.js';

test('public catalog requires both Ready for Sale lifecycle and explicit Published status', () => {
  assert.deepEqual(publicListingFilter, {
    lifecycle: 'Ready for Sale',
    'publicListing.status': 'Published',
  });
});

test('a final price cannot publish a vehicle that has not passed into sale-ready inventory', () => {
  assert.equal(canPublishVehicle({ lifecycle: 'Under Refurbishment' }, 900000), false);
  assert.equal(canPublishVehicle({ lifecycle: 'Ready for Sale' }, 0), false);
  assert.equal(canPublishVehicle({ lifecycle: 'Ready for Sale' }, 900000), true);
});

test('only explicitly coded demo vehicles are identified as sample listings', () => {
  assert.equal(isDemoListing({ vehicleCode: 'LOCAL-DEMO-001' }), true);
  assert.equal(isDemoListing({ vehicleCode: 'APEX-DEMO-001' }), true);
  assert.equal(isDemoListing({ vehicleCode: 'APEX-REAL-001' }), false);
});
