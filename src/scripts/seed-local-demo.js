import dotenv from 'dotenv';
import mongoose from 'mongoose';
import { Dealership, Vehicle } from '../models/index.js';

dotenv.config();

if (process.env.NODE_ENV !== 'development') {
  throw new Error('Local demo inventory can only be added when NODE_ENV=development.');
}
if (!process.argv.includes('--confirm-local-demo')) {
  throw new Error('Pass --confirm-local-demo to add sample cars to the local development database.');
}
if (!process.env.MONGODB_URI) {
  throw new Error('MONGODB_URI is required.');
}

const dealershipCode = 'LOCAL-DEMO';
const dealershipName = 'ReVelo Local Demo Showroom';
const illustrativeAlt = 'Illustrative Unsplash photo for local testing only; not the actual vehicle.';
const demoCars = [
  { code: 'LOCAL-DEMO-001', registration: 'DEMO-TEST-001', make: 'Maruti Suzuki', model: 'Swift', variant: 'VXi', year: 2022, fuelType: 'Petrol', transmission: 'Manual', odometer: 32200, price: 645000, summary: 'SAMPLE LISTING — illustrative details for local storefront testing.', image: 'photo-1503376780353-7e6692767b70' },
  { code: 'LOCAL-DEMO-002', registration: 'DEMO-TEST-002', make: 'Hyundai', model: 'Creta', variant: 'S (O)', year: 2021, fuelType: 'Diesel', transmission: 'Manual', odometer: 41000, price: 1190000, summary: 'SAMPLE LISTING — illustrative details for local storefront testing.', image: 'photo-1492144534655-ae79c964c9d7' },
  { code: 'LOCAL-DEMO-003', registration: 'DEMO-TEST-003', make: 'Tata', model: 'Nexon', variant: 'XZ+', year: 2022, fuelType: 'Petrol', transmission: 'Automatic', odometer: 29000, price: 940000, summary: 'SAMPLE LISTING — illustrative details for local storefront testing.', image: 'photo-1503736334956-4c8f8e92946d' },
  { code: 'LOCAL-DEMO-004', registration: 'DEMO-TEST-004', make: 'Honda', model: 'City', variant: 'VX', year: 2020, fuelType: 'Petrol', transmission: 'Manual', odometer: 52000, price: 920000, summary: 'SAMPLE LISTING — illustrative details for local storefront testing.', image: 'photo-1552519507-da3b142c6e3d' },
  { code: 'LOCAL-DEMO-005', registration: 'DEMO-TEST-005', make: 'Mahindra', model: 'XUV 3XO', variant: 'MX2', year: 2024, fuelType: 'Petrol', transmission: 'Manual', odometer: 12000, price: 1010000, summary: 'SAMPLE LISTING — illustrative details for local storefront testing.', image: 'photo-1503376780353-7e6692767b70' },
  { code: 'LOCAL-DEMO-006', registration: 'DEMO-TEST-006', make: 'Toyota', model: 'Glanza', variant: 'G', year: 2023, fuelType: 'Petrol', transmission: 'Automatic', odometer: 18000, price: 830000, summary: 'SAMPLE LISTING — illustrative details for local storefront testing.', image: 'photo-1492144534655-ae79c964c9d7' },
];

await mongoose.connect(process.env.MONGODB_URI, { serverSelectionTimeoutMS: 8000 });
try {
  let dealership = await Dealership.findOne({ code: dealershipCode });
  if (dealership && dealership.name !== dealershipName) {
    throw new Error(`The reserved ${dealershipCode} dealership code is already in use.`);
  }
  if (!dealership) {
    dealership = await Dealership.create({
      name: dealershipName,
      code: dealershipCode,
      address: { city: 'Vellore', state: 'Tamil Nadu', country: 'India' },
      subscription: { plan: 'Local demo', status: 'Active', maxUsers: 1, maxVehicles: demoCars.length },
      onboardingStatus: 'Active',
      active: true,
    });
  }

  for (const car of demoCars) {
    const existing = await Vehicle.findOne({ vehicleCode: car.code });
    if (existing && String(existing.dealership) !== String(dealership._id)) {
      throw new Error(`Reserved demo vehicle code ${car.code} belongs to another dealership.`);
    }
    await Vehicle.findOneAndUpdate(
      { vehicleCode: car.code, dealership: dealership._id },
      {
        $set: {
          dealership: dealership._id,
          vehicleCode: car.code,
          registration: car.registration,
          make: car.make,
          model: car.model,
          variant: car.variant,
          year: car.year,
          fuelType: car.fuelType,
          transmission: car.transmission,
          odometer: car.odometer,
          lifecycle: 'Ready for Sale',
          publicListing: {
            status: 'Published',
            price: car.price,
            summary: car.summary,
            publishedAt: new Date(),
            images: [{
              url: `https://images.unsplash.com/${car.image}?auto=format&fit=crop&w=1200&q=85`,
              alt: illustrativeAlt,
            }],
          },
          activities: [{ type: 'local-demo-seed', message: 'Sample-only listing for local storefront testing.' }],
        },
      },
      { upsert: true, new: true, runValidators: true, setDefaultsOnInsert: true }
    );
  }

  console.log(`Added or refreshed ${demoCars.length} clearly marked sample cars in ${dealershipName}. No other records were changed.`);
} finally {
  await mongoose.disconnect();
}
