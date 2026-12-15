import mongoose from 'mongoose';
import { stamped, activitySchema } from './activity.js';
const enquirySchema = new mongoose.Schema(
    {
      dealership: { type: mongoose.Schema.Types.ObjectId, ref: 'Dealership', index: true },
      enquiryCode: { type: String, unique: true },
      publicTrackingTokenHash: { type: String, select: false },
      type: { type: String, enum: ['seller', 'buyer'], default: 'seller' },
      vehicle: { type: mongoose.Schema.Types.ObjectId, ref: 'Vehicle', required: true },
      person: { type: mongoose.Schema.Types.ObjectId, ref: 'Person', required: true },
      status: { type: String, default: 'Open', index: true },
      source: String,
      receivedAt: { type: Date, default: Date.now },
      askingPrice: Number,
      offer: Number,
      declaredAccidentHistory: String,
      serviceHistory: String,
      initialCondition: String,
      photos: [String],
      assignedTo: { type: mongoose.Schema.Types.ObjectId, ref: 'User', index: true },
      contactedAt: Date,
      contactedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
      contactNotes: String,
      followUp: Date,
      nextAction: String,
      notes: String,
      publicSubmission: {
        registration: String,
        nearestLocation: { city: String, state: String },
        address: { line1: String, locality: String, city: String, state: String, postalCode: String },
        ownerCount: Number,
        isFirstOwner: Boolean,
        rcAvailable: Boolean,
        insuranceRenewalDate: Date,
        hasActiveLoan: Boolean,
        loanProvider: String,
        consentToContact: Boolean,
        customFields: [{ fieldId: String, label: String, value: mongoose.Schema.Types.Mixed }],
        verificationTokenHash: { type: String, select: false },
        verificationExpiresAt: Date,
        verificationCompletedTokenHash: { type: String, select: false },
        verificationCompletedAt: Date,
        verificationDeclaration: {
          hasLoan: Boolean,
          loanProvider: String,
          loanReference: String,
          outstandingAmount: { type: Number, min: 0 },
          previousOwners: [{ name: String, phone: String, address: String }],
          submittedAt: Date,
        },
        proofStatus: {
          type: String,
          enum: ['Not Requested', 'Requested', 'Submitted', 'Verified', 'Mismatch', 'On Hold', 'Rejected'],
          default: 'Not Requested',
        },
      },
      history: [activitySchema],
    },
    stamped
);

enquirySchema.index({ publicTrackingTokenHash: 1 }, { unique: true, sparse: true });
enquirySchema.index({ 'publicSubmission.verificationTokenHash': 1 }, { unique: true, sparse: true });
enquirySchema.index({ 'publicSubmission.verificationCompletedTokenHash': 1 }, { unique: true, sparse: true });
enquirySchema.index({ dealership: 1, type: 1, receivedAt: -1 });

enquirySchema.index(
  { 'publicSubmission.registration': 1 },
  {
    unique: true,
    partialFilterExpression: {
      source: 'Public sell-your-car form',
      'publicSubmission.registration': { $type: 'string' },
    },
  }
);

export const Enquiry = mongoose.model('Enquiry', enquirySchema);
