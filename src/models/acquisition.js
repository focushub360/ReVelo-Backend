import mongoose from 'mongoose';
import { stamped, activitySchema } from './activity.js';
const snapshotSchema = new mongoose.Schema(
  {
    expectedPurchasePrice: Number,
    estimatedRepairs: Number,
    transactionCosts: Number,
    holdingCosts: Number,
    expectedResale: Number,
    estimatedTotalCost: Number,
    projectedProfit: Number,
    criticalFaultCount: Number,
    documentEligible: Boolean,
    createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    reason: String,
    at: { type: Date, default: Date.now },
  },
  { _id: true }
);
const paymentProofSchema = new mongoose.Schema(
  {
    storageKey: { type: String, required: true },
    originalName: String,
    extension: String,
    mimeType: { type: String, enum: ['application/pdf', 'image/jpeg', 'image/png'] },
    size: Number,
    uploadedAt: Date,
    uploadedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  },
  { _id: false }
);
export const Acquisition = mongoose.model(
  'Acquisition',
  new mongoose.Schema(
    {
      dealership: { type: mongoose.Schema.Types.ObjectId, ref: 'Dealership', index: true },
      vehicle: { type: mongoose.Schema.Types.ObjectId, ref: 'Vehicle', required: true, unique: true },
      enquiry: { type: mongoose.Schema.Types.ObjectId, ref: 'Enquiry' },
      proposedPrice: Number,
      refurbishmentEstimate: { type: Number, default: 0 },
      transactionCosts: { type: Number, default: 0 },
      holdingCosts: { type: Number, default: 0 },
      expectedResale: Number,
      status: {
        type: String,
        enum: [
          'Draft',
          'Valuation Requested',
          'Approved for Negotiation',
          'On Hold',
          'Rejected',
          'Reinspection Requested',
          'Revised Valuation Requested',
          'Offer Accepted',
          'Purchase Pending',
          'Purchased',
        ],
        default: 'Draft',
        index: true,
      },
      decisionReason: String,
      financeClearanceRequired: { type: Boolean, default: false },
      financeClearanceConfirmed: { type: Boolean, default: false },
      purchaseAgreementConfirmed: { type: Boolean, default: false },
      paymentProof: paymentProofSchema,
      agreedPrice: Number,
      purchaseDate: Date,
      purchaseReference: { type: String, unique: true, sparse: true },
      pricing: {
        targetMargin: { type: Number, min: 0 },
        marketAdjustment: { type: Number, default: 0 },
        finalListingPrice: { type: Number, min: 0 },
        minimumNegotiablePrice: { type: Number, min: 0 },
        finalisedAt: Date,
        finalisedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
      },
      handover: {
        completed: Boolean,
        notes: String,
        at: Date,
        by: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
      },
      payments: [
        {
          amount: Number,
          reference: String,
          proof: paymentProofSchema,
          status: { type: String, default: 'Recorded' },
          at: { type: Date, default: Date.now },
          by: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
        },
      ],
      valuationSnapshots: [snapshotSchema],
      history: [activitySchema],
    },
    stamped
  )
);
