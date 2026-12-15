import assert from 'node:assert/strict';
import test from 'node:test';
import { formatNominatimAddress } from '../src/services/reverseGeocode.js';

test('formats Nominatim address components for vehicle intake', () => {
  assert.deepEqual(
    formatNominatimAddress({
      display_name: '12 Main Road, Vellore, Tamil Nadu, 632001, India',
      address: {
        road: 'Main Road',
        neighbourhood: 'Gandhi Nagar',
        city: 'Vellore',
        state_district: 'Vellore',
        state: 'Tamil Nadu',
        postcode: '632001',
        country: 'India',
      },
    }),
    {
      street: 'Main Road',
      locality: 'Gandhi Nagar',
      city: 'Vellore',
      district: 'Vellore',
      state: 'Tamil Nadu',
      postalCode: '632001',
      country: 'India',
      formattedAddress: 'Main Road, Gandhi Nagar, Vellore, Tamil Nadu, 632001, India',
    }
  );
});

test('uses available address components when Nominatim has no formatted address', () => {
  const address = formatNominatimAddress({
    address: { road: 'Main Road', town: 'Vellore', country: 'India' },
  });
  assert.equal(address.street, 'Main Road');
  assert.equal(address.city, 'Vellore');
  assert.equal(address.formattedAddress, 'Main Road, Vellore, India');
});

test('prefers structured address components over a nearby landmark display name', () => {
  const address = formatNominatimAddress({
    display_name: 'Nearby Taluk Office, Pallikonda, India',
    address: {
      house_number: '12',
      road: 'Pallikonda Main Road',
      town: 'Gudiyatham',
      state_district: 'Vellore',
      state: 'Tamil Nadu',
      postcode: '635803',
      country: 'India',
    },
  });
  assert.equal(address.street, '12 Pallikonda Main Road');
  assert.equal(address.formattedAddress, '12 Pallikonda Main Road, Gudiyatham, Vellore, Tamil Nadu, 635803, India');
  assert.equal(address.formattedAddress.includes('Taluk Office'), false);
});
