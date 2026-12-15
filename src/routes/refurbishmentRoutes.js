import { Router } from 'express';
import { z } from 'zod';
import { WorkOrder } from '../models/workOrder.js';
import { QualityCheck } from '../models/qualityCheck.js';
import { Inspection } from '../models/inspection.js';
import { Acquisition } from '../models/acquisition.js';
import { Vehicle } from '../models/vehicle.js';
import { ParkingSlot } from '../models/parkingSlot.js';
import { User } from '../models/user.js';
import { permit } from '../middleware/permit.js';
import { id, httpError } from '../utils/core.js';
import { paginatedQuery } from '../utils/pagination.js';
import { tenantFilter, ownOrDealer } from '../middleware/tenant.js';
const router = Router();
const isWorkOrderManager = (user) =>
  user.role === 'Dealer Admin' || user.operationalProfile === 'Dealership Manager';
const requireWorkOrderManager = (user) => {
  if (!isWorkOrderManager(user)) throw httpError(403, 'Only a Dealership Manager or Dealer Admin can perform this action');
};
router.get('/refurbishment-technicians', permit('workorders:manage_assigned'), async (req, res, next) => {
  try {
    requireWorkOrderManager(req.user);
    const technicians = await User.find(tenantFilter(req, {
      active: true,
      operationalProfile: 'Refurbishment Technician',
    })).select('name email').sort({ name: 1, _id: 1 }).lean();
    res.json(technicians);
  } catch (error) {
    next(error);
  }
});
const workOrderInput = z.object({
  vehicle: z.string(),
  acquisition: z.string().optional(),
  inspection: z.string().optional(),
  fault: z.string().optional(),
  title: z.string().min(2),
  description: z.string().optional(),
  priority: z.enum(['Low', 'Medium', 'High', 'Critical']).optional(),
  assignedTo: z.string().optional(),
  estimatedLabour: z.coerce.number().min(0).optional(),
  estimatedParts: z.coerce.number().min(0).optional(),
  notes: z.string().optional(),
  reinspectionRequired: z.boolean().optional(),
});
router.get('/work-orders', permit('workorders:view_assigned'), paginatedQuery(WorkOrder, (req) =>
  isWorkOrderManager(req.user) ? {} : { assignedTo: req.user.id }
));
router.get('/work-orders/eligible-vehicles', permit('workorders:manage_assigned'), async (req, res, next) => {
  try {
    requireWorkOrderManager(req.user);
    const acquisitions = await Acquisition.find(tenantFilter(req, { status: 'Purchased' }))
      .populate('vehicle')
      .sort({ updatedAt: -1 })
      .lean();
    res.json(acquisitions.map((acquisition) => acquisition.vehicle).filter(Boolean));
  } catch (error) {
    next(error);
  }
});
router.post('/work-orders', permit('workorders:manage_assigned'), async (req, res, next) => {
  try {
    requireWorkOrderManager(req.user);
    const input = workOrderInput.parse(req.body);
    const acquisition = await Acquisition.findOne(tenantFilter(req, { vehicle: input.vehicle, status: 'Purchased' }));
    if (!acquisition) throw httpError(400, 'Work orders require purchased inventory');
    if (input.assignedTo) {
      const technician = await User.findOne(tenantFilter(req, {
        _id: input.assignedTo,
        active: true,
        operationalProfile: 'Refurbishment Technician',
      }));
      if (!technician) throw httpError(400, 'Assign the job to an active Refurbishment Technician');
    }
    const workOrder = await WorkOrder.create({
      ...input, dealership: req.tenantId,
      acquisition: input.acquisition || acquisition.id,
      workOrderCode: id('WO'),
      status: input.assignedTo ? 'Assigned' : 'Open',
      history: [{ type: 'created', message: 'Work order created', actor: req.user.id }],
    });
    await Vehicle.findOneAndUpdate(tenantFilter(req, { _id: input.vehicle }), { lifecycle: 'Under Refurbishment' });
    res.status(201).json(workOrder);
  } catch (error) {
    next(error);
  }
});
router.patch('/work-orders/:id/assignment', permit('workorders:manage_assigned'), async (req, res, next) => {
  try {
    requireWorkOrderManager(req.user);
    const { assignedTo } = z.object({ assignedTo: z.string() }).parse(req.body);
    const [workOrder, technician] = await Promise.all([
      WorkOrder.findOne(tenantFilter(req, { _id: req.params.id, status: { $in: ['Open', 'Assigned'] } })),
      User.findOne(tenantFilter(req, {
        _id: assignedTo,
        active: true,
        operationalProfile: 'Refurbishment Technician',
      })),
    ]);
    if (!workOrder) throw httpError(404, 'Unstarted refurbishment work order not found');
    if (!technician) throw httpError(400, 'Select an active Refurbishment Technician');
    workOrder.assignedTo = technician.id;
    workOrder.status = 'Assigned';
    workOrder.history.push({
      type: 'assignment',
      message: `Assigned to refurbishment technician ${technician.name}`,
      actor: req.user.id,
    });
    await workOrder.save();
    res.json(workOrder);
  } catch (error) {
    next(error);
  }
});
router.post('/work-orders/from-inspection/:inspectionId', permit('workorders:manage_assigned'), async (req, res, next) => {
  try {
    requireWorkOrderManager(req.user);
    const inspection = await Inspection.findOne(tenantFilter(req, { _id: req.params.inspectionId }));
    if (!inspection) throw httpError(404, 'Inspection not found');
    const acquisition = await Acquisition.findOne(tenantFilter(req, { vehicle: inspection.vehicle, status: 'Purchased' }));
    if (!acquisition) throw httpError(400, 'Vehicle has not been purchased');
    const created = [];
    for (const finding of inspection.findings.filter((f) => ['Fail', 'Critical'].includes(f.result))) {
      created.push(
        await WorkOrder.create({
          dealership: req.tenantId, workOrderCode: id('WO'),
          vehicle: inspection.vehicle,
          acquisition: acquisition.id,
          inspection: inspection.id,
          fault: finding.title,
          title: finding.recommendedAction || `Repair: ${finding.title}`,
          description: finding.notes,
          priority: finding.result === 'Critical' ? 'Critical' : 'High',
          estimatedParts: finding.estimatedRepairCost || 0,
          reinspectionRequired: finding.result === 'Critical',
          history: [{ type: 'created', message: 'Generated from inspection finding', actor: req.user.id }],
        })
      );
    }
    await Vehicle.findOneAndUpdate(tenantFilter(req, { _id: inspection.vehicle }), { lifecycle: 'Under Refurbishment' });
    res.status(201).json(created);
  } catch (error) {
    next(error);
  }
});
router.get('/work-orders/:id', permit('workorders:view_assigned'), async (req, res, next) => {
  try {
    const workOrder = await WorkOrder.findOne(tenantFilter(req, { _id: req.params.id })).populate(
      'vehicle acquisition inspection assignedTo'
    );
    if (!workOrder) throw httpError(404, 'Work order not found');
    if (!ownOrDealer(req, workOrder.assignedTo)) throw httpError(403, 'Only the assigned technician may view this work order');
    res.json(workOrder);
  } catch (error) {
    next(error);
  }
});
router.patch('/work-orders/:id', permit('workorders:manage_assigned'), async (req, res, next) => {
  try {
    const body = z
      .object({
        status: z.enum(['In Progress', 'Waiting for Parts', 'Rework Required', 'Cancelled']).optional(),
        notes: z.string().optional(),
        evidence: z.array(z.string()).optional(),
        reinspectionRequired: z.boolean().optional(),
      })
      .parse(req.body);
    const workOrder = await WorkOrder.findOne(tenantFilter(req, { _id: req.params.id }));
    if (!workOrder) throw httpError(404, 'Work order not found');
    if (!ownOrDealer(req, workOrder.assignedTo)) throw httpError(403, 'Only the assigned technician may update this work order');
    if (body.status === 'In Progress' &&
      (workOrder.status !== 'Manager Approved' || workOrder.managerEstimateReview?.decision !== 'Approved'))
      throw httpError(409, 'The manager must approve the technician estimate before work can begin');
    Object.assign(workOrder, body);
    if (body.status === 'In Progress' && !workOrder.startedAt) workOrder.startedAt = new Date();
    workOrder.history.push({
      type: 'updated',
      message: `Work order updated${body.status ? `: ${body.status}` : ''}`,
      actor: req.user.id,
    });
    await workOrder.save();
    res.json(workOrder);
  } catch (error) {
    next(error);
  }
});
router.post('/work-orders/:id/technician-estimate', permit('workorders:manage_assigned'), async (req, res, next) => {
  try {
    const estimate = z.object({
      diagnosis: z.string().min(2),
      repairPlan: z.string().min(2),
      partsRequired: z.string().optional(),
      estimatedLabour: z.coerce.number().min(0),
      estimatedParts: z.coerce.number().min(0),
      estimatedDays: z.coerce.number().min(0),
      safetyNotes: z.string().optional(),
    }).parse(req.body);
    const workOrder = await WorkOrder.findOne(tenantFilter(req, { _id: req.params.id }));
    if (!workOrder) throw httpError(404, 'Work order not found');
    if (String(workOrder.assignedTo) !== String(req.user.id))
      throw httpError(403, 'Only the assigned refurbishment technician may submit this estimate');
    if (!['Assigned', 'Open', 'Estimate Revision Requested'].includes(workOrder.status))
      throw httpError(409, 'This work order is not awaiting a technician estimate');

    workOrder.estimatedLabour = estimate.estimatedLabour;
    workOrder.estimatedParts = estimate.estimatedParts;
    workOrder.technicianEstimate = {
      ...estimate,
      submittedAt: new Date(),
      submittedBy: req.user.id,
    };
    workOrder.status = 'Estimate Submitted';
    workOrder.history.push({ type: 'estimate', message: 'Technician submitted a refurbishment estimate for manager review', actor: req.user.id });
    await workOrder.save();
    res.json(workOrder);
  } catch (error) {
    next(error);
  }
});
router.post('/work-orders/:id/estimate-review', permit('workorders:manage_assigned'), async (req, res, next) => {
  try {
    requireWorkOrderManager(req.user);
    const review = z.object({
      decision: z.enum(['approve', 'request-revision']),
      reason: z.string().max(2000).optional(),
    }).parse(req.body);
    if (review.decision === 'request-revision' && !review.reason?.trim())
      throw httpError(400, 'Add a reason when requesting an estimate revision');
    const workOrder = await WorkOrder.findOne(tenantFilter(req, {
      _id: req.params.id,
      $or: [
        { status: 'Estimate Submitted' },
        {
          status: 'Completed',
          'technicianCompletion.readyForManager': { $ne: true },
          'technicianEstimate.submittedAt': { $exists: true },
        },
      ],
    }));
    if (!workOrder) throw httpError(404, 'Submitted technician estimate not found');

    const approved = review.decision === 'approve';
    const alreadyCompleted = workOrder.status === 'Completed';
    workOrder.managerEstimateReview = {
      decision: approved ? 'Approved' : 'Revision Requested',
      reason: review.reason?.trim() || '',
      reviewedAt: new Date(),
      reviewedBy: req.user.id,
    };
    workOrder.status = approved && alreadyCompleted ? 'Completed' : approved ? 'Manager Approved' : 'Estimate Revision Requested';
    workOrder.history.push({
      type: 'estimate-review',
      message: approved ? 'Manager approved the technician estimate' : `Manager requested estimate revision: ${review.reason.trim()}`,
      actor: req.user.id,
    });
    await workOrder.save();
    res.json(workOrder);
  } catch (error) {
    next(error);
  }
});
router.post('/work-orders/:id/complete-handover', permit('workorders:manage_assigned'), async (req, res, next) => {
  try {
    const completion = z.object({
      workCompleted: z.string().min(2),
      testResults: z.string().min(2),
      finalCondition: z.string().min(2),
      completionNotes: z.string().min(2),
      finalValueEstimate: z.coerce.number().positive(),
      readyForManager: z.literal(true),
    }).parse(req.body);
    const workOrder = await WorkOrder.findOne(tenantFilter(req, { _id: req.params.id }));
    if (!workOrder) throw httpError(404, 'Work order not found');
    if (String(workOrder.assignedTo) !== String(req.user.id))
      throw httpError(403, 'Only the assigned refurbishment technician may submit this handover');
    const legacyCompleted = workOrder.status === 'Completed' && !workOrder.technicianCompletion?.readyForManager;
    if ((workOrder.status !== 'In Progress' && !legacyCompleted) ||
      workOrder.managerEstimateReview?.decision !== 'Approved')
      throw httpError(409, 'Start the manager-approved refurbishment job before submitting completed work');

    workOrder.technicianCompletion = {
      ...completion,
      submittedAt: new Date(),
      submittedBy: req.user.id,
    };
    workOrder.status = 'Completed';
    workOrder.completedAt = new Date();
    workOrder.history.push({
      type: 'technician-handover',
      message: `Refurbishment completed; technician final-value estimate: ${completion.finalValueEstimate}`,
      actor: req.user.id,
    });
    await workOrder.save();
    res.json(workOrder);
  } catch (error) {
    next(error);
  }
});
router.post('/work-orders/:id/expenses', permit('workorders:manage_assigned'), async (req, res, next) => {
  try {
    const expense = z
      .object({
        type: z.enum(['Parts', 'Labour', 'Other']),
        description: z.string().min(2),
        amount: z.coerce.number().min(0),
        reference: z.string().optional(),
      })
      .parse(req.body);
    const workOrder = await WorkOrder.findOne(tenantFilter(req, { _id: req.params.id }));
    if (!workOrder) throw httpError(404, 'Work order not found');
    if (!ownOrDealer(req, workOrder.assignedTo)) throw httpError(403, 'Only the assigned technician may record expenses');
    workOrder.expenses.push({ ...expense, recordedBy: req.user.id });
    if (expense.type === 'Labour') workOrder.actualLabour += expense.amount;
    if (expense.type === 'Parts') workOrder.actualParts += expense.amount;
    workOrder.history.push({
      type: 'expense',
      message: `${expense.type} expense recorded`,
      actor: req.user.id,
    });
    await workOrder.save();
    res.status(201).json(workOrder);
  } catch (error) {
    next(error);
  }
});
router.post('/work-orders/:id/manager-handover', permit('workorders:manage_assigned'), async (req, res, next) => {
  try {
    requireWorkOrderManager(req.user);
    const { phase } = z.object({ phase: z.enum(['allocated', 'quality-passed']) }).parse(req.body);
    const workOrder = await WorkOrder.findOne(tenantFilter(req, {
      _id: req.params.id,
      status: 'Completed',
      'technicianCompletion.readyForManager': true,
      'technicianCompletion.finalValueEstimate': { $gt: 0 },
    }));
    if (!workOrder) throw httpError(404, 'Completed work order not found');
    const vehicle = await Vehicle.findOne(tenantFilter(req, { _id: workOrder.vehicle }));
    if (!vehicle) throw httpError(404, 'Work-order vehicle not found');
    const sellingSlot = await ParkingSlot.findOne(tenantFilter(req, {
      _id: vehicle.currentLocation,
      activeVehicle: vehicle.id,
      status: 'Occupied',
      type: 'selling',
      parkingLot: { $exists: true },
      'layout.x': { $exists: true },
    }));
    if (!sellingSlot) throw httpError(409, 'Move the vehicle to an occupied drawn Selling plot before completing this handover');

    if (phase === 'allocated') {
      workOrder.managerHandover = {
        ...(workOrder.managerHandover?.toObject?.() || workOrder.managerHandover || {}),
        sellingSlot: sellingSlot.id,
        allocatedAt: new Date(),
        allocatedBy: req.user.id,
        qualityStatus: workOrder.managerHandover?.qualityStatus || 'Pending',
      };
    } else {
      const qualityCheck = await QualityCheck.findOne(tenantFilter(req, { vehicle: vehicle.id, status: 'Pass' })).sort({ reviewedAt: -1, updatedAt: -1 });
      if (!qualityCheck) throw httpError(409, 'Pass final quality control before completing the handover');
      workOrder.managerHandover = {
        ...(workOrder.managerHandover?.toObject?.() || workOrder.managerHandover || {}),
        sellingSlot: sellingSlot.id,
        allocatedAt: workOrder.managerHandover?.allocatedAt || new Date(),
        allocatedBy: workOrder.managerHandover?.allocatedBy || req.user.id,
        qualityStatus: 'Passed',
        qualityCheck: qualityCheck.id,
        qualityPassedAt: new Date(),
        qualityPassedBy: req.user.id,
      };
    }
    workOrder.history.push({
      type: 'manager-handover',
      message: phase === 'allocated' ? `Vehicle allocated to Selling plot ${sellingSlot.code}` : 'Manager handover and final quality control completed',
      actor: req.user.id,
    });
    await workOrder.save();
    res.json(workOrder);
  } catch (error) {
    next(error);
  }
});
router.post('/work-orders/:id/scope', permit('workorders:manage_assigned'), async (req, res, next) => {
  try {
    requireWorkOrderManager(req.user);
    const change = z
      .object({
        reason: z.string().min(3),
        description: z.string().min(3),
        estimatedLabour: z.coerce.number().min(0).optional(),
        estimatedParts: z.coerce.number().min(0).optional(),
      })
      .parse(req.body);
    const workOrder = await WorkOrder.findOne(tenantFilter(req, { _id: req.params.id }));
    if (!workOrder) throw httpError(404, 'Work order not found');
    if (change.estimatedLabour !== undefined) workOrder.estimatedLabour = change.estimatedLabour;
    if (change.estimatedParts !== undefined) workOrder.estimatedParts = change.estimatedParts;
    workOrder.scopeChanges.push({
      reason: change.reason,
      description: change.description,
      authorisedBy: req.user.id,
    });
    workOrder.history.push({ type: 'scope change', message: change.reason, actor: req.user.id });
    await workOrder.save();
    res.json(workOrder);
  } catch (error) {
    next(error);
  }
});
router.get('/quality-checks', permit('qa:review'), paginatedQuery(QualityCheck));
router.post('/quality-checks', permit('qa:review'), async (req, res, next) => {
  try {
    const body = z
      .object({
        vehicle: z.string(),
        assignedTo: z.string().optional(),
        checks: z.array(z.object({ title: z.string().min(2), required: z.boolean().optional() })).min(1),
      })
      .parse(req.body);
    const incomplete = await WorkOrder.exists({
      ...tenantFilter(req), vehicle: body.vehicle,
      status: { $nin: ['Completed', 'Cancelled'] },
    });
    if (incomplete)
      throw httpError(400, 'Complete or cancel all applicable work orders before final quality control');
    res.status(201).json(
      await QualityCheck.create({
        ...body, assignedTo: body.assignedTo || req.user.id, dealership: req.tenantId,
        history: [{ type: 'assigned', message: 'Final quality control assigned', actor: req.user.id }],
      })
    );
  } catch (error) {
    next(error);
  }
});
router.patch('/quality-checks/:id', permit('qa:review'), async (req, res, next) => {
  try {
    const body = z
      .object({
        checks: z
          .array(
            z.object({
              title: z.string(),
              required: z.boolean().optional(),
              passed: z.boolean(),
              notes: z.string().optional(),
              evidence: z.array(z.string()).optional(),
            })
          )
          .optional(),
        status: z.enum(['In Progress']).optional(),
      })
      .parse(req.body);
    body.assignedTo = body.assignedTo || req.user.id;
    const qa = await QualityCheck.findOne(tenantFilter(req, { _id: req.params.id }));
    if (!qa) throw httpError(404, 'Quality check not found');
    Object.assign(qa, body);
    await qa.save();
    res.json(qa);
  } catch (error) {
    next(error);
  }
});
router.post('/quality-checks/:id/decision', permit('qa:review'), async (req, res, next) => {
  try {
    const { passed, note } = z
      .object({ passed: z.boolean(), note: z.string().max(2000).optional() })
      .parse(req.body);
    const qa = await QualityCheck.findOne(tenantFilter(req, { _id: req.params.id }));
    if (!qa) throw httpError(404, 'Quality check not found');
    const open = await WorkOrder.exists(tenantFilter(req, {
      vehicle: qa.vehicle,
      status: { $nin: ['Completed', 'Cancelled'] },
    }));
    const critical = await WorkOrder.exists(tenantFilter(req, {
      vehicle: qa.vehicle,
      priority: 'Critical',
      status: { $ne: 'Completed' },
    }));
    const missingTechnicianHandover = await WorkOrder.exists(tenantFilter(req, {
      vehicle: qa.vehicle,
      status: 'Completed',
      $or: [
        { 'technicianCompletion.readyForManager': { $ne: true } },
        { 'technicianCompletion.finalValueEstimate': { $lte: 0 } },
      ],
    }));
    const failedRequired = qa.checks.some((c) => c.required && !c.passed);
    if (passed && (open || critical || failedRequired || missingTechnicianHandover))
      throw httpError(400, 'Complete all technician handovers with final-value estimates and pass required quality checks');
    qa.status = passed ? 'Pass' : 'Rework Required';
    qa.workOrdersClosed = !open;
    qa.criticalFaultsResolved = !critical;
    qa.safetyChecksPassed = !failedRequired;
    qa.reviewedBy = req.user.id;
    qa.reviewedAt = new Date();
    qa.history.push({
      type: 'decision',
      message: passed ? 'Quality control passed' : `Quality control failed${note ? `: ${note}` : ''}`,
      actor: req.user.id,
    });
    await qa.save();
    await Vehicle.findOneAndUpdate(tenantFilter(req, { _id: qa.vehicle }), {
      lifecycle: passed ? 'Ready for Sale' : 'Under Refurbishment',
    });
    if (!passed)
      await WorkOrder.updateMany(
        tenantFilter(req, { vehicle: qa.vehicle, status: 'Completed', reinspectionRequired: true }),
        { $set: { status: 'Rework Required' } }
      );
    res.json(qa);
  } catch (error) {
    next(error);
  }
});
export default router;
