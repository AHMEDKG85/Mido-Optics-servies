import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildTrackingSyncPayload,
  deriveTrackingCode,
  generateTrackingPin,
  hashPinSha256Salted,
  sanitizeTrackingPin,
} from './trackingSync';
import type { CustomerRecord } from '../types/optics';

const SAMPLE_CUSTOMER: CustomerRecord = {
  id: 'c_1795651001_ab12',
  date: '2026-12-05T10:30:00.000Z',
  name: 'خالد سامي',
  phone: '01099887766',
  frame: 'Ray-Ban Clubmaster',
  lens: 'Zeiss BlueGuard 1.6',
  total: 3200,
  paid: 1500,
  photo: 'data:image/jpeg;base64,abc',
  r: ['-1.50', '-0.50', '90'],
  l: ['-1.25', '-0.25', '85'],
  add: '+1.50',
  ipd: '64',
  usageType: 'reading',
  status: 2,
  hist: [1796119200000, 1796194800000, 1796281200000],
  tok: 'k8m9n2p4q7',
  trackingPin: '4921',
  pickupDate: '2026-12-09',
  delivered: false,
};

test('deriveTrackingCode produces consistent short uppercase MDO-XXXX code', () => {
  assert.equal(deriveTrackingCode(SAMPLE_CUSTOMER), 'MDO-K8M9');
  assert.equal(deriveTrackingCode({ id: 'c_1234', tok: 'ab-c_12' }), 'MDO-ABC1');
});

test('generateTrackingPin produces 4-digit PIN and hashPinSha256Salted formats correctly', async () => {
  const pin = generateTrackingPin();
  assert.match(pin, /^\d{4}$/);
  assert.equal(sanitizeTrackingPin('4921'), '4921');
  assert.equal(sanitizeTrackingPin('12'), '');

  const hashed = await hashPinSha256Salted(pin);
  assert.match(hashed, /^sha256\$[a-f0-9]{32}\$[a-f0-9]{64}$/);
});

test('buildTrackingSyncPayload omits customer PII (phone, name, pricing, Rx)', () => {
  const payload = buildTrackingSyncPayload({
    customer: SAMPLE_CUSTOMER,
    shopName: 'Mido Optics',
    pinHash: 'sha256$001122$abcdef',
  });
  const json = JSON.stringify(payload);
  assert.equal(payload.trackingCode, 'MDO-K8M9');
  assert.equal(payload.status, 'lenses_arrived');
  assert.equal(payload.statusIndex, 2);
  assert.equal(payload.expectedPickupDate, '2026-12-09');
  assert.equal(payload.product.category, 'reading');
  assert.equal(json.includes(SAMPLE_CUSTOMER.phone), false);
  assert.equal(json.includes(SAMPLE_CUSTOMER.name), false);
  assert.equal(json.includes('3200'), false);
  assert.equal(json.includes('-1.50'), false);
});
