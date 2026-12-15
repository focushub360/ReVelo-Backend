import test from 'node:test';
import assert from 'node:assert/strict';
import {
  migrateParkingLayoutIndexes,
  migrateParkingSlotIndexes,
} from '../src/config/parkingLayoutIndexes.js';

test('parking layout migration drops only the obsolete unique dealership index', async () => {
  const dropped = [];
  const created = [];
  const collection = {
    indexes: async () => [
      { name: '_id_', key: { _id: 1 } },
      { name: 'dealership_1', key: { dealership: 1 }, unique: true },
      { name: 'dealership_1_name_1', key: { dealership: 1, name: 1 }, unique: true },
    ],
    dropIndex: async (name) => dropped.push(name),
    createIndex: async (...args) => created.push(args),
  };

  await migrateParkingLayoutIndexes(collection);

  assert.deepEqual(dropped, ['dealership_1']);
  assert.deepEqual(created, [[{ dealership: 1, name: 1 }, { unique: true }]]);
});

test('parking slot migration scopes code uniqueness to a lot', async () => {
  const dropped = [];
  const created = [];
  const collection = {
    indexes: async () => [
      { name: '_id_', key: { _id: 1 } },
      { name: 'code_1', key: { code: 1 }, unique: true },
      { name: 'dealership_1_code_1', key: { dealership: 1, code: 1 }, unique: true },
      { name: 'dealership_1_parkingLot_1_code_1', key: { dealership: 1, parkingLot: 1, code: 1 }, unique: true },
    ],
    dropIndex: async (name) => dropped.push(name),
    createIndex: async (...args) => created.push(args),
  };

  await migrateParkingSlotIndexes(collection);

  assert.deepEqual(dropped, ['code_1', 'dealership_1_code_1']);
  assert.deepEqual(created, [[
    { dealership: 1, parkingLot: 1, code: 1 },
    { unique: true },
  ]]);
});
