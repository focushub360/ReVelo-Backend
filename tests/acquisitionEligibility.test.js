import test from 'node:test';
import assert from 'node:assert/strict';
import { getInspectionEligibility, purchaseInspectionBlockReason } from '../src/services/acquisitionEligibility.js';

test('a reviewed mechanical inspection is sufficient without a separate structural inspection', () => {
  const checks = getInspectionEligibility([
    { kind: 'mechanical', status: 'Reviewed', findings: [] },
  ]);

  assert.equal(checks.mechanicalReviewed, true);
  assert.equal(checks.structuralReviewed, false);
  assert.equal(purchaseInspectionBlockReason(checks), null);
});

test('purchase is blocked by critical findings in the reviewed mechanical report', () => {
  const checks = getInspectionEligibility([
    { kind: 'mechanical', status: 'Reviewed', findings: [{ title: 'Brakes', result: 'Critical' }] },
    { kind: 'structural', status: 'Reviewed', findings: [{ title: 'Frame', result: 'Pass' }] },
  ]);

  assert.equal(checks.criticalFaults.length, 1);
  assert.equal(
    purchaseInspectionBlockReason(checks),
    'Resolve critical inspection findings before purchase',
  );
});

test('purchase inspection eligibility passes when the reviewed mechanical report has no critical findings', () => {
  const checks = getInspectionEligibility([
    { kind: 'mechanical', status: 'Reviewed', findings: [{ title: 'Brakes', result: 'Fail' }] },
    { kind: 'structural', status: 'Reviewed', findings: [{ title: 'Frame', result: 'Pass' }] },
  ]);

  assert.equal(purchaseInspectionBlockReason(checks), null);
});

test('a reviewed revision supersedes a historical critical finding', () => {
  const checks = getInspectionEligibility([
    { kind: 'mechanical', status: 'Reviewed', createdAt: new Date('2026-12-02'), findings: [{ result: 'Pass' }] },
    { kind: 'mechanical', status: 'Reviewed', createdAt: new Date('2026-12-01'), findings: [{ result: 'Critical' }] },
    { kind: 'structural', status: 'Reviewed', createdAt: new Date('2026-12-02'), findings: [{ result: 'Pass' }] },
  ]);

  assert.equal(checks.criticalFaults.length, 0);
  assert.equal(purchaseInspectionBlockReason(checks), null);
});

test('a newer submitted report supersedes a historical reviewed report until the manager reviews it', () => {
  const checks = getInspectionEligibility([
    { kind: 'mechanical', status: 'Submitted', createdAt: new Date('2026-12-02'), findings: [] },
    { kind: 'mechanical', status: 'Reviewed', createdAt: new Date('2026-12-01'), reviewedAt: new Date('2026-12-01'), findings: [] },
    { kind: 'structural', status: 'Reviewed', createdAt: new Date('2026-12-02'), findings: [] },
  ]);

  assert.equal(checks.mechanicalReviewed, false);
  assert.equal(
    purchaseInspectionBlockReason(checks),
    'A reviewed Senior Technician inspection is required before purchase',
  );
});

test('a separate open assignment does not invalidate a manager-reviewed inspection', () => {
  const checks = getInspectionEligibility([
    { kind: 'mechanical', status: 'Assigned', createdAt: new Date('2026-12-03'), findings: [] },
    { kind: 'mechanical', status: 'Reviewed', createdAt: new Date('2026-12-01'), reviewedAt: new Date('2026-12-02'), findings: [] },
  ]);

  assert.equal(checks.mechanicalReviewed, true);
  assert.equal(purchaseInspectionBlockReason(checks), null);
});

test('an explicit reinspection request still blocks purchase until a revision is approved', () => {
  const checks = getInspectionEligibility([
    { kind: 'mechanical', status: 'Reinspection Required', createdAt: new Date('2026-12-01'), reviewedAt: new Date('2026-12-03'), findings: [] },
    { kind: 'mechanical', status: 'Assigned', createdAt: new Date('2026-12-04'), findings: [] },
  ]);

  assert.equal(checks.mechanicalReviewed, false);
  assert.equal(
    purchaseInspectionBlockReason(checks),
    'A reviewed Senior Technician inspection is required before purchase',
  );
});
