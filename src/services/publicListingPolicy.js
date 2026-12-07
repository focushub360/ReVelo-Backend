export const PUBLIC_LISTING_STATUSES = ['Draft', 'Published', 'Paused', 'Reserved', 'Sold', 'Withdrawn'];

// A vehicle must be consciously published after final quality and pricing.
// Ready-for-sale alone is an internal inventory state and never makes it public.
export const publicListingFilter = {
  lifecycle: 'Ready for Sale',
  'publicListing.status': 'Published',
};

export function canPublishVehicle(vehicle, price) {
  return vehicle?.lifecycle === 'Ready for Sale' && Number(price) > 0;
}

export function isDemoListing(vehicle) {
  return /(?:^|-)DEMO(?:-|$)/i.test(vehicle?.vehicleCode || '');
}
