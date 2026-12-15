import test from 'node:test';
import assert from 'node:assert/strict';
import {
  nextParkingSlotCode,
  parkingLotCreationError,
  parkingLotSuffix,
} from '../src/routes/parkingRoutes.js';

test('duplicate parking lot names return a conflict with a helpful message', () => {
  const error = parkingLotCreationError({ code: 11000, keyPattern: { dealership: 1, name: 1 } });

  assert.equal(error.status, 409);
  assert.equal(error.message, 'A parking lot with this name already exists.');
});

test('other duplicate indexes are not mistaken for duplicate parking lot names', () => {
  const error = parkingLotCreationError({ code: 11000, keyPattern: { dealership: 1 } });

  assert.equal(error.status, 503);
  assert.match(error.message, /index update/);
});

test('parking lot creation preserves unrelated errors', () => {
  const original = new Error('Database unavailable');

  assert.equal(parkingLotCreationError(original), original);
});

test('drawn parking spaces restart numbering with their lot suffix', () => {
  const usedCodes = new Set(['P-1-A', 'P-2-A', 'P-4-A']);

  assert.equal(nextParkingSlotCode('P-', 'A', usedCodes), 'P-3-A');
  assert.equal(nextParkingSlotCode('P-', 'B', new Set()), 'P-1-B');
  assert.equal(nextParkingSlotCode('P-', 'A', usedCodes), 'P-5-A');
});

test('parking lot suffixes increment alphabetically past Z', () => {
  assert.equal(parkingLotSuffix(0), 'A');
  assert.equal(parkingLotSuffix(25), 'Z');
  assert.equal(parkingLotSuffix(26), 'AA');
});
