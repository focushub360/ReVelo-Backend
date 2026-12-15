import { Router } from 'express';
import multer from 'multer';
import { z } from 'zod';
import { Acquisition } from '../models/acquisition.js';
import { AcquisitionOffer } from '../models/acquisitionOffer.js';
import { Enquiry } from '../models/enquiry.js';
import { Vehicle } from '../models/vehicle.js';
import { Document } from '../models/document.js';
import { Inspection } from '../models/inspection.js';
import { ParkingSlot } from '../models/parkingSlot.js';
import { WorkOrder } from '../models/workOrder.js';
import { QualityCheck } from '../models/qualityCheck.js';
import { permit } from '../middleware/permit.js';
import { id, httpError } from '../utils/core.js';
import { paginatedQuery } from '../utils/pagination.js';
import { documentEligibility } from '../services/lifecycleService.js';
import { getInspectionEligibility, purchaseInspectionBlockReason } from '../services/acquisitionEligibility.js';
import { storageProvider } from '../storage/privateStorage.js';
import { tenantFilter } from '../middleware/tenant.js';
const router = Router();
const paymentProofUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 10 * 1024 * 1024, files: 1 },
});
const money = z.coerce.number().min(0);
const input = z.object({
  vehicle: z.string(),
  enquiry: z.string().optional(),
  proposedPrice: money,
  refurbishmentEstimate: money.optional(),
  transactionCosts: money.optional(),
  holdingCosts: money.optional(),
  expectedResale: money,
  financeClearanceRequired: z.boolean().optional(),
});
async function eligibility(vehicle, req) {
  const [documents, inspections] = await Promise.all([
    documentEligibility(vehicle, req?.tenantId),
    Inspection.find(tenantFilter(req, { vehicle })).sort({ createdAt: -1 }),
  ]);
  const inspectionChecks = getInspectionEligibility(inspections);
  return {
    documentEligible: documents.eligible,
    missingDocuments: documents.missing,
    ...inspectionChecks,
    inspections,
  };
}
function snapshot(acquisition, check, user, reason) {
  const expectedPurchasePrice = acquisition.proposedPrice || 0,
    estimatedRepairs = acquisition.refurbishmentEstimate || 0,
    transactionCosts = acquisition.transactionCosts || 0,
    holdingCosts = acquisition.holdingCosts || 0,
    expectedResale = acquisition.expectedResale || 0,
    estimatedTotalCost = expectedPurchasePrice + estimatedRepairs + transactionCosts + holdingCosts;
  return {
    expectedPurchasePrice,
    estimatedRepairs,
    transactionCosts,
    holdingCosts,
    expectedResale,
    estimatedTotalCost,
    projectedProfit: expectedResale - estimatedTotalCost,
    criticalFaultCount: check.criticalFaults.length,
    documentEligible: check.documentEligible,
    createdBy: user,
    reason,
  };
}
router.get('/acquisitions', permit('acquisitions'), paginatedQuery(Acquisition));
router.post('/acquisitions', permit('acquisitions'), async (req, res, next) => {
  try {
    const data = input.parse(req.body);
    if (!(await Vehicle.exists(tenantFilter(req, { _id: data.vehicle })))) throw httpError(404, 'Vehicle not found');
    if (data.enquiry && !(await Enquiry.exists(tenantFilter(req, { _id: data.enquiry, vehicle: data.vehicle, type: 'seller' })))) throw httpError(400, 'Seller enquiry does not belong to this vehicle');
    const existing = await Acquisition.findOne(tenantFilter(req, { vehicle: data.vehicle }));
    if (existing) throw httpError(409, 'An acquisition already exists for this vehicle');
    const check = await eligibility(data.vehicle, req);
    const acquisition = await Acquisition.create({
      ...data, dealership: req.tenantId,
      status: 'Valuation Requested',
      valuationSnapshots: [snapshot(data, check, req.user.id, 'Initial valuation')],
      history: [{ type: 'created', message: 'Acquisition valuation created', actor: req.user.id }],
    });
    res.status(201).json({ acquisition, eligibility: check });
  } catch (error) {
    next(error);
  }
});
router.get('/acquisitions/:id', permit('acquisitions'), async (req, res, next) => {
  try {
    const acquisition = await Acquisition.findOne(tenantFilter(req, { _id: req.params.id })).populate('vehicle enquiry');
    if (!acquisition) throw httpError(404, 'Acquisition not found');
    const [check, offers] = await Promise.all([
      eligibility(acquisition.vehicle.id, req),
      AcquisitionOffer.find({ dealership: req.tenantId, acquisition: acquisition.id }).sort({ createdAt: -1 }),
    ]);
    res.json({ acquisition, eligibility: check, offers });
  } catch (error) {
    next(error);
  }
});
router.delete('/acquisitions/:id', permit('acquisitions'), async (req, res, next) => {
  try {
    const acquisition = await Acquisition.findOne(tenantFilter(req, { _id: req.params.id }));
    if (!acquisition) throw httpError(404, 'Acquisition not found');
    if (['Offer Accepted', 'Purchase Pending', 'Purchased'].includes(acquisition.status))
      throw httpError(409, 'An accepted or completed purchase cannot be deleted');
    const hasOffers = await AcquisitionOffer.exists({
      dealership: req.tenantId,
      acquisition: acquisition.id,
    });
    if (hasOffers || acquisition.payments.length)
      throw httpError(409, 'An acquisition with offers or payments cannot be deleted');
    await acquisition.deleteOne();
    res.status(204).end();
  } catch (error) {
    next(error);
  }
});
router.post('/acquisitions/:id/valuation', permit('acquisitions'), async (req, res, next) => {
  try {
    const values = z
      .object({
        proposedPrice: money,
        refurbishmentEstimate: money,
        transactionCosts: money,
        holdingCosts: money,
        expectedResale: money,
        reason: z.string().min(3),
      })
      .parse(req.body);
    const acquisition = await Acquisition.findOne(tenantFilter(req, { _id: req.params.id }));
    if (!acquisition) throw httpError(404, 'Acquisition not found');
    if (!['Valuation Requested', 'On Hold', 'Reinspection Requested', 'Revised Valuation Requested', 'Approved for Negotiation'].includes(acquisition.status))
      throw httpError(409, 'Valuation cannot be edited after negotiation or purchase begins');
    if (await AcquisitionOffer.exists({ dealership: req.tenantId, acquisition: acquisition.id }))
      throw httpError(409, 'Valuation cannot be edited after an offer has been created');
    Object.assign(acquisition, values);
    if (acquisition.status !== 'Valuation Requested') acquisition.status = 'Revised Valuation Requested';
    const check = await eligibility(acquisition.vehicle, req);
    acquisition.valuationSnapshots.push(snapshot(acquisition, check, req.user.id, values.reason));
    acquisition.history.push({
      type: 'valuation',
      message: `Valuation snapshot recorded: ${values.reason}`,
      actor: req.user.id,
    });
    await acquisition.save();
    res.json({ acquisition, eligibility: check });
  } catch (error) {
    next(error);
  }
});
router.post('/acquisitions/:id/decision', permit('acquisitions'), async (req, res, next) => {
  try {
    const { action, reason } = z
      .object({
        action: z.enum(['approve', 'reject', 'hold', 'reinspection', 'revalue']),
        reason: z.string().min(3).max(2000),
      })
      .parse(req.body);
    const acquisition = await Acquisition.findOne(tenantFilter(req, { _id: req.params.id }));
    if (!acquisition) throw httpError(404, 'Acquisition not found');
    const map = {
      approve: 'Approved for Negotiation',
      reject: 'Rejected',
      hold: 'On Hold',
      reinspection: 'Reinspection Requested',
      revalue: 'Revised Valuation Requested',
    };
    acquisition.status = map[action];
    acquisition.decisionReason = reason;
    acquisition.history.push({ type: 'decision', message: `${map[action]}: ${reason}`, actor: req.user.id });
    await acquisition.save();
    if (action === 'reject')
      await Vehicle.findOneAndUpdate(tenantFilter(req, { _id: acquisition.vehicle }), { lifecycle: 'Acquisition Rejected' });
    res.json(acquisition);
  } catch (error) {
    next(error);
  }
});
router.post('/acquisitions/:id/offers', permit('acquisitions'), async (req, res, next) => {
  try {
    const { amount, expiresAt } = z
      .object({ amount: money, expiresAt: z.coerce.date().optional() })
      .parse(req.body);
    const acquisition = await Acquisition.findOne(tenantFilter(req, { _id: req.params.id }));
    if (!acquisition || acquisition.status !== 'Approved for Negotiation')
      throw httpError(400, 'Acquisition is not approved for negotiation');
    const previous = await AcquisitionOffer.findOne({
      dealership: req.tenantId, acquisition: acquisition.id,
      status: { $in: ['Draft', 'Sent'] },
    }).sort({ createdAt: -1 });
    if (previous) {
      previous.status = 'Withdrawn';
      await previous.save();
    }
    const offer = await AcquisitionOffer.create({
      dealership: req.tenantId,
      acquisition: acquisition.id,
      amount,
      expiresAt,
      status: 'Sent',
      createdBy: req.user.id,
      previousOffer: previous?.id,
      history: [{ type: 'sent', message: 'Offer sent to seller', actor: req.user.id }],
    });
    acquisition.history.push({ type: 'offer', message: `Offer created: ${amount}`, actor: req.user.id });
    await acquisition.save();
    res.status(201).json(offer);
  } catch (error) {
    next(error);
  }
});
router.post('/acquisitions/:id/payment-proof', permit('acquisitions'), paymentProofUpload.single('file'), async (req, res, next) => {
  try {
    if (!req.file) throw httpError(400, 'A payment proof file is required');
    const acquisition = await Acquisition.findOne(tenantFilter(req, { _id: req.params.id }));
    if (!acquisition) throw httpError(404, 'Acquisition not found');
    if (acquisition.status !== 'Offer Accepted') throw httpError(409, 'Payment proof can only be uploaded for an accepted offer');
    const stored = await storageProvider.save(req.file.buffer);
    acquisition.paymentProof = {
      ...stored,
      originalName: req.file.originalname.replace(/[\\/]/g, '_').slice(0, 180),
      size: req.file.size,
      uploadedAt: new Date(),
      uploadedBy: req.user.id,
    };
    acquisition.history.push({
      type: 'payment-proof',
      message: 'Purchase payment proof uploaded',
      actor: req.user.id,
    });
    await acquisition.save();
    res.status(201).json({
      proof: {
        storageKey: stored.storageKey,
        originalName: acquisition.paymentProof.originalName,
        mimeType: stored.mimeType,
        size: req.file.size,
      },
    });
  } catch (error) {
    next(error);
  }
});
router.get('/acquisitions/:id/payment-proof', permit('acquisitions'), async (req, res, next) => {
  try {
    const acquisition = await Acquisition.findOne(tenantFilter(req, { _id: req.params.id }));
    if (!acquisition) throw httpError(404, 'Acquisition not found');
    const proof = acquisition.payments.at(-1)?.proof;
    if (!proof?.storageKey) throw httpError(404, 'Payment proof not found');
    const file = await storageProvider.read(proof.storageKey);
    res.set({
      'Cache-Control': 'private, no-store',
      'Content-Disposition': `inline; filename="${proof.storageKey}"`,
      'X-Content-Type-Options': 'nosniff',
    }).type(proof.mimeType).send(file);
  } catch (error) {
    next(error);
  }
});
router.post('/acquisition-offers/:id/respond', permit('acquisitions'), async (req, res, next) => {
  try {
    const { accepted, note } = z
      .object({ accepted: z.boolean(), note: z.string().max(2000).optional() })
      .parse(req.body);
    const offer = await AcquisitionOffer.findOne({ _id: req.params.id, dealership: req.tenantId });
    if (!offer || offer.status !== 'Sent') throw httpError(400, 'Offer cannot be responded to');
    offer.status = accepted ? 'Accepted' : 'Rejected';
    offer.sellerResponseAt = new Date();
    offer.responseNote = note;
    offer.history.push({
      type: 'response',
      message: accepted ? 'Seller accepted offer' : 'Seller rejected offer',
      actor: req.user.id,
    });
    await offer.save();
    const acquisition = await Acquisition.findOne(tenantFilter(req, { _id: offer.acquisition }));
    if (!acquisition) throw httpError(404, 'Offer not found');
    acquisition.status = accepted ? 'Offer Accepted' : 'Approved for Negotiation';
    if (accepted) acquisition.agreedPrice = offer.amount;
    acquisition.history.push({
      type: 'offer response',
      message: offer.history.at(-1).message,
      actor: req.user.id,
    });
    await acquisition.save();
    res.json({ offer, acquisition });
  } catch (error) {
    next(error);
  }
});
router.post('/acquisitions/:id/purchase', permit('acquisitions'), async (req, res, next) => {
  try {
    const body = z
      .object({
        paymentReference: z.string().min(2),
        paymentAmount: money,
        financeClearanceConfirmed: z.boolean().optional(),
        purchaseAgreementConfirmed: z.boolean(),
        idempotencyKey: z.string().min(8).max(100),
      })
      .parse(req.body);
    const acquisition = await Acquisition.findOne(tenantFilter(req, { _id: req.params.id }));
    if (!acquisition) throw httpError(404, 'Acquisition not found');
    if (acquisition.status === 'Purchased') {
      if (acquisition.purchaseReference === body.idempotencyKey) return res.json(acquisition);
      throw httpError(409, 'Purchase already completed');
    }
    if (acquisition.status !== 'Offer Accepted') throw httpError(400, 'Seller offer acceptance is required');
    if (!acquisition.paymentProof?.storageKey) throw httpError(400, 'Upload payment proof before completing the purchase');
    const check = await eligibility(acquisition.vehicle, req);
    if (!check.documentEligible)
      throw httpError(400, `Required documents are incomplete: ${check.missingDocuments.join(', ')}`);
    const inspectionBlockReason = purchaseInspectionBlockReason(check);
    if (inspectionBlockReason) throw httpError(400, inspectionBlockReason);
    if (acquisition.financeClearanceRequired) {
      const clearance = await Document.exists({
        ...tenantFilter(req), vehicle: acquisition.vehicle,
        status: 'Verified',
        category: /clearance|noc|hypothecation/i,
      });
      if (!body.financeClearanceConfirmed || !clearance)
        throw httpError(400, 'Verified finance-clearance evidence and confirmation are required');
    }
    if (!body.purchaseAgreementConfirmed) throw httpError(400, 'Purchase agreement confirmation is required');
    acquisition.financeClearanceConfirmed = !!body.financeClearanceConfirmed;
    acquisition.purchaseAgreementConfirmed = true;
    acquisition.status = 'Purchased';
    acquisition.purchaseDate = new Date();
    acquisition.purchaseReference = body.idempotencyKey;
    const proof = acquisition.paymentProof.toObject();
    acquisition.payments.push({
      amount: body.paymentAmount,
      reference: body.paymentReference,
      proof,
      by: req.user.id,
    });
    acquisition.paymentProof = undefined;
    acquisition.history.push({ type: 'purchase', message: 'Purchase completed', actor: req.user.id });
    await acquisition.save();
    await Vehicle.findOneAndUpdate(tenantFilter(req, { _id: acquisition.vehicle }), { lifecycle: 'Purchased Inventory' });
    res.json(acquisition);
  } catch (error) {
    next(error);
  }
});
router.post('/acquisitions/:id/handover', permit('acquisitions'), async (req, res, next) => {
  try {
    const { notes, releaseParking } = z
      .object({ notes: z.string().min(3), releaseParking: z.boolean().optional() })
      .parse(req.body);
    const acquisition = await Acquisition.findOne(tenantFilter(req, { _id: req.params.id }));
    if (!acquisition || acquisition.status !== 'Rejected')
      throw httpError(400, 'Only rejected acquisitions can be handed over');
    acquisition.handover = { completed: true, notes, at: new Date(), by: req.user.id };
    await acquisition.save();
    if (releaseParking) {
      const vehicle = await Vehicle.findOne(tenantFilter(req, { _id: acquisition.vehicle }));
      if (vehicle?.currentLocation) {
        await ParkingSlot.findOneAndUpdate(tenantFilter(req, { _id: vehicle.currentLocation }), {
          $set: { status: 'Available' },
          $unset: { activeVehicle: 1, occupiedAt: 1 },
        });
        await Vehicle.findOneAndUpdate(tenantFilter(req, { _id: vehicle.id }), { $unset: { currentLocation: 1 } });
      }
    }
    res.json(acquisition);
  } catch (error) {
    next(error);
  }
});

router.get('/pricing-candidates', permit('sales'), async (req, res, next) => {
  try {
    const acquisitions = await Acquisition.find(tenantFilter(req, { status: 'Purchased' }))
      .populate('vehicle')
      .sort({ updatedAt: -1 });
    const candidates = await Promise.all(acquisitions.filter((acquisition) => acquisition.vehicle).map(async (acquisition) => {
      const [orders, quality] = await Promise.all([
        WorkOrder.find(tenantFilter(req, { vehicle: acquisition.vehicle.id })),
        QualityCheck.findOne(tenantFilter(req, { vehicle: acquisition.vehicle.id })).sort({ reviewedAt: -1, updatedAt: -1 }),
      ]);
      const refurbishment = orders.reduce((total, order) => {
        total.labour += Number(order.actualLabour || 0);
        total.parts += Number(order.actualParts || 0);
        total.other += (order.expenses || []).reduce((sum, expense) => sum + (expense.type === 'Other' ? Number(expense.amount || 0) : 0), 0);
        return total;
      }, { labour: 0, parts: 0, other: 0 });
      refurbishment.total = refurbishment.labour + refurbishment.parts + refurbishment.other;
      const completedEstimate = orders
        .filter((order) => order.technicianCompletion?.readyForManager && Number(order.technicianCompletion.finalValueEstimate) > 0)
        .sort((a, b) => new Date(b.technicianCompletion.submittedAt || 0) - new Date(a.technicianCompletion.submittedAt || 0))[0];
      const totalInvestment = Number(acquisition.agreedPrice || acquisition.proposedPrice || 0) + refurbishment.total;
      const eligible = acquisition.vehicle.lifecycle === 'Ready for Sale' && quality?.status === 'Pass';
      return {
        acquisition,
        vehicle: acquisition.vehicle,
        refurbishment,
        totalInvestment,
        technicianFinalValueEstimate: completedEstimate?.technicianCompletion.finalValueEstimate || null,
        qualityStatus: quality?.status || 'Not started',
        eligible,
      };
    }));
    res.json(candidates);
  } catch (error) {
    next(error);
  }
});

router.patch('/acquisitions/:id/pricing', permit('sales'), async (req, res, next) => {
  try {
    const pricing = z.object({
      targetMargin: money,
      marketAdjustment: z.coerce.number(),
      finalListingPrice: z.coerce.number().positive(),
      minimumNegotiablePrice: z.coerce.number().positive(),
    }).parse(req.body);
    if (pricing.minimumNegotiablePrice > pricing.finalListingPrice)
      throw httpError(400, 'Minimum negotiable price cannot be higher than the final listing price');
    const acquisition = await Acquisition.findOne(tenantFilter(req, { _id: req.params.id, status: 'Purchased' }));
    if (!acquisition) throw httpError(404, 'Purchased acquisition not found');
    const [vehicle, quality] = await Promise.all([
      Vehicle.findOne(tenantFilter(req, { _id: acquisition.vehicle })),
      QualityCheck.findOne(tenantFilter(req, { vehicle: acquisition.vehicle })).sort({ reviewedAt: -1, updatedAt: -1 }),
    ]);
    if (!vehicle || vehicle.lifecycle !== 'Ready for Sale' || quality?.status !== 'Pass')
      throw httpError(400, 'Final quality must pass before a listing price can be set');
    acquisition.pricing = { ...pricing, finalisedAt: new Date(), finalisedBy: req.user.id };
    acquisition.history.push({ type: 'pricing', message: `Final listing price set: ${pricing.finalListingPrice}`, actor: req.user.id });
    await acquisition.save();
    vehicle.publicListing = {
      ...(vehicle.publicListing?.toObject?.() || vehicle.publicListing || {}),
      status: vehicle.publicListing?.status || 'Draft',
      price: pricing.finalListingPrice,
    };
    await vehicle.save();
    res.json({ acquisition, vehicle });
  } catch (error) {
    next(error);
  }
});
export default router;
