// Exactly four primary roles are persisted. Operational responsibilities are profiles, not roles.
export const ROLES = ['Super Admin', 'Dealer Admin', 'Technician & Service Advisor', 'Buyer & Seller'];
export const OPERATIONAL_PROFILES = ['Service Advisor', 'Senior Technician / Vehicle Inspector', 'Parking Manager', 'Refurbishment Technician', 'Dealership Manager'];
export const PARTY_TYPES = ['Buyer', 'Seller', 'Buyer and Seller'];
const dealer = ['enquiries:view', 'enquiries:manage', 'vehicles:view', 'vehicles:manage', 'documents:view', 'documents:upload', 'documents:verify', 'documents:request', 'inspections:view_assigned', 'inspections:manage_assigned', 'inspections:assign', 'inspections:review', 'intake:manage', 'intake:handoff', 'parking:view', 'parking:configure', 'parking:reserve', 'parking:move', 'parking:release', 'acquisitions:view', 'acquisitions:approve', 'workorders:view_assigned', 'workorders:manage_assigned', 'qa:review', 'sales:manage', 'finance:view', 'finance:manage', 'reports:view', 'users:create', 'users:view', 'users:update', 'audit:view', 'settings:manage'];
const profiles = {
  'Service Advisor': ['enquiries:view', 'vehicles:view', 'documents:view', 'documents:request', 'inspections:view_assigned', 'inspections:manage_assigned', 'intake:manage', 'intake:handoff', 'parking:view'],
  'Senior Technician / Vehicle Inspector': ['vehicles:view', 'inspections:view_assigned', 'inspections:manage_assigned'],
  'Parking Manager': ['vehicles:view', 'parking:view', 'parking:configure', 'parking:reserve', 'parking:move', 'parking:release'],
  'Refurbishment Technician': ['vehicles:view', 'workorders:view_assigned', 'workorders:manage_assigned'],
  'Dealership Manager': ['vehicles:view', 'enquiries:view', 'acquisitions:view', 'acquisitions:approve', 'inspections:view_assigned', 'inspections:review', 'inspections:assign', 'parking:view', 'parking:move', 'workorders:view_assigned', 'workorders:manage_assigned', 'qa:review', 'sales:manage', 'finance:view'],
};
export function permissionsFor(user) {
  if (user?.role === 'Super Admin') return ['*'];
  if (user?.role === 'Dealer Admin') return dealer;
  if (user?.role === 'Technician & Service Advisor') return profiles[user.operationalProfile] || [];
  if (user?.role === 'Buyer & Seller') return ['portal:view', 'portal:manage_own'];
  return [];
}
const legacy = { dashboard: 'vehicles:view', vehicles: 'vehicles:view', enquiries: 'enquiries:view', documents: 'documents:view', inspections: 'inspections:view_assigned', parking: 'parking:view', acquisitions: 'acquisitions:view', workorders: 'workorders:view_assigned', quality: 'qa:review', sales: 'sales:manage', finance: 'finance:view', reports: 'reports:view', settings: 'settings:manage', users: 'users:view' };
export const can = (userOrRole, permission) => {
  const user = typeof userOrRole === 'string' ? { role: userOrRole } : userOrRole;
  const granted = permissionsFor(user);
  return granted.includes('*') || granted.includes(permission) || granted.includes(legacy[permission]);
};
