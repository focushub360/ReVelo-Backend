import { Router } from 'express';
import { z } from 'zod';
import { Vehicle } from '../models/vehicle.js';
import { Enquiry } from '../models/enquiry.js';
import { Document } from '../models/document.js';
import { Inspection } from '../models/inspection.js';
import { Movement } from '../models/movement.js';
import { Acquisition } from '../models/acquisition.js';
import { AcquisitionOffer } from '../models/acquisitionOffer.js';
import { WorkOrder } from '../models/workOrder.js';
import { QualityCheck } from '../models/qualityCheck.js';
import { Sale } from '../models/sale.js';
import { ParkingSlot } from '../models/parkingSlot.js';
import { DealerApplication } from '../models/dealerApplication.js';
import { Dealership } from '../models/dealership.js';
import { User } from '../models/user.js';
import { VehicleIntake } from '../models/vehicleIntake.js';
import { permit } from '../middleware/permit.js';
import { httpError } from '../utils/core.js';
import { tenantFilter } from '../middleware/tenant.js';
const router = Router();
const csvValue = (value) => {
  const safe = String(value ?? '')
    .replace(/"/g, '""')
    .replace(/^[=+\-@]/, "'$&");
  return `"${safe}"`;
};
const groupCountsByDealership = async (Model, filter, field, missingValue = 'Unknown') => {
  const rows = await Model.aggregate([
    { $match: filter },
    { $group: { _id: { dealership: '$dealership', value: `$${field}` }, count: { $sum: 1 } } },
    { $group: { _id: '$_id.dealership', counts: { $push: { value: '$_id.value', count: '$count' } } } },
  ]);
  return new Map(rows.filter((row) => row._id).map((row) => [
    String(row._id),
    Object.fromEntries(row.counts.map(({ value, count }) => [value || missingValue, count])),
  ]));
};

router.get('/dealers/overview', permit('reports'), async (req, res, next) => {
  try {
    if (req.user.role !== 'Super Admin') throw httpError(403, 'Only platform administrators can view cross-dealership reports');
    const { from, to } = z.object({
      from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
      to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
    }).parse(req.query);
    if ([from, to].filter(Boolean).some((value) => {
      const date = new Date(`${value}T00:00:00.000Z`);
      return Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== value;
    })) throw httpError(400, 'Enter valid From and To dates');
    const fromDate = from ? new Date(`${from}T00:00:00.000Z`) : undefined;
    const toDate = to ? new Date(`${to}T23:59:59.999Z`) : undefined;
    if (fromDate && toDate && fromDate > toDate) throw httpError(400, 'From date must be on or before the To date');
    const createdRange = fromDate || toDate
      ? { createdAt: { ...(fromDate ? { $gte: fromDate } : {}), ...(toDate ? { $lte: toDate } : {}) } }
      : {};
    const submittedRange = fromDate || toDate
      ? { submittedAt: { ...(fromDate ? { $gte: fromDate } : {}), ...(toDate ? { $lte: toDate } : {}) } }
      : {};
    const [
      dealerships,
      employeeRows,
      sellerFormStatuses,
      proofStatuses,
      lifecycleStages,
      listingStatuses,
      documentStatuses,
      intakeStatuses,
      inspectionStatuses,
      acquisitionStatuses,
      applicationRows,
    ] = await Promise.all([
      Dealership.find().sort({ name: 1 }).lean(),
      User.aggregate([
        { $match: { active: true, role: { $in: ['Dealer Admin', 'Technician & Service Advisor'] }, dealership: { $exists: true, $ne: null } } },
        {
          $group: {
            _id: '$dealership',
            count: { $sum: 1 },
            pendingActivations: { $sum: { $cond: ['$passwordChangeRequired', 1, 0] } },
          },
        },
      ]),
      groupCountsByDealership(Enquiry, { type: 'seller', source: 'Public sell-your-car form', ...createdRange }, 'status'),
      groupCountsByDealership(Enquiry, { type: 'seller', source: 'Public sell-your-car form', ...createdRange }, 'publicSubmission.proofStatus'),
      groupCountsByDealership(Vehicle, createdRange, 'lifecycle'),
      groupCountsByDealership(Vehicle, createdRange, 'publicListing.status', 'Not Listed'),
      groupCountsByDealership(Document, submittedRange, 'status'),
      groupCountsByDealership(VehicleIntake, createdRange, 'status'),
      groupCountsByDealership(Inspection, createdRange, 'status'),
      groupCountsByDealership(Acquisition, createdRange, 'status'),
      DealerApplication.aggregate([
        { $match: createdRange },
        { $group: { _id: '$status', count: { $sum: 1 } } },
      ]),
    ]);

    const employeeCounts = new Map(employeeRows.map((row) => [
      String(row._id),
      { total: row.count, pendingActivations: row.pendingActivations },
    ]));
    const dealerReports = dealerships.map((dealer) => {
      const id = String(dealer._id);
      const sellerForms = sellerFormStatuses.get(id) || {};
      const listings = listingStatuses.get(id) || {};
      const stages = lifecycleStages.get(id) || {};
      const docs = documentStatuses.get(id) || {};
      const intakes = intakeStatuses.get(id) || {};
      const inspections = inspectionStatuses.get(id) || {};
      const acquisitions = acquisitionStatuses.get(id) || {};
      const employeeData = employeeCounts.get(id) || { total: 0, pendingActivations: 0 };
      const total = (counts) => Object.values(counts).reduce((sum, count) => sum + count, 0);
      return {
        id,
        name: dealer.name,
        code: dealer.code,
        city: dealer.address?.city || '',
        state: dealer.address?.state || '',
        country: dealer.address?.country || '',
        status: dealer.active ? dealer.onboardingStatus || 'Draft' : 'Suspended',
        active: dealer.active,
        plan: dealer.subscription?.plan || 'Starter',
        employees: employeeData.total,
        pendingEmployeeActivations: employeeData.pendingActivations,
        sellerForms: {
          total: total(sellerForms),
          statuses: sellerForms,
          proofStatuses: proofStatuses.get(id) || {},
        },
        vehicles: {
          total: total(stages),
          stages,
          listingStatuses: listings,
          published: listings.Published || 0,
        },
        verification: {
          documents: docs,
          intakes,
          inspections,
        },
        rejected: {
          sellerForms: sellerForms.Rejected || 0,
          documents: docs.Rejected || 0,
          intakes: intakes.Rejected || 0,
          acquisitions: acquisitions.Rejected || 0,
        },
        acquisitions,
      };
    });
    const applicationStatuses = Object.fromEntries(applicationRows.map(({ _id, count }) => [_id || 'Unknown', count]));
    const applicationStatusNames = ['Submitted', 'In Review', 'Approved', 'Declined'];
    const applications = {
      total: applicationRows.reduce((sum, row) => sum + row.count, 0),
      statuses: Object.fromEntries(applicationStatusNames.map((status) => [status, applicationStatuses[status] || 0])),
    };
    res.json({
      dateRange: { from: from || null, to: to || null },
      applications,
      dealers: dealerReports,
    });
  } catch (error) {
    next(error);
  }
});

router.get('/vehicles/:id/history', permit('vehicles'), async (req, res, next) => {
  try {
    const scope = tenantFilter(req);
    const vehicle = await Vehicle.findOne({ ...scope, _id: req.params.id });
    if (!vehicle) throw httpError(404, 'Vehicle not found');
    const [enquiries, documents, inspections, movements, acquisition, workOrders, qualityChecks, sales] =
      await Promise.all([
        Enquiry.find({ ...scope, vehicle: vehicle.id }), Document.find({ ...scope, vehicle: vehicle.id }),
        Inspection.find({ ...scope, vehicle: vehicle.id }), Movement.find({ ...scope, vehicle: vehicle.id }),
        Acquisition.findOne({ ...scope, vehicle: vehicle.id }), WorkOrder.find({ ...scope, vehicle: vehicle.id }),
        QualityCheck.find({ ...scope, vehicle: vehicle.id }), Sale.find({ ...scope, vehicle: vehicle.id }),
      ]);
    const offers = acquisition ? await AcquisitionOffer.find({ dealership: req.tenantId, acquisition: acquisition.id }) : [];
    const events = [];
    const add = (items, type, recordType, summary) =>
      items.forEach((item) =>
        events.push({ at: item.createdAt, type, recordType, recordId: item.id, summary: summary(item) })
      );
    add(enquiries, 'Seller / buyer enquiry', 'Enquiry', (x) => x.enquiryCode);
    add(documents, 'Document submitted', 'Document', (x) => `${x.category}: ${x.status}`);
    add(inspections, 'Inspection', 'Inspection', (x) => `${x.kind}: ${x.status}`);
    add(movements, 'Parking movement', 'Movement', (x) => x.action);
    if (acquisition)
      events.push({
        at: acquisition.createdAt,
        type: 'Acquisition',
        recordType: 'Acquisition',
        recordId: acquisition.id,
        summary: acquisition.status,
      });
    add(offers, 'Acquisition offer', 'AcquisitionOffer', (x) => `${x.amount}: ${x.status}`);
    add(workOrders, 'Work order', 'WorkOrder', (x) => `${x.workOrderCode}: ${x.status}`);
    add(qualityChecks, 'Quality control', 'QualityCheck', (x) => x.status);
    add(sales, 'Sale', 'Sale', (x) => x.status);
    events.sort((a, b) => new Date(b.at) - new Date(a.at));
    res.json({ vehicle, events });
  } catch (error) {
    next(error);
  }
});
router.get('/reports/:name', permit('reports'), async (req, res, next) => {
  try {
    const name = req.params.name;
    const from = req.query.from ? new Date(req.query.from) : null,
      to = req.query.to ? new Date(`${req.query.to}T23:59:59.999Z`) : null;
    const dateFilter =
      from || to ? { createdAt: { ...(from ? { $gte: from } : {}), ...(to ? { $lte: to } : {}) } } : {};
    const scoped = { ...tenantFilter(req), ...dateFilter }; let rows = [];
    if (name === 'enquiry-conversion')
      rows = await Enquiry.aggregate([
        { $match: { ...scoped, type: 'seller' } },
        { $group: { _id: '$status', count: { $sum: 1 } } },
      ]);
    else if (name === 'rejected-acquisitions')
      rows = await Acquisition.aggregate([
        { $match: { ...scoped, status: 'Rejected' } },
        { $group: { _id: '$decisionReason', count: { $sum: 1 } } },
      ]);
    else if (name === 'inspection-defects')
      rows = await Inspection.aggregate([
        { $match: scoped },
        { $unwind: '$findings' },
        { $match: { 'findings.result': { $in: ['Fail', 'Critical'] } } },
        { $group: { _id: '$findings.title', count: { $sum: 1 } } },
        { $sort: { count: -1 } },
      ]);
    else if (name === 'repair-costs')
      rows = await WorkOrder.aggregate([
        { $match: scoped },
        {
          $project: {
            workOrderCode: 1,
            estimated: { $add: ['$estimatedLabour', '$estimatedParts'] },
            actual: { $add: ['$actualLabour', '$actualParts'] },
          },
        },
      ]);
    else if (name === 'parking-occupancy')
      rows = await ParkingSlot.aggregate([{ $match: tenantFilter(req) }, { $group: { _id: '$status', count: { $sum: 1 } } }]);
    else if (name === 'profitability')
      rows = await Sale.aggregate([
        { $match: { ...scoped, status: 'Closed' } },
        { $project: { vehicle: 1, agreedPrice: 1, actualProfit: 1, closedAt: 1 } },
      ]);
    else if (name === 'employee-workload')
      rows = await WorkOrder.aggregate([
        { $match: { ...scoped, status: { $nin: ['Completed', 'Cancelled'] } } },
        { $group: { _id: '$assignedTo', openWorkOrders: { $sum: 1 } } },
      ]);
    else throw httpError(404, 'Unknown report');
    if (req.query.format === 'csv') {
      const headers = rows.length ? Object.keys(rows[0]) : ['result'];
      res.set({
        'Content-Type': 'text/csv; charset=utf-8',
        'Content-Disposition': `attachment; filename="revelo-${name}.csv"`,
      });
      return res.send(
        [
          headers.map(csvValue).join(','),
          ...rows.map((row) =>
            headers
              .map((h) => csvValue(typeof row[h] === 'object' ? JSON.stringify(row[h]) : row[h]))
              .join(',')
          ),
        ].join('\n')
      );
    }
    res.json({ name, rows });
  } catch (error) {
    next(error);
  }
});
export default router;
