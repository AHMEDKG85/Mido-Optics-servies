import crypto from 'node:crypto';
import type {
  LocalizedText,
  OpticalUsageCategory,
  OrderStepKey,
  TrackingSyncSourceMode,
  TrackingTimelineStep,
} from '../src/types/tracking.js';

export const DEFAULT_MAIN_RTDB_URL =
  'https://gen-lang-client-0555694047-default-rtdb.firebaseio.com';

export interface StoredTrackingOrderRecord {
  orderNumber: string;
  orderDate: string;
  expectedPickupDate: string;
  status?: OrderStepKey;
  statusIndex?: number;
  delivered?: boolean;
  branchName?: Partial<LocalizedText> | string;
  product?: {
    category?: OpticalUsageCategory | string;
    frameName?: string;
    frameColor?: Partial<LocalizedText> | string;
    lensType?: Partial<LocalizedText> | string;
    usageType?: 'distance' | 'reading' | '' | string;
    quantity?: number;
    orderNote?: Partial<LocalizedText> | string;
  };
  timeline?: Array<{
    step?: string;
    completedAt?: number | null;
  }>;
  pinHash: string;
  [extraKey: string]: unknown;
}

const ORDERED_STEPS: Array<Exclude<OrderStepKey, 'delivered'>> = [
  'received',
  'lenses_ordered',
  'lenses_arrived',
  'fitting',
  'ready',
];

export function normalizeTrackingCode(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const cleaned = raw.trim().toUpperCase().replace(/\s+/g, '');
  if (!/^[A-Z0-9-]{4,24}$/.test(cleaned)) return null;
  return cleaned;
}

export function normalizeVerificationPin(raw: unknown): string | null {
  if (typeof raw !== 'string' && typeof raw !== 'number') return null;
  const cleaned = String(raw).trim();
  if (!/^[A-Za-z0-9]{4,12}$/.test(cleaned)) return null;
  return cleaned;
}

export function hashTrackingPin(pin: string, saltHex?: string): string {
  const cleanPin = normalizeVerificationPin(pin);
  if (!cleanPin) {
    throw new Error('Invalid PIN format for hashing');
  }
  const salt = saltHex || crypto.randomBytes(16).toString('hex');
  const cost = 16384;
  const blockSize = 8;
  const parallelization = 1;
  const derived = crypto.scryptSync(cleanPin, salt, 32, {
    N: cost,
    r: blockSize,
    p: parallelization,
  });
  return `scrypt$${cost}$${blockSize}$${parallelization}$${salt}$${derived.toString('hex')}`;
}

function resolveLocalized(
  raw: unknown,
  fallbackAr: string,
  fallbackEn: string
): LocalizedText {
  if (typeof raw === 'string' && raw.trim()) {
    const trimmed = raw.trim().slice(0, 180);
    return { ar: trimmed, en: trimmed };
  }
  if (raw && typeof raw === 'object') {
    const obj = raw as Record<string, unknown>;
    const ar = typeof obj.ar === 'string' && obj.ar.trim() ? obj.ar.trim().slice(0, 180) : '';
    const en = typeof obj.en === 'string' && obj.en.trim() ? obj.en.trim().slice(0, 180) : '';
    if (ar || en) {
      return { ar: ar || en, en: en || ar };
    }
  }
  return { ar: fallbackAr, en: fallbackEn };
}

function clampStatusIndex(raw: unknown): number {
  const num = Number(raw);
  if (!Number.isFinite(num)) return 0;
  return Math.max(0, Math.min(4, Math.trunc(num)));
}

function normalizeTimeline(
  rawTimeline: StoredTrackingOrderRecord['timeline'],
  statusIndex: number
): TrackingTimelineStep[] {
  const incomingByStep = new Map<string, number | null>();
  if (Array.isArray(rawTimeline)) {
    for (const item of rawTimeline) {
      if (!item || typeof item !== 'object') continue;
      const step = typeof item.step === 'string' ? item.step : '';
      const ts =
        typeof item.completedAt === 'number' && Number.isFinite(item.completedAt)
          ? Math.trunc(item.completedAt)
          : null;
      if (step) {
        incomingByStep.set(step, ts);
      }
    }
  }

  return ORDERED_STEPS.map((step, idx) => ({
    step,
    completedAt: idx <= statusIndex ? (incomingByStep.get(step) ?? null) : null,
  }));
}

interface CachedAccessToken {
  token: string;
  expiresAtMs: number;
}

let cachedServiceToken: CachedAccessToken | null = null;

interface ServiceAccountShape {
  client_email: string;
  private_key: string;
  token_uri?: string;
}

function parseServiceAccountFromEnv(): ServiceAccountShape | null {
  const raw = String(process.env.FIREBASE_SERVICE_ACCOUNT_JSON || '').trim();
  if (!raw) return null;
  try {
    const jsonString = raw.startsWith('{')
      ? raw
      : Buffer.from(raw, 'base64').toString('utf8');
    const parsed = JSON.parse(jsonString) as Partial<ServiceAccountShape>;
    if (
      typeof parsed.client_email === 'string' &&
      parsed.client_email &&
      typeof parsed.private_key === 'string' &&
      parsed.private_key.includes('PRIVATE KEY')
    ) {
      return {
        client_email: parsed.client_email,
        private_key: parsed.private_key.replace(/\\n/g, '\n'),
        token_uri:
          typeof parsed.token_uri === 'string' && parsed.token_uri.startsWith('https://')
            ? parsed.token_uri
            : 'https://oauth2.googleapis.com/token',
      };
    }
    return null;
  } catch {
    return null;
  }
}

async function getGoogleOAuthAccessToken(sa: ServiceAccountShape): Promise<string> {
  if (cachedServiceToken && cachedServiceToken.expiresAtMs > Date.now() + 60_000) {
    return cachedServiceToken.token;
  }

  const nowSeconds = Math.floor(Date.now() / 1000);
  const header = Buffer.from(JSON.stringify({ alg: 'RS256', typ: 'JWT' })).toString('base64url');
  const claimSet = Buffer.from(
    JSON.stringify({
      iss: sa.client_email,
      scope:
        'https://www.googleapis.com/auth/userinfo.email https://www.googleapis.com/auth/firebase.database',
      aud: sa.token_uri || 'https://oauth2.googleapis.com/token',
      exp: nowSeconds + 3600,
      iat: nowSeconds,
    })
  ).toString('base64url');

  const signer = crypto.createSign('RSA-SHA256');
  signer.update(`${header}.${claimSet}`);
  signer.end();
  const signature = signer.sign(sa.private_key).toString('base64url');
  const assertion = `${header}.${claimSet}.${signature}`;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 5000);
  try {
    const response = await fetch(sa.token_uri || 'https://oauth2.googleapis.com/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
        assertion,
      }).toString(),
      signal: controller.signal,
    });
    if (!response.ok) {
      throw new Error(`OAuth token exchange failed (${response.status})`);
    }
    const payload = (await response.json()) as { access_token?: string; expires_in?: number };
    if (!payload.access_token) {
      throw new Error('OAuth token missing access_token');
    }
    cachedServiceToken = {
      token: payload.access_token,
      expiresAtMs: Date.now() + Math.max(120, Number(payload.expires_in) || 3600) * 1000,
    };
    return cachedServiceToken.token;
  } finally {
    clearTimeout(timer);
  }
}

export function getNormalizedRtdbBaseUrl(): string {
  const rawUrl = String(process.env.FIREBASE_DATABASE_URL || '').trim() || DEFAULT_MAIN_RTDB_URL;
  try {
    const parsed = new URL(rawUrl);
    const isLocalEmulator =
      parsed.protocol === 'http:' &&
      (parsed.hostname === '127.0.0.1' || parsed.hostname === 'localhost');
    if (parsed.protocol !== 'https:' && !isLocalEmulator) {
      return DEFAULT_MAIN_RTDB_URL;
    }
    return parsed.origin;
  } catch {
    return DEFAULT_MAIN_RTDB_URL;
  }
}

const DEFAULT_STORE_FIREBASE_PROJECT_ID = 'gen-lang-client-0555694047';
const DEFAULT_SYNC_ADMIN_EMAILS = [
  'a3972098@gmail.com',
  'ah429034@gmail.com',
  'ahmeddres66@gmail.com',
  'm64152228@gmail.com',
];

let cachedFirebaseCerts: Record<string, string> = {};
let cachedFirebaseCertsExpireAt = 0;

async function fetchFirebaseX509Certificates(): Promise<Record<string, string>> {
  if (Date.now() < cachedFirebaseCertsExpireAt && Object.keys(cachedFirebaseCerts).length > 0) {
    return cachedFirebaseCerts;
  }
  const response = await fetch(
    'https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com'
  );
  if (!response.ok) {
    throw new Error('Unable to fetch Firebase signing certificates');
  }
  const certs = (await response.json()) as Record<string, string>;
  const maxAge = Number(
    /max-age=(\d+)/i.exec(response.headers.get('cache-control') || '')?.[1] || 3600
  );
  cachedFirebaseCerts = certs;
  cachedFirebaseCertsExpireAt = Date.now() + Math.max(60, Math.min(maxAge, 3600)) * 1000;
  return certs;
}

export async function verifyStoreFirebaseIdToken(
  rawToken: string,
  options?: {
    projectId?: string;
    allowedEmails?: Set<string>;
    certificatesOverride?: Record<string, string>;
  }
): Promise<{ valid: boolean; email?: string; uid?: string }> {
  try {
    const parts = rawToken.split('.');
    if (parts.length !== 3 || rawToken.length > 10_000) return { valid: false };
    const header = JSON.parse(Buffer.from(parts[0], 'base64url').toString('utf8')) as {
      alg?: string;
      kid?: string;
    };
    const claims = JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8')) as {
      aud?: string;
      iss?: string;
      sub?: string;
      email?: string;
      email_verified?: boolean;
      exp?: number;
      iat?: number;
    };
    const expectedProjectId =
      (options?.projectId ||
        String(process.env.STORE_FIREBASE_PROJECT_ID || '').trim() ||
        DEFAULT_STORE_FIREBASE_PROJECT_ID);
    const nowSec = Math.floor(Date.now() / 1000);
    if (
      header.alg !== 'RS256' ||
      !header.kid ||
      claims.aud !== expectedProjectId ||
      claims.iss !== `https://securetoken.google.com/${expectedProjectId}` ||
      !claims.sub ||
      claims.sub.length > 128 ||
      claims.email_verified !== true ||
      !claims.email ||
      !claims.exp ||
      claims.exp <= nowSec ||
      !claims.iat ||
      claims.iat > nowSec + 60
    ) {
      return { valid: false };
    }

    const certs = options?.certificatesOverride ?? (await fetchFirebaseX509Certificates());
    const cert = certs[header.kid];
    if (!cert) return { valid: false };
    const verifier = crypto.createVerify('RSA-SHA256');
    verifier.update(`${parts[0]}.${parts[1]}`);
    verifier.end();
    if (!verifier.verify(cert, Buffer.from(parts[2], 'base64url'))) {
      return { valid: false };
    }

    const email = claims.email.trim().toLowerCase();
    const configuredAdminEmails = String(process.env.TRACKING_SYNC_ADMIN_EMAILS || '')
      .split(',')
      .map((e) => e.trim().toLowerCase())
      .filter(Boolean);
    const allowAllVerified =
      String(process.env.TRACKING_ALLOW_ANY_VERIFIED_STORE_USER || '').trim() === 'true';

    if (!allowAllVerified) {
      const allowedSet =
        options?.allowedEmails ??
        new Set(
          configuredAdminEmails.length > 0 ? configuredAdminEmails : DEFAULT_SYNC_ADMIN_EMAILS
        );
      if (!allowedSet.has(email)) {
        return { valid: false };
      }
    }

    return { valid: true, email, uid: claims.sub };
  } catch {
    return { valid: false };
  }
}

export async function authorizeTrackingSyncRequest(params: {
  syncSecretHeader?: string;
  authorizationHeader?: string;
  allowDevFallback?: boolean;
}): Promise<{ authorized: boolean; method: 'secret' | 'firebase-id-token' | 'dev' | 'none' }> {
  const configuredSecret = String(process.env.MIDO_SYNC_SECRET || '').trim();
  const headerSecret = String(params.syncSecretHeader || '').trim();
  if (configuredSecret && headerSecret) {
    const a = Buffer.from(headerSecret, 'utf8');
    const b = Buffer.from(configuredSecret, 'utf8');
    if (a.length === b.length && crypto.timingSafeEqual(a, b)) {
      return { authorized: true, method: 'secret' };
    }
  }

  const authHeader = String(params.authorizationHeader || '').trim();
  const bearerToken = authHeader.toLowerCase().startsWith('bearer ')
    ? authHeader.slice(7).trim()
    : '';
  if (bearerToken) {
    if (configuredSecret) {
      const a = Buffer.from(bearerToken, 'utf8');
      const b = Buffer.from(configuredSecret, 'utf8');
      if (a.length === b.length && crypto.timingSafeEqual(a, b)) {
        return { authorized: true, method: 'secret' };
      }
    }
    const tokenCheck = await verifyStoreFirebaseIdToken(bearerToken);
    if (tokenCheck.valid) {
      return { authorized: true, method: 'firebase-id-token' };
    }
  }

  if (params.allowDevFallback) {
    return { authorized: true, method: 'dev' };
  }

  return { authorized: false, method: 'none' };
}

function isValidStoredPinHash(raw: unknown): raw is string {
  if (typeof raw !== 'string') return false;
  if (/^scrypt\$[0-9]+\$[0-9]+\$[0-9]+\$[a-f0-9]{16,64}\$[a-f0-9]{64,128}$/i.test(raw)) {
    return true;
  }
  if (/^sha256\$[a-f0-9]{16,64}\$[a-f0-9]{64}$/i.test(raw)) {
    return true;
  }
  return false;
}

export function sanitizeSyncTrackingRecord(
  raw: unknown
): { code: string; record: StoredTrackingOrderRecord } | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  const code = normalizeTrackingCode(obj.trackingCode ?? obj.orderNumber);
  if (!code) return null;

  let pinHash = '';
  if (isValidStoredPinHash(obj.pinHash)) {
    pinHash = obj.pinHash;
  } else {
    const rawPin = normalizeVerificationPin(obj.pin);
    if (!rawPin) return null;
    pinHash = hashTrackingPin(rawPin);
  }

  const rawStatusIdx = clampStatusIndex(obj.statusIndex ?? 0);
  const delivered = Boolean(obj.delivered || obj.status === 'delivered');
  const status: OrderStepKey = delivered
    ? 'delivered'
    : typeof obj.status === 'string' &&
        ORDERED_STEPS.includes(obj.status as Exclude<OrderStepKey, 'delivered'>)
      ? (obj.status as Exclude<OrderStepKey, 'delivered'>)
      : ORDERED_STEPS[rawStatusIdx];
  const statusIndex = delivered
    ? 4
    : ORDERED_STEPS.indexOf(status as Exclude<OrderStepKey, 'delivered'>);

  const rawProduct =
    obj.product && typeof obj.product === 'object'
      ? (obj.product as Record<string, unknown>)
      : {};
  const rawCategory = String(rawProduct.category || 'distance');
  const category: OpticalUsageCategory =
    rawCategory === 'reading' ||
    rawCategory === 'sunglasses' ||
    rawCategory === 'accessory' ||
    rawCategory === 'other'
      ? rawCategory
      : 'distance';
  const usageType =
    rawProduct.usageType === 'distance' || rawProduct.usageType === 'reading'
      ? rawProduct.usageType
      : '';
  const qtyNum = Number(rawProduct.quantity);
  const quantity = Number.isFinite(qtyNum) && qtyNum >= 1 && qtyNum <= 20 ? Math.trunc(qtyNum) : 1;

  const orderDate =
    typeof obj.orderDate === 'string' && /^\d{4}-\d{2}-\d{2}/.test(obj.orderDate)
      ? obj.orderDate.slice(0, 10)
      : new Date().toISOString().slice(0, 10);
  const expectedPickupDate =
    typeof obj.expectedPickupDate === 'string' &&
    /^\d{4}-\d{2}-\d{2}/.test(obj.expectedPickupDate)
      ? obj.expectedPickupDate.slice(0, 10)
      : '';

  return {
    code,
    record: {
      orderNumber: code,
      orderDate,
      expectedPickupDate,
      status,
      statusIndex,
      delivered,
      branchName: resolveLocalized(
        obj.branchName,
        'MIDO OPTICS — الفرع الرئيسي',
        'MIDO OPTICS — Main Boutique'
      ),
      product: {
        category,
        frameName:
          typeof rawProduct.frameName === 'string' && rawProduct.frameName.trim()
            ? rawProduct.frameName.trim().slice(0, 120)
            : 'MIDO Signature Optical Frame',
        frameColor: resolveLocalized(rawProduct.frameColor, 'أسود × ذهبي', 'Black & Gold'),
        lensType: resolveLocalized(
          rawProduct.lensType,
          'عدسات طبية عالية النقاء',
          'Precision Optical Lenses'
        ),
        usageType,
        quantity,
        orderNote: resolveLocalized(rawProduct.orderNote, '', ''),
      },
      timeline: normalizeTimeline(
        obj.timeline as StoredTrackingOrderRecord['timeline'],
        statusIndex
      ),
      pinHash,
    },
  };
}

async function writeTrackingOrderToFirebaseRtdb(
  rtdbBaseUrl: string,
  code: string,
  record: StoredTrackingOrderRecord | null
): Promise<void> {
  const encodedCode = encodeURIComponent(code);
  const serviceAccount = parseServiceAccountFromEnv();
  const dbSecret = String(process.env.FIREBASE_DATABASE_SECRET || '').trim();

  let requestUrl = `${rtdbBaseUrl}/trackingOrders/${encodedCode}.json`;
  const headers: Record<string, string> = {
    Accept: 'application/json',
    'Content-Type': 'application/json',
  };

  if (serviceAccount) {
    const accessToken = await getGoogleOAuthAccessToken(serviceAccount);
    headers.Authorization = `Bearer ${accessToken}`;
  } else if (dbSecret) {
    requestUrl += `?auth=${encodeURIComponent(dbSecret)}`;
  } else {
    throw new Error('Missing Firebase RTDB server credentials');
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 5000);
  try {
    const response = await fetch(requestUrl, {
      method: record ? 'PUT' : 'DELETE',
      headers,
      body: record ? JSON.stringify(record) : undefined,
      signal: controller.signal,
    });
    if (!response.ok) {
      throw new Error(`RTDB write failed (${response.status})`);
    }
  } finally {
    clearTimeout(timer);
  }
}

export async function syncTrackingOrders(
  inputs: unknown[],
  deps?: {
    writeOrder?: (code: string, record: StoredTrackingOrderRecord) => Promise<void>;
    modeOverride?: TrackingSyncSourceMode;
  }
): Promise<{
  httpStatus: number;
  body: {
    ok: boolean;
    source: TrackingSyncSourceMode;
    syncedCodes: string[];
    skippedCount: number;
    error?: string;
  };
}> {
  const normalizedList = inputs
    .slice(0, 150)
    .map(sanitizeSyncTrackingRecord)
    .filter(
      (item): item is { code: string; record: StoredTrackingOrderRecord } => item !== null
    );

  if (normalizedList.length === 0) {
    return {
      httpStatus: 400,
      body: {
        ok: false,
        source: deps?.modeOverride ?? 'firebase-rtdb',
        syncedCodes: [],
        skippedCount: inputs.length,
        error: 'No valid tracking order payload provided.',
      },
    };
  }

  const rtdbBaseUrl = getNormalizedRtdbBaseUrl();
  const mode: TrackingSyncSourceMode = deps?.modeOverride ?? 'firebase-rtdb';
  const syncedCodes: string[] = [];

  try {
    for (const item of normalizedList) {
      if (deps?.writeOrder) {
        await deps.writeOrder(item.code, item.record);
      } else {
        await writeTrackingOrderToFirebaseRtdb(rtdbBaseUrl, item.code, item.record);
      }
      syncedCodes.push(item.code);
    }

    return {
      httpStatus: 200,
      body: {
        ok: true,
        source: mode,
        syncedCodes,
        skippedCount: inputs.length - normalizedList.length,
      },
    };
  } catch (err) {
    return {
      httpStatus: 503,
      body: {
        ok: false,
        source: mode,
        syncedCodes,
        skippedCount: inputs.length - syncedCodes.length,
        error: err instanceof Error ? err.message : 'Unable to sync tracking order',
      },
    };
  }
}

export async function removeTrackingOrder(
  rawCode: unknown,
  deps?: {
    deleteOrder?: (code: string) => Promise<void>;
    modeOverride?: TrackingSyncSourceMode;
  }
): Promise<{
  httpStatus: number;
  body: { ok: boolean; source: TrackingSyncSourceMode; deletedCode?: string; error?: string };
}> {
  const code = normalizeTrackingCode(rawCode);
  if (!code) {
    return {
      httpStatus: 400,
      body: {
        ok: false,
        source: deps?.modeOverride ?? 'firebase-rtdb',
        error: 'Invalid trackingCode',
      },
    };
  }

  const rtdbBaseUrl = getNormalizedRtdbBaseUrl();
  const mode: TrackingSyncSourceMode = deps?.modeOverride ?? 'firebase-rtdb';

  try {
    if (deps?.deleteOrder) {
      await deps.deleteOrder(code);
    } else {
      await writeTrackingOrderToFirebaseRtdb(rtdbBaseUrl, code, null);
    }

    return {
      httpStatus: 200,
      body: {
        ok: true,
        source: mode,
        deletedCode: code,
      },
    };
  } catch (err) {
    return {
      httpStatus: 503,
      body: {
        ok: false,
        source: mode,
        error: err instanceof Error ? err.message : 'Unable to delete tracking order',
      },
    };
  }
}
