import test from 'node:test';
import assert from 'node:assert/strict';
import { ParkingSlot } from '../src/models/parkingSlot.js';

test('drawn selling plots are valid parking slots', async () => {
  const plot = new ParkingSlot({ code: 'SELL-1', zone: 'YARD', row: 'CANVAS', type: 'selling' });
  await assert.doesNotReject(plot.validate());
});

test('parking plot types reject unknown workflow stages', async () => {
  const plot = new ParkingSlot({ code: 'OTHER-1', zone: 'YARD', row: 'CANVAS', type: 'unknown-stage' });
  await assert.rejects(plot.validate(), /`unknown-stage` is not a valid enum value/);
});
