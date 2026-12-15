import test from 'node:test';
import assert from 'node:assert/strict';
import { can } from '../src/config/permissions.js';
import { User } from '../src/models/user.js';
test('parking operational profile is restricted to yard responsibilities', () => {
  const parkingManager = { role: 'Technician & Service Advisor', operationalProfile: 'Parking Manager' };
  assert.equal(can(parkingManager, 'parking'), true);
  assert.equal(can(parkingManager, 'finance'), false);
});
test('super admin retains platform access', () => assert.equal(can('Super Admin', 'dealers:create'), true));
test('a technician cannot self-elevate through an unknown profile', () =>
  assert.equal(can({ role: 'Technician & Service Advisor', operationalProfile: 'Not valid' }, 'users:update'), false));
test('buyer and seller portal has no internal finance access', () =>
  assert.equal(can({ role: 'Buyer & Seller', partyType: 'Buyer' }, 'finance:view'), false));
test('inspection viewing does not grant assignment or review rights', () => {
  const advisor = { role: 'Technician & Service Advisor', operationalProfile: 'Service Advisor' };
  assert.equal(can(advisor, 'inspections:view_assigned'), true);
  assert.equal(can(advisor, 'inspections:assign'), false);
  assert.equal(can(advisor, 'inspections:review'), false);
});
test('service advisor can access intake and view parking slots without managing the parking yard', () => {
  const advisor = { role: 'Technician & Service Advisor', operationalProfile: 'Service Advisor' };
  assert.equal(can(advisor, 'enquiries:view'), true);
  assert.equal(can(advisor, 'documents:request'), true);
  assert.equal(can(advisor, 'intake:manage'), true);
  assert.equal(can(advisor, 'intake:handoff'), true);
  assert.equal(can(advisor, 'enquiries:manage'), false);
  assert.equal(can(advisor, 'parking:view'), true);
  assert.equal(can(advisor, 'parking:configure'), false);
  assert.equal(can(advisor, 'parking:reserve'), false);
  assert.equal(can(advisor, 'parking:move'), false);
  assert.equal(can(advisor, 'parking:release'), false);
  assert.equal(can(advisor, 'inspections:assign'), false);
});
test('parking actions retain distinct permissions', () => {
  const manager = { role: 'Technician & Service Advisor', operationalProfile: 'Parking Manager' };
  assert.equal(can(manager, 'parking:move'), true);
  assert.equal(can(manager, 'parking:release'), true);
  assert.equal(can(manager, 'parking:configure'), true);
});

test('dealership manager can price and publish a sale-ready vehicle without gaining user administration', () => {
  const manager = { role: 'Technician & Service Advisor', operationalProfile: 'Dealership Manager' };
  assert.equal(can(manager, 'sales'), true);
  assert.equal(can(manager, 'acquisitions'), true);
  assert.equal(can(manager, 'workorders:manage_assigned'), true);
  assert.equal(can(manager, 'qa:review'), true);
  assert.equal(can(manager, 'inspections:view_assigned'), true);
  assert.equal(can(manager, 'inspections:review'), true);
  assert.equal(can(manager, 'inspections:assign'), true);
  assert.equal(can(manager, 'parking:view'), true);
  assert.equal(can(manager, 'parking:move'), true);
  assert.equal(can(manager, 'users:update'), false);
});

test('user schema accepts the dealership manager operational profile', async () => {
  const manager = new User({
    name: 'Dealership Manager',
    email: 'manager@example.com',
    passwordHash: 'test-hash',
    role: 'Technician & Service Advisor',
    operationalProfile: 'Dealership Manager',
  });

  await assert.doesNotReject(manager.validate());
});
