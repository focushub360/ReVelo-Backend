import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import { z } from 'zod';
import { Dealership, DealerApplication, Document, Enquiry, Person, Vehicle } from '../models/index.js';
import { storageProvider } from '../storage/privateStorage.js';
import { httpError, id } from '../utils/core.js';
import { isDemoListing, publicListingFilter } from '../services/publicListingPolicy.js';
import {
  createPublicEnquiryTrackingToken,
  hashPublicEnquiryTrackingToken,
  isPublicEnquiryTrackingToken,
} from '../services/publicEnquiryTracking.js';

const router = Router();
const listingFilter = publicListingFilter;
const listingDto = async (vehicle) => {
  const image = await Document.findOne({ vehicle: vehicle._id, status: 'Verified', mimeType: { $in: ['image/jpeg', 'image/png'] } }).sort({ createdAt: 1 }).select('_id');
  const configuredImages = (vehicle.publicListing?.images || []).filter((item) => item?.url);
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
      .select('enquiryCode status receivedAt updatedAt vehicle')
      .populate('vehicle', 'make model variant year');
    if (!enquiry) throw httpError(404, 'Enquiry tracking link is invalid or expired.');

    res.set('Cache-Control', 'no-store');
    res.json({
      enquiry: {
        reference: enquiry.enquiryCode,
        status: enquiry.status,
        receivedAt: enquiry.receivedAt,
        updatedAt: enquiry.updatedAt,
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
