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

test('plot codes are unique within a lot, allowing each lot to restart its numbering', () => {
  const codeIndex = ParkingSlot.schema.indexes().find(([fields]) => fields.code === 1);

  assert.deepEqual(codeIndex[0], { dealership: 1, parkingLot: 1, code: 1 });
  assert.equal(codeIndex[1].unique, true);
  assert.equal(ParkingSlot.schema.path('code').options.unique, undefined);
});
