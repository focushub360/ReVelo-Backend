import { Router } from 'express';
import multer from 'multer';
import rateLimit from 'express-rate-limit';
import { z } from 'zod';
import { Appointment, Dealership, DealerApplication, Document, DocumentRequirement, Enquiry, Person, Vehicle } from '../models/index.js';
import { storageProvider } from '../storage/privateStorage.js';
import { httpError, id } from '../utils/core.js';
import { hashPublicSellerVerificationToken, isPublicSellerVerificationToken } from '../services/publicSellerVerification.js';
import { isDemoListing, publicListingFilter } from '../services/publicListingPolicy.js';
import {
  createPublicEnquiryTrackingToken,
  hashPublicEnquiryTrackingToken,
  isPublicEnquiryTrackingToken,
} from '../services/publicEnquiryTracking.js';

const router = Router();
const listingFilter = publicListingFilter;
const verificationUpload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 10 * 1024 * 1024, files: 1 } });
const verificationEnquiry = async (rawToken) => {
  if (!isPublicSellerVerificationToken(rawToken)) throw httpError(404, 'Verification link is invalid or expired.');
  const enquiry = await Enquiry.findOne({
    type: 'seller',
    'publicSubmission.verificationTokenHash': hashPublicSellerVerificationToken(rawToken),
    'publicSubmission.verificationExpiresAt': { $gt: new Date() },
  }).populate('vehicle', 'fuelType registration make model year');
  if (!enquiry) throw httpError(404, 'Verification link is invalid or expired.');
  return enquiry;
};
const listingDto = async (vehicle) => {
  const image = await Document.findOne({ vehicle: vehicle._id, status: 'Verified', mimeType: { $in: ['image/jpeg', 'image/png'] } }).sort({ createdAt: 1 }).select('_id');
  const configuredImages = (vehicle.publicListing?.images || []).flatMap((item) => {
    if (item?.storageKey) {
      return [{
        url: `/api/public/vehicles/${vehicle._id}/images/${item._id}`,
        alt: item.alt || `${vehicle.make || ''} ${vehicle.model || ''}`.trim(),
      }];
    }
    return item?.url ? [{ url: item.url, alt: item.alt || '' }] : [];
  });
  const documentImage = image ? { url: `/api/public/vehicles/${vehicle._id}/image/${image._id}`, alt: `${vehicle.make || ''} ${vehicle.model || ''}`.trim() } : null;
  const images = configuredImages.length ? configuredImages : (documentImage ? [documentImage] : []);
  const imageUrl = images[0]?.url || null;
  return {
    id: String(vehicle._id), make: vehicle.make, model: vehicle.model, variant: vehicle.variant,
    year: vehicle.year, fuelType: vehicle.fuelType, transmission: vehicle.transmission, odometer: vehicle.odometer,
    price: vehicle.publicListing?.price, summary: vehicle.publicListing?.summary,
    imageUrl, imageAlt: images[0]?.alt || '', isDemo: isDemoListing(vehicle),
    // Retain the public image shape consumed by the restored storefront while exposing
    // only the approved image URL—not private document metadata.
    images,
  };
};
router.get(
  '/verification/:token',
  rateLimit({ windowMs: 15 * 60e3, max: 30, standardHeaders: true, legacyHeaders: false }),
  async (req, res, next) => {
    try {
      if (isPublicSellerVerificationToken(req.params.token)) {
        const completed = await Enquiry.exists({
          type: 'seller',
          'publicSubmission.verificationCompletedTokenHash': hashPublicSellerVerificationToken(req.params.token),
        });
        if (completed) {
          res.set('Cache-Control', 'no-store');
          return res.json({ completed: true });
        }
      }
      const enquiry = await verificationEnquiry(req.params.token);
      const requirements = await DocumentRequirement.find({
        dealership: enquiry.dealership,
        enabled: true,
      }).select('category description requiresExpiry requiredForAcquisition applicableFuelTypes').lean();
      const applicableRequirements = requirements.filter((requirement) =>
        !requirement.applicableFuelTypes?.length || requirement.applicableFuelTypes.includes(enquiry.vehicle?.fuelType)
      );
      const documents = await Document.find({
        dealership: enquiry.dealership,
        enquiry: enquiry.id,
      }).select('category status originalName submittedAt expiryDate reviewReason').sort({ createdAt: -1 }).limit(100).lean();
      res.set('Cache-Control', 'no-store');
      res.json({
        request: {
          expiresAt: enquiry.publicSubmission.verificationExpiresAt,
          declaration: enquiry.publicSubmission.verificationDeclaration || null,
          requirements: applicableRequirements.map((requirement) => ({
            category: requirement.category,
            description: requirement.description,
            requiresExpiry: requirement.requiresExpiry,
            required: requirement.requiredForAcquisition,
          })),
        },
        documents,
      });
    } catch (error) {
      next(error);
    }
  }
);
router.post(
  '/verification/:token/complete',
  rateLimit({ windowMs: 60 * 60e3, max: 10, standardHeaders: true, legacyHeaders: false }),
  async (req, res, next) => {
    try {
      const enquiry = await verificationEnquiry(req.params.token);
      if (enquiry.publicSubmission.proofStatus === 'Verified' || enquiry.publicSubmission.proofStatus === 'Rejected') {
        throw httpError(409, 'This verification request is closed.');
      }
      const requirements = await DocumentRequirement.find({
        dealership: enquiry.dealership,
        enabled: true,
      }).select('category requiredForAcquisition applicableFuelTypes').lean();
      const applicableRequirements = requirements.filter((requirement) =>
        !requirement.applicableFuelTypes?.length || requirement.applicableFuelTypes.includes(enquiry.vehicle?.fuelType)
      );
      const requiredRequirements = applicableRequirements.filter((requirement) => requirement.requiredForAcquisition);
      const documents = await Document.find({
        dealership: enquiry.dealership,
        enquiry: enquiry.id,
        category: { $in: requiredRequirements.map((requirement) => requirement.category) },
      }).select('category status').sort({ createdAt: -1 }).lean();
      const latestDocuments = new Map();
      documents.forEach((document) => {
        if (!latestDocuments.has(document.category)) latestDocuments.set(document.category, document);
      });
      const missingCategories = requiredRequirements
        .filter((requirement) => {
          const document = latestDocuments.get(requirement.category);
          return !document || !['Submitted', 'Under Review', 'Verified'].includes(document.status);
        })
        .map((requirement) => requirement.category);
      if (missingCategories.length) {
        throw httpError(409, `Upload all required documents before submitting: ${missingCategories.join(', ')}`);
      }

      enquiry.publicSubmission.verificationCompletedTokenHash = hashPublicSellerVerificationToken(req.params.token);
      enquiry.publicSubmission.verificationCompletedAt = new Date();
      enquiry.publicSubmission.verificationTokenHash = undefined;
      enquiry.publicSubmission.verificationExpiresAt = undefined;
      enquiry.publicSubmission.proofStatus = 'Submitted';
      enquiry.history.push({
        type: 'verification-submitted',
        message: 'Seller completed the secure document verification form',
      });
      await enquiry.save();
      res.set('Cache-Control', 'no-store');
      res.json({ completed: true });
    } catch (error) {
      next(error);
    }
  }
);
router.post(
  '/verification/:token/documents',
  rateLimit({ windowMs: 60 * 60e3, max: 20, standardHeaders: true, legacyHeaders: false }),
  verificationUpload.single('file'),
  async (req, res, next) => {
    try {
      const enquiry = await verificationEnquiry(req.params.token);
      if (enquiry.publicSubmission.proofStatus === 'Verified' || enquiry.publicSubmission.proofStatus === 'Rejected') {
        throw httpError(409, 'This verification request is closed.');
      }
      if (!req.file) throw httpError(400, 'Choose a document to upload.');
      const input = z.object({
        category: z.string().min(1).max(120),
        consent: z.literal('true'),
        expiryDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
      }).parse(req.body);
      const requirement = await DocumentRequirement.findOne({
        dealership: enquiry.dealership,
        category: input.category,
        enabled: true,
      }).lean();
      if (!requirement) throw httpError(400, 'This document type is not requested.');
      if (requirement.applicableFuelTypes?.length && !requirement.applicableFuelTypes.includes(enquiry.vehicle?.fuelType)) {
        throw httpError(400, 'This document type does not apply to the vehicle.');
      }
      if (requirement.requiresExpiry && !input.expiryDate) {
        throw httpError(400, 'An expiry date is required for this document.');
      }
      let expiryDate;
      if (input.expiryDate) {
        expiryDate = new Date(`${input.expiryDate}T00:00:00.000Z`);
        if (Number.isNaN(expiryDate.getTime()) || expiryDate.toISOString().slice(0, 10) !== input.expiryDate) {
          throw httpError(400, 'Enter a valid expiry date.');
        }
      }
      const saved = await storageProvider.save(req.file.buffer);
      const document = await Document.create({
        dealership: enquiry.dealership,
        vehicle: enquiry.vehicle,
        enquiry: enquiry.id,
        person: enquiry.person,
        category: requirement.category,
        status: 'Submitted',
        storageKey: saved.storageKey,
        extension: saved.extension,
        mimeType: saved.mimeType,
        size: req.file.size,
        originalName: req.file.originalname.replace(/[\\/]/g, '_').slice(0, 180),
        submittedAt: new Date(),
        expiryDate,
        consentRecorded: true,
        verificationSource: 'Public seller verification',
        history: [{ type: 'submitted', message: 'Seller uploaded a document using a secure verification link' }],
      });
      enquiry.publicSubmission.proofStatus = 'Submitted';
      enquiry.history.push({ type: 'documents-submitted', message: `Seller submitted ${requirement.category}` });
      await enquiry.save();
      res.status(201).json({ document: { category: document.category, status: document.status, submittedAt: document.submittedAt } });
    } catch (error) {
      next(error);
    }
  }
);
router.put(
  '/verification/:token/details',
  rateLimit({ windowMs: 60 * 60e3, max: 20, standardHeaders: true, legacyHeaders: false }),
  async (req, res, next) => {
    try {
      const enquiry = await verificationEnquiry(req.params.token);
      if (enquiry.publicSubmission.proofStatus === 'Verified' || enquiry.publicSubmission.proofStatus === 'Rejected') {
        throw httpError(409, 'This verification request is closed.');
      }
      const input = z.object({
        hasLoan: z.boolean(),
        loanProvider: z.string().max(120),
        loanReference: z.string().max(120),
        outstandingAmount: z.union([z.number().min(0), z.null()]),
        previousOwners: z.array(z.object({
          name: z.string().max(120),
          phone: z.string().max(30),
          address: z.string().max(300),
        })).max(20),
      }).parse(req.body);
      enquiry.publicSubmission.verificationDeclaration = { ...input, submittedAt: new Date() };
      enquiry.history.push({ type: 'verification-details-submitted', message: 'Seller submitted loan and previous-owner details' });
      await enquiry.save();
      res.json({ message: 'Details saved securely.' });
    } catch (error) {
      next(error);
    }
  }
);
router.get('/vehicles', async (req, res, next) => {
  try {
    const page = Math.max(Number.parseInt(req.query.page, 10) || 1, 1);
    const limit = Math.min(Math.max(Number.parseInt(req.query.limit, 10) || 12, 1), 48);
    const q = String(req.query.search || req.query.q || '').trim().slice(0, 100);
    const make = String(req.query.make || '').trim().slice(0, 80);
    const fuelType = String(req.query.fuelType || '').trim().slice(0, 40);
    const transmission = String(req.query.transmission || '').trim().slice(0, 40);
    const city = String(req.query.city || '').trim().slice(0, 80);
    const minPrice = Number(req.query.minPrice);
    const maxPrice = Number(req.query.maxPrice);
    const minYear = Number(req.query.minYear);
    const filter = { ...listingFilter };
    if (q) {
      const escapedQuery = q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      filter.$and = [{ $or: ['make', 'model', 'variant', 'fuelType', 'transmission'].map((field) => ({ [field]: { $regex: escapedQuery, $options: 'i' } })) }];
    }
    if (make) filter.make = { $regex: `^${make.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, $options: 'i' };
    if (fuelType) filter.fuelType = { $regex: `^${fuelType.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, $options: 'i' };
    if (transmission) filter.transmission = { $regex: `^${transmission.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, $options: 'i' };
    if (city) {
      const escapedCity = city.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const dealershipIds = await Dealership.find({ 'address.city': { $regex: `^${escapedCity}$`, $options: 'i' } }).distinct('_id');
      filter.dealership = { $in: dealershipIds };
    }
    if (Number.isFinite(minYear) && minYear > 1900) filter.year = { ...(filter.year || {}), $gte: minYear };
    if (Number.isFinite(minPrice) && minPrice >= 0) filter['publicListing.price'] = { ...(filter['publicListing.price'] || {}), $gte: minPrice };
    if (Number.isFinite(maxPrice) && maxPrice >= 0) filter['publicListing.price'] = { ...(filter['publicListing.price'] || {}), $lte: maxPrice };
    const [vehicles, total] = await Promise.all([
      Vehicle.find(filter)
        .sort({ 'publicListing.publishedAt': -1, updatedAt: -1 })
        .skip((page - 1) * limit)
        .limit(limit),
      Vehicle.countDocuments(filter),
    ]);
    res.json({ items: await Promise.all(vehicles.map(listingDto)), page, limit, total, pages: Math.ceil(total / limit) });
  } catch (error) { next(error); }
});
router.get('/vehicles/:id', async (req, res, next) => {
  try {
    const vehicle = await Vehicle.findOne({ ...listingFilter, _id: req.params.id });
    if (!vehicle) throw httpError(404, 'This vehicle is no longer publicly available');
    res.json({ vehicle: await listingDto(vehicle) });
  } catch (error) { next(error); }
});
router.get('/vehicles/:id/image/:documentId', async (req, res, next) => {
  try {
    const vehicle = await Vehicle.exists({ ...listingFilter, _id: req.params.id });
    if (!vehicle) throw httpError(404, 'Vehicle not found');
    const document = await Document.findOne({ _id: req.params.documentId, vehicle: req.params.id, status: 'Verified', mimeType: { $in: ['image/jpeg', 'image/png'] } });
    if (!document) throw httpError(404, 'Image not found');
    res.set({ 'Cache-Control': 'public, max-age=3600', 'Content-Disposition': 'inline' }).type(document.mimeType).send(await storageProvider.read(document.storageKey));
  } catch (error) { next(error); }
});
router.get('/vehicles/:id/images/:imageId', async (req, res, next) => {
  try {
    const vehicle = await Vehicle.findOne({ ...listingFilter, _id: req.params.id })
      .select('publicListing.images');
    const image = vehicle?.publicListing?.images?.id(req.params.imageId);
    if (!image?.storageKey || !['image/jpeg', 'image/png'].includes(image.mimeType)) {
      throw httpError(404, 'Image not found');
    }
    res.set({
      'Cache-Control': 'public, max-age=3600',
      'Content-Disposition': 'inline',
      'X-Content-Type-Options': 'nosniff',
    }).type(image.mimeType).send(await storageProvider.read(image.storageKey));
  } catch (error) { next(error); }
});
router.post('/buyer-enquiries', rateLimit({ windowMs: 60 * 60e3, max: 5, standardHeaders: true, legacyHeaders: false }), async (req, res, next) => {
  try {
    const body = z.object({ vehicleId: z.string(), name: z.string().min(2).max(100), phone: z.string().min(7).max(30), email: z.string().email().optional(), message: z.string().max(1500).optional() }).parse(req.body);
    const vehicle = await Vehicle.findOne({ ...listingFilter, _id: body.vehicleId });
    if (!vehicle) throw httpError(404, 'This vehicle is no longer publicly available');
    if (isDemoListing(vehicle)) throw httpError(400, 'Demo listings are for local testing and cannot receive buyer enquiries.');
    const trackingToken = createPublicEnquiryTrackingToken();
    const person = await Person.create({ dealership: vehicle.dealership, kind: 'buyer', name: body.name, phone: body.phone, email: body.email });
    const enquiry = await Enquiry.create({
      dealership: vehicle.dealership,
      enquiryCode: id('BUY'),
      type: 'buyer',
      vehicle: vehicle.id,
      person: person.id,
      source: 'Public marketplace',
      notes: body.message,
      publicTrackingTokenHash: hashPublicEnquiryTrackingToken(trackingToken),
      history: [{ type: 'public-submission', message: 'Buyer submitted a marketplace enquiry' }],
    });
    res.status(201).json({ reference: enquiry.enquiryCode, trackingToken, message: 'Your enquiry has been sent to the vehicle team.' });
  } catch (error) { next(error); }
});
router.get('/buyer-enquiries/track', rateLimit({ windowMs: 15 * 60e3, max: 30, standardHeaders: true, legacyHeaders: false }), async (req, res, next) => {
  try {
    const token = req.get('authorization')?.match(/^Bearer ([a-f\d]{64})$/i)?.[1];
    if (!isPublicEnquiryTrackingToken(token)) throw httpError(404, 'Enquiry tracking link is invalid or expired.');
    const enquiry = await Enquiry.findOne({
      type: 'buyer',
      publicTrackingTokenHash: hashPublicEnquiryTrackingToken(token),
    })
      .select('enquiryCode status receivedAt updatedAt vehicle dealership')
      .populate('vehicle', 'make model variant year');
    if (!enquiry) throw httpError(404, 'Enquiry tracking link is invalid or expired.');
    const appointment = enquiry.status === 'Booked'
      ? await Appointment.findOne({
        dealership: enquiry.dealership,
        enquiry: enquiry._id,
        status: 'Confirmed',
        startsAt: { $gte: new Date() },
      })
        .sort({ startsAt: 1 })
        .select('type startsAt endsAt locationLabel')
        .lean()
      : null;

    res.set('Cache-Control', 'no-store');
    res.json({
      enquiry: {
        reference: enquiry.enquiryCode,
        status: enquiry.status,
        receivedAt: enquiry.receivedAt,
        updatedAt: enquiry.updatedAt,
        appointment: appointment || null,
        vehicle: enquiry.vehicle ? {
          make: enquiry.vehicle.make,
          model: enquiry.vehicle.model,
          variant: enquiry.vehicle.variant,
          year: enquiry.vehicle.year,
        } : null,
      },
    });
  } catch (error) { next(error); }
});
router.post('/dealer-applications', async (req, res, next) => {
  try {
    const body = z.object({ businessName: z.string().min(2).max(150), contactName: z.string().min(2).max(100), email: z.string().email(), phone: z.string().min(7).max(30), city: z.string().min(2).max(80), state: z.string().min(2).max(80), fleetSize: z.coerce.number().int().min(0).max(100000).optional(), message: z.string().max(2000).optional() }).parse(req.body);
    const application = await DealerApplication.create(body);
    res.status(201).json({ reference: String(application._id), message: 'Your dealer application has been received for platform review.' });
  } catch (error) { next(error); }
});
export default router;
