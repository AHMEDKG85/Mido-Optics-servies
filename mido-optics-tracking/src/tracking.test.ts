import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import {
  authorizeTrackingSyncRequest,
  hashTrackingPin,
  normalizeTrackingCode,
  normalizeVerificationPin,
  projectPublicTrackedOrder,
  removeTrackingOrder,
  sanitizeSyncTrackingRecord,
  syncTrackingOrders,
  TrackingRateLimiter,
  verifyPinAgainstHash,
  verifyTrackingOrder,
  type StoredTrackingOrderRecord,
} from '../server/trackingService';
import {
  formatLocalizedIsoDate,
  getPickupStatusBanner,
  sanitizeTrackingCodeInput,
} from './i18n';

test('normalizeTrackingCode blocks path traversal and normalizes uppercase codes', () => {
  assert.equal(normalizeTrackingCode(' mdo-2048 '), 'MDO-2048');
  assert.equal(normalizeTrackingCode('../admin/secret'), null);
  assert.equal(normalizeTrackingCode('MDO/2048'), null);
  assert.equal(normalizeTrackingCode('MDO.json'), null);
  assert.equal(normalizeTrackingCode('AB'), null);
  assert.equal(sanitizeTrackingCodeInput(' mdo$2048 / '), 'MDO2048');
});

test('normalizeVerificationPin enforces clean 4-12 char PINs', () => {
  assert.equal(normalizeVerificationPin(' 4829 '), '4829');
  assert.equal(normalizeVerificationPin(7315), '7315');
  assert.equal(normalizeVerificationPin('123'), null);
  assert.equal(normalizeVerificationPin('12 34'), null);
  assert.equal(normalizeVerificationPin('4829!'), null);
});

test('hashTrackingPin and verifyPinAgainstHash verify scrypt and salted sha256 securely', () => {
  const scryptHash = hashTrackingPin('4829');
  assert.ok(scryptHash.startsWith('scrypt$'));
  assert.equal(verifyPinAgainstHash('4829', scryptHash), true);
  assert.equal(verifyPinAgainstHash('4828', scryptHash), false);
  assert.equal(verifyPinAgainstHash('4829', 'scrypt$16384$8$1$short$invalid'), false);

  const salt = 'testSalt01';
  const shaHex = crypto.createHash('sha256').update(`${salt}:7315`, 'utf8').digest('hex');
  assert.equal(verifyPinAgainstHash('7315', `sha256$${salt}$${shaHex}`), true);
  assert.equal(verifyPinAgainstHash('0000', `sha256$${salt}$${shaHex}`), false);
});

test('TrackingRateLimiter blocks brute-force attempts per code and resets after window', () => {
  let now = 1_000_000;
  const limiter = new TrackingRateLimiter({
    windowMs: 60_000,
    maxPerCode: 3,
    maxPerIp: 10,
    nowFn: () => now,
  });

  assert.equal(limiter.check('1.2.3.4', 'MDO-2048').allowed, true);
  limiter.recordFailure('1.2.3.4', 'MDO-2048');
  limiter.recordFailure('1.2.3.4', 'MDO-2048');
  assert.equal(limiter.check('1.2.3.4', 'MDO-2048').allowed, true);

  limiter.recordFailure('1.2.3.4', 'MDO-2048');
  const blocked = limiter.check('1.2.3.4', 'MDO-2048');
  assert.equal(blocked.allowed, false);
  if (!blocked.allowed) {
    assert.ok(blocked.retryAfterSeconds > 0);
  }

  assert.equal(limiter.check('1.2.3.4', 'MDO-3190').allowed, true);

  now += 61_000;
  assert.equal(limiter.check('1.2.3.4', 'MDO-2048').allowed, true);
});

test('projectPublicTrackedOrder strips all customer PII and private store fields', () => {
  const rawRecord: StoredTrackingOrderRecord = {
    orderNumber: 'MDO-9999',
    orderDate: '2026-12-02',
    expectedPickupDate: '2026-12-08',
    status: 'ready',
    statusIndex: 4,
    delivered: false,
    branchName: { ar: 'فرع ميدو', en: 'MIDO Branch' },
    customerName: 'Ahmed Secret Name',
    customerPhone: '01099999999',
    phone: '+201099999999',
    address: '12 Private Street, Cairo',
    email: 'private@example.com',
    prescription: { r: ['-2.50', '-0.50', '90'], l: ['-2.25', '0.00', '0'] },
    total: 4200,
    paid: 2000,
    pinHash: hashTrackingPin('5511'),
    product: {
      category: 'distance',
      frameName: 'Ray-Ban Clubmaster',
      frameColor: { ar: 'ذهبي × أسود', en: 'Gold & Black' },
      lensType: { ar: 'عدسات بلو كات', en: 'Blue-Cut Lenses' },
      usageType: 'distance',
      quantity: 1,
    },
    timeline: [
      { step: 'received', completedAt: 1796100000000 },
      { step: 'ready', completedAt: 1796200000000 },
    ],
  };

  const projected = projectPublicTrackedOrder('MDO-9999', rawRecord) as unknown as Record<string, unknown>;
  assert.equal(projected.orderNumber, 'MDO-9999');
  assert.equal(projected.status, 'ready');
  assert.equal('customerName' in projected, false);
  assert.equal('customerPhone' in projected, false);
  assert.equal('phone' in projected, false);
  assert.equal('address' in projected, false);
  assert.equal('email' in projected, false);
  assert.equal('prescription' in projected, false);
  assert.equal('total' in projected, false);
  assert.equal('paid' in projected, false);
  assert.equal('pinHash' in projected, false);
});

test('verifyTrackingOrder enforces PIN verification, uniform 401 errors, and rate limits', async () => {
  const limiter = new TrackingRateLimiter({ maxPerCode: 2, maxPerIp: 10 });
  const mockDb: Record<string, StoredTrackingOrderRecord> = {
    'MDO-7777': {
      orderNumber: 'MDO-7777',
      orderDate: '2026-12-03',
      expectedPickupDate: '2026-12-09',
      status: 'fitting',
      statusIndex: 3,
      delivered: false,
      pinHash: hashTrackingPin('9420'),
      product: {
        category: 'sunglasses',
        frameName: 'Persol PO0649',
      },
    },
  };

  const fetchOrder = async (code: string) => mockDb[code] ?? null;

  const badInput = await verifyTrackingOrder(
    { trackingCode: '../bad', pin: '12', clientIp: '10.0.0.1' },
    { rateLimiter: limiter, fetchOrder, modeOverride: 'firebase-rtdb' }
  );
  assert.equal(badInput.httpStatus, 400);
  assert.equal(badInput.body.ok, false);

  const unknownRes = await verifyTrackingOrder(
    { trackingCode: 'MDO-0000', pin: '9420', clientIp: '10.0.0.2' },
    { rateLimiter: limiter, fetchOrder, modeOverride: 'firebase-rtdb' }
  );
  const wrongPinRes = await verifyTrackingOrder(
    { trackingCode: 'MDO-7777', pin: '1111', clientIp: '10.0.0.1' },
    { rateLimiter: limiter, fetchOrder, modeOverride: 'firebase-rtdb' }
  );
  assert.equal(unknownRes.httpStatus, 401);
  assert.equal(wrongPinRes.httpStatus, 401);
  assert.deepEqual(unknownRes.body, wrongPinRes.body);

  const okRes = await verifyTrackingOrder(
    { trackingCode: 'mdo-7777', pin: '9420', clientIp: '10.0.0.1' },
    { rateLimiter: limiter, fetchOrder, modeOverride: 'firebase-rtdb' }
  );
  assert.equal(okRes.httpStatus, 200);
  assert.equal(okRes.body.ok, true);
  if (okRes.body.ok) {
    assert.equal(okRes.body.order.orderNumber, 'MDO-7777');
    assert.equal(okRes.body.order.status, 'fitting');
    assert.equal(okRes.body.order.timeline.length, 5);
  }

  await verifyTrackingOrder(
    { trackingCode: 'MDO-7777', pin: '0001', clientIp: '10.0.0.9' },
    { rateLimiter: limiter, fetchOrder, modeOverride: 'firebase-rtdb' }
  );
  await verifyTrackingOrder(
    { trackingCode: 'MDO-7777', pin: '0002', clientIp: '10.0.0.9' },
    { rateLimiter: limiter, fetchOrder, modeOverride: 'firebase-rtdb' }
  );
  const limited = await verifyTrackingOrder(
    { trackingCode: 'MDO-7777', pin: '9420', clientIp: '10.0.0.9' },
    { rateLimiter: limiter, fetchOrder, modeOverride: 'firebase-rtdb' }
  );
  assert.equal(limited.httpStatus, 429);
  assert.equal(limited.body.ok, false);
});

test('syncTrackingOrders and removeTrackingOrder sanitize, persist, and verify round-trip', async () => {
  const store = new Map<string, StoredTrackingOrderRecord>();
  const salt = '00112233445566778899aabbccddeeff';
  const pinHashHex = crypto.createHash('sha256').update(`${salt}:6543`, 'utf8').digest('hex');

  const syncRes = await syncTrackingOrders(
    [
      {
        trackingCode: 'MDO-SYNC1',
        orderDate: '2026-12-06',
        expectedPickupDate: '2026-12-10',
        status: 'lenses_arrived',
        statusIndex: 2,
        delivered: false,
        customerPhone: '01000000000',
        product: {
          category: 'distance',
          frameName: 'Gucci GG123',
          lensType: 'Essilor Crizal',
          usageType: 'distance',
          quantity: 1,
        },
        pinHash: `sha256$${salt}$${pinHashHex}`,
      },
      { trackingCode: '../bad', pinHash: 'invalid' },
    ],
    {
      writeOrder: async (code, rec) => {
        store.set(code, rec);
      },
      modeOverride: 'firebase-rtdb',
    }
  );

  assert.equal(syncRes.httpStatus, 200);
  assert.equal(syncRes.body.ok, true);
  assert.deepEqual(syncRes.body.syncedCodes, ['MDO-SYNC1']);
  assert.equal(syncRes.body.skippedCount, 1);

  const stored = store.get('MDO-SYNC1');
  assert.ok(stored);
  assert.equal('customerPhone' in (stored as unknown as Record<string, unknown>), false);

  const verified = await verifyTrackingOrder(
    { trackingCode: 'mdo-sync1', pin: '6543', clientIp: '127.0.0.1' },
    {
      fetchOrder: async (code) => store.get(code) ?? null,
      modeOverride: 'firebase-rtdb',
    }
  );
  assert.equal(verified.httpStatus, 200);
  assert.equal(verified.body.ok, true);

  const delRes = await removeTrackingOrder('MDO-SYNC1', {
    deleteOrder: async (code) => {
      store.delete(code);
    },
    modeOverride: 'firebase-rtdb',
  });
  assert.equal(delRes.httpStatus, 200);
  assert.equal(store.has('MDO-SYNC1'), false);

  assert.equal(sanitizeSyncTrackingRecord({ trackingCode: 'MDO-11', pinHash: 'plain' }), null);
  const unauthorized = await authorizeTrackingSyncRequest({
    authorizationHeader: 'Bearer invalid.token.here',
    allowDevFallback: false,
  });
  assert.equal(unauthorized.authorized, false);
});

test('i18n helpers format dates and pickup banners cleanly in AR and EN', () => {
  const enDate = formatLocalizedIsoDate('2026-12-07', 'en');
  const arDate = formatLocalizedIsoDate('2026-12-07', 'ar');
  assert.ok(enDate.includes('2026'));
  assert.ok(arDate.length > 4);
  assert.equal(getPickupStatusBanner('2026-12-07', 4, false, 'en'), 'Ready for Pickup Today');
  assert.equal(getPickupStatusBanner('2026-12-07', 4, false, 'ar'), 'جاهزة للاستلام الآن');
  assert.equal(getPickupStatusBanner('2026-12-07', 4, true, 'en'), 'Picked Up');
});

test('Vercel serverless API handlers execute health, sync, and verify round-trip cleanly', async () => {
  const { default: healthHandler } = await import('../api/track/health.js');
  const { default: syncHandler } = await import('../api/track/sync.js');
  const { default: verifyHandler } = await import('../api/track/verify.js');

  const createMockRes = () => {
    const headers: Record<string, string> = {};
    let body = '';
    const res = {
      statusCode: 200,
      setHeader(k: string, v: string) {
        headers[k.toLowerCase()] = String(v);
      },
      end(chunk?: unknown) {
        if (chunk !== undefined) body += String(chunk);
      },
      getHeaders: () => headers,
      getBody: () => body,
    };
    return res;
  };

  // 1) Health check
  const healthRes = createMockRes();
  await healthHandler(
    { method: 'GET', headers: {} } as never,
    healthRes as never
  );
  assert.equal(healthRes.statusCode, 200);
  const healthJson = JSON.parse(healthRes.getBody()) as { ok: boolean; service: string };
  assert.equal(healthJson.ok, true);
  assert.equal(healthJson.service, 'mido-optics-tracking');

  // 2) Sync + Verify in preview-sandbox mode using MIDO_SYNC_SECRET
  const prevSecret = process.env.MIDO_SYNC_SECRET;
  const prevRtdb = process.env.FIREBASE_DATABASE_URL;
  process.env.MIDO_SYNC_SECRET = 'test-tracking-secret-123';
  delete process.env.FIREBASE_DATABASE_URL;

  try {
    const syncRes = createMockRes();
    await syncHandler(
      {
        method: 'POST',
        headers: {
          'x-mido-sync-secret': 'test-tracking-secret-123',
          origin: 'https://mido-optics-servies.vercel.app',
        },
        body: {
          order: {
            trackingCode: 'MDO-TEST9',
            pin: '8246',
            orderDate: '2026-12-07',
            expectedPickupDate: '2026-12-10',
            statusIndex: 2,
            product: { frameName: 'Tom Ford TF5401', lensType: 'BlueCut 1.6' },
          },
        },
      } as never,
      syncRes as never
    );
    assert.equal(syncRes.statusCode, 200);
    const syncJson = JSON.parse(syncRes.getBody()) as { ok: boolean; syncedCodes: string[] };
    assert.equal(syncJson.ok, true);
    assert.deepEqual(syncJson.syncedCodes, ['MDO-TEST9']);

    const verifyRes = createMockRes();
    await verifyHandler(
      {
        method: 'POST',
        headers: {},
        body: { trackingCode: 'mdo-test9', pin: '8246' },
      } as never,
      verifyRes as never
    );
    assert.equal(verifyRes.statusCode, 200);
    const verifyJson = JSON.parse(verifyRes.getBody()) as {
      ok: boolean;
      order?: { orderNumber: string; product: { frameName: string } };
    };
    assert.equal(verifyJson.ok, true);
    assert.equal(verifyJson.order?.orderNumber, 'MDO-TEST9');
    assert.equal(verifyJson.order?.product.frameName, 'Tom Ford TF5401');
  } finally {
    if (prevSecret === undefined) delete process.env.MIDO_SYNC_SECRET;
    else process.env.MIDO_SYNC_SECRET = prevSecret;
    if (prevRtdb === undefined) delete process.env.FIREBASE_DATABASE_URL;
    else process.env.FIREBASE_DATABASE_URL = prevRtdb;
  }
});
