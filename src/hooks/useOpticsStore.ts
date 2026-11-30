import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { onAuthStateChanged, User } from 'firebase/auth';
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import {
  auth,
  db,
  handleFirestoreError,
  OperationType,
  testConnection,
} from '../lib/firebase';
import { authenticatedStorefrontFetch } from '../lib/storefrontProxy';
import {
  deleteStorefrontCatalogItem,
  fetchPublicStorefrontCatalog,
  fetchStorefrontDeletedOrderCodes,
  fetchStorefrontOrdersOnce,
  formatStorefrontErrorMessage,
  onStorefrontAuthChanged,
  signInStorefrontAdmin,
  signOutStorefrontAdmin,
  subscribeStorefrontDeletedOrderCodes,
  subscribeStorefrontOrders,
  deleteStorefrontOrder,
  saveStorefrontDeletedOrderCodes,
  updateStorefrontOrderStatus,
  upsertStorefrontCatalogItem,
} from '../lib/storefrontFirebase';
import {
  CustomerRecord,
  DEFAULT_WA_TEMPLATE,
  FirestoreConnectionCheck,
  PendingPriceSyncOp,
  PendingRepairSyncOp,
  PendingSyncOp,
  PendingWebOrderSyncOp,
  PendingWebProductSyncOp,
  PriceItem,
  PriceItemCategory,
  RepairRecord,
  ShopSettings,
  SyncCollectionKey,
  SyncErrorLogEntry,
  SyncState,
  UsageType,
  WebOrder,
  WebOrderStatus,
  WebProduct,
  WebProductCategory,
} from '../types/optics';
import {
  advanceHist,
  applyCustomerDeliverySettlement,
  applyRepairDeliverySettlement,
  buildPendingSyncBreakdown,
  buildStorefrontSlug,
  clampNumber,
  collectUnsyncedPreSignInRecords,
  DEFAULT_STOREFRONT_WEBSITE_URL,
  generateCustomerId,
  generatePriceItemId,
  generateRepairId,
  generateToken,
  generateWebProductId,
  mapWebOrderToCustomerInput,
  mapWebProductToStorefrontLens,
  mapWebProductToStorefrontProduct,
  normalizeCustomerRecord,
  normalizePriceCategory,
  normalizePriceItem,
  normalizeRepairRecord,
  normalizeUsageType,
  normalizeWebOrder,
  normalizeWebOrderStatus,
  normalizeWebProduct,
  normalizeWebProductCategory,
  parseFirestoreSyncErrorEntry,
  SAMPLE_CUSTOMERS,
  SAMPLE_REPAIRS,
  sanitizeAddPower,
  sanitizeEyeTuple,
  sanitizeFramePhoto,
  sanitizeId,
  sanitizeIpd,
  sanitizePickupDate,
  sanitizeProductColors,
  sanitizeToken,
  sanitizeWebsiteUrl,
  STARTER_PRICE_ITEMS,
  summarizeStorefrontCatalogCounts,
} from '../utils/optics';
import { useOnlineStatus } from './useOnlineStatus';

const STORAGE_CUSTOMERS_KEY = 'mido_customers_v2';
const LEGACY_CUSTOMERS_KEY = 'mido_customers';
const STORAGE_PENDING_KEY = 'mido_pending_ops_v1';
const STORAGE_PRICES_KEY = 'mido_prices_v1';
const STORAGE_PENDING_PRICES_KEY = 'mido_pending_price_ops_v1';
const STORAGE_REPAIRS_KEY = 'mido_repairs_v1';
const STORAGE_PENDING_REPAIRS_KEY = 'mido_pending_repair_ops_v1';
const STORAGE_WEB_PRODUCTS_KEY = 'mido_web_products_v1';
const STORAGE_PENDING_WEB_PRODUCTS_KEY = 'mido_pending_web_product_ops_v1';
const STORAGE_WEB_ORDERS_KEY = 'mido_web_orders_v1';
const STORAGE_DELETED_WEB_ORDER_CODES_KEY = 'mido_deleted_web_order_codes_v1';
const STORAGE_PENDING_WEB_ORDERS_KEY = 'mido_pending_web_order_ops_v1';
const STORAGE_SETTINGS_KEY = 'mido_settings_v1';
const STORAGE_LAST_SYNC_AT_KEY = 'mido_last_sync_at_v1';
const STORAGE_SYNC_ERROR_LOGS_KEY = 'mido_sync_error_logs_v1';
const MAX_SYNC_ERROR_LOGS = 50;

function readLastSyncAt(): number | null {
  try {
    const raw = localStorage.getItem(STORAGE_LAST_SYNC_AT_KEY);
    if (!raw) return null;
    const num = Number(raw);
    return Number.isFinite(num) && num > 0 ? num : null;
  } catch {
    return null;
  }
}

function writeLastSyncAt(ts: number): void {
  try {
    localStorage.setItem(STORAGE_LAST_SYNC_AT_KEY, String(ts));
  } catch {
    // Ignore storage quota errors gracefully
  }
}

function readSyncErrorLogs(): SyncErrorLogEntry[] {
  try {
    const raw = localStorage.getItem(STORAGE_SYNC_ERROR_LOGS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.slice(0, MAX_SYNC_ERROR_LOGS) : [];
  } catch {
    return [];
  }
}

function writeSyncErrorLogs(logs: SyncErrorLogEntry[]): void {
  try {
    localStorage.setItem(
      STORAGE_SYNC_ERROR_LOGS_KEY,
      JSON.stringify(logs.slice(0, MAX_SYNC_ERROR_LOGS))
    );
  } catch {
    // Ignore storage quota errors gracefully
  }
}

const DEFAULT_SETTINGS: ShopSettings = {
  shopName: 'Mido Optics',
  autoWhatsApp: true,
  waTemplate: DEFAULT_WA_TEMPLATE,
  publicBaseUrl: '',
  websiteUrl: DEFAULT_STOREFRONT_WEBSITE_URL,
  autoTransferWebOrdersToWhatsApp: true,
};

function readLocalCustomers(): CustomerRecord[] {
  try {
    const raw =
      localStorage.getItem(STORAGE_CUSTOMERS_KEY) ||
      localStorage.getItem(LEGACY_CUSTOMERS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .map(normalizeCustomerRecord)
      .filter((x): x is CustomerRecord => x !== null)
      .sort((a, b) => Date.parse(b.date) - Date.parse(a.date));
  } catch {
    return [];
  }
}

function writeLocalCustomers(list: CustomerRecord[]): void {
  try {
    localStorage.setItem(STORAGE_CUSTOMERS_KEY, JSON.stringify(list));
  } catch {
    // Ignore storage quota errors gracefully
  }
}

function readPendingOps(): PendingSyncOp[] {
  try {
    const raw = localStorage.getItem(STORAGE_PENDING_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function writePendingOps(ops: PendingSyncOp[]): void {
  try {
    localStorage.setItem(STORAGE_PENDING_KEY, JSON.stringify(ops));
  } catch {
    // Ignore storage quota errors gracefully
  }
}

function readLocalSettings(): ShopSettings {
  try {
    const raw = localStorage.getItem(STORAGE_SETTINGS_KEY);
    if (!raw) return DEFAULT_SETTINGS;
    const parsed = JSON.parse(raw);
    const savedUrl = sanitizeWebsiteUrl(parsed.websiteUrl);
    return {
      shopName: String(parsed.shopName || 'Mido Optics').slice(0, 80),
      autoWhatsApp: typeof parsed.autoWhatsApp === 'boolean' ? parsed.autoWhatsApp : true,
      waTemplate: String(parsed.waTemplate || DEFAULT_WA_TEMPLATE).slice(0, 600),
      publicBaseUrl: String(parsed.publicBaseUrl || '').trim().slice(0, 200),
      websiteUrl: savedUrl || DEFAULT_STOREFRONT_WEBSITE_URL,
      autoTransferWebOrdersToWhatsApp:
        typeof parsed.autoTransferWebOrdersToWhatsApp === 'boolean'
          ? parsed.autoTransferWebOrdersToWhatsApp
          : true,
    };
  } catch {
    return DEFAULT_SETTINGS;
  }
}

function writeLocalSettings(settings: ShopSettings): void {
  try {
    localStorage.setItem(STORAGE_SETTINGS_KEY, JSON.stringify(settings));
  } catch {
    // Ignore storage quota errors gracefully
  }
}

function readLocalPriceItems(): PriceItem[] {
  try {
    const raw = localStorage.getItem(STORAGE_PRICES_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .map(normalizePriceItem)
      .filter((x): x is PriceItem => x !== null)
      .sort((a, b) => b.updatedAtMs - a.updatedAtMs);
  } catch {
    return [];
  }
}

function writeLocalPriceItems(list: PriceItem[]): void {
  try {
    localStorage.setItem(STORAGE_PRICES_KEY, JSON.stringify(list));
  } catch {
    // Ignore storage quota errors gracefully
  }
}

function readPendingPriceOps(): PendingPriceSyncOp[] {
  try {
    const raw = localStorage.getItem(STORAGE_PENDING_PRICES_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function writePendingPriceOps(ops: PendingPriceSyncOp[]): void {
  try {
    localStorage.setItem(STORAGE_PENDING_PRICES_KEY, JSON.stringify(ops));
  } catch {
    // Ignore storage quota errors gracefully
  }
}

function readLocalRepairs(): RepairRecord[] {
  try {
    const raw = localStorage.getItem(STORAGE_REPAIRS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .map(normalizeRepairRecord)
      .filter((x): x is RepairRecord => x !== null)
      .sort((a, b) => Date.parse(b.date) - Date.parse(a.date));
  } catch {
    return [];
  }
}

function writeLocalRepairs(list: RepairRecord[]): void {
  try {
    localStorage.setItem(STORAGE_REPAIRS_KEY, JSON.stringify(list));
  } catch {
    // Ignore storage quota errors gracefully
  }
}

function readPendingRepairOps(): PendingRepairSyncOp[] {
  try {
    const raw = localStorage.getItem(STORAGE_PENDING_REPAIRS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function writePendingRepairOps(ops: PendingRepairSyncOp[]): void {
  try {
    localStorage.setItem(STORAGE_PENDING_REPAIRS_KEY, JSON.stringify(ops));
  } catch {
    // Ignore storage quota errors gracefully
  }
}

function readLocalWebProducts(): WebProduct[] {
  try {
    const raw = localStorage.getItem(STORAGE_WEB_PRODUCTS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .map(normalizeWebProduct)
      .filter((x): x is WebProduct => x !== null)
      .sort((a, b) => b.updatedAtMs - a.updatedAtMs);
  } catch {
    return [];
  }
}

function writeLocalWebProducts(list: WebProduct[]): void {
  try {
    localStorage.setItem(STORAGE_WEB_PRODUCTS_KEY, JSON.stringify(list));
  } catch {
    // Ignore storage quota errors gracefully
  }
}

function readPendingWebProductOps(): PendingWebProductSyncOp[] {
  try {
    const raw = localStorage.getItem(STORAGE_PENDING_WEB_PRODUCTS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function writePendingWebProductOps(ops: PendingWebProductSyncOp[]): void {
  try {
    localStorage.setItem(STORAGE_PENDING_WEB_PRODUCTS_KEY, JSON.stringify(ops));
  } catch {
    // Ignore storage quota errors gracefully
  }
}

function readLocalWebOrders(): WebOrder[] {
  try {
    const raw = localStorage.getItem(STORAGE_WEB_ORDERS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .map((item) => normalizeWebOrder(item, 'webhook'))
      .filter((x): x is WebOrder => x !== null)
      .sort((a, b) => b.createdAtMs - a.createdAtMs);
  } catch {
    return [];
  }
}

function writeLocalWebOrders(list: WebOrder[]): void {
  try {
    localStorage.setItem(STORAGE_WEB_ORDERS_KEY, JSON.stringify(list));
  } catch {
    // Ignore storage quota errors gracefully
  }
}

function normalizeWebOrderCode(value: unknown): string {
  return String(value || '').trim().toUpperCase().slice(0, 64);
}

function readDeletedWebOrderCodes(): string[] {
  try {
    const raw = localStorage.getItem(STORAGE_DELETED_WEB_ORDER_CODES_KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed)
      ? Array.from(new Set(parsed.map(normalizeWebOrderCode).filter(Boolean)))
      : [];
  } catch {
    return [];
  }
}

function writeDeletedWebOrderCodes(codes: string[]): void {
  try {
    localStorage.setItem(STORAGE_DELETED_WEB_ORDER_CODES_KEY, JSON.stringify(codes));
  } catch {
    // Keep the in-memory tombstones active if local storage is unavailable.
  }
}

function readPendingWebOrderOps(): PendingWebOrderSyncOp[] {
  try {
    const raw = localStorage.getItem(STORAGE_PENDING_WEB_ORDERS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function writePendingWebOrderOps(ops: PendingWebOrderSyncOp[]): void {
  try {
    localStorage.setItem(STORAGE_PENDING_WEB_ORDERS_KEY, JSON.stringify(ops));
  } catch {
    // Ignore storage quota errors gracefully
  }
}

export interface CustomerInput {
  id?: string;
  name: string;
  phone: string;
  frame: string;
  lens: string;
  framePrice?: number;
  lensPrice?: number;
  total: number;
  paid: number;
  photo: string;
  r: [string, string, string];
  l: [string, string, string];
  add?: string;
  ipd?: string;
  usageType?: UsageType;
  pickupDate: string;
}

export interface PriceItemInput {
  id?: string;
  name: string;
  category: PriceItemCategory;
  price: number;
  notes?: string;
  photo?: string;
}

export interface RepairInput {
  id?: string;
  name: string;
  phone: string;
  glassesType: string;
  weldingType: string;
  representativeName: string;
  cost: number;
  paid: number;
  notes?: string;
  pickupDate: string;
}

export interface WebProductInput {
  id?: string;
  name: string;
  category: WebProductCategory;
  price: number;
  brand?: string;
  discountPrice?: number;
  featured?: boolean;
  newArrival?: boolean;
  colors: string[];
  available: boolean;
  notes?: string;
  photo?: string;
}

export function useOpticsStore() {
  const isOnline = useOnlineStatus();
  const [user, setUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [customers, setCustomers] = useState<CustomerRecord[]>(() => readLocalCustomers());
  const [pendingOps, setPendingOps] = useState<PendingSyncOp[]>(() => readPendingOps());
  const [priceItems, setPriceItems] = useState<PriceItem[]>(() => readLocalPriceItems());
  const [pendingPriceOps, setPendingPriceOps] = useState<PendingPriceSyncOp[]>(() =>
    readPendingPriceOps()
  );
  const [repairs, setRepairs] = useState<RepairRecord[]>(() => readLocalRepairs());
  const [pendingRepairOps, setPendingRepairOps] = useState<PendingRepairSyncOp[]>(() =>
    readPendingRepairOps()
  );
  const [webProducts, setWebProducts] = useState<WebProduct[]>(() => readLocalWebProducts());
  const [pendingWebProductOps, setPendingWebProductOps] = useState<PendingWebProductSyncOp[]>(() =>
    readPendingWebProductOps()
  );
  const [webOrders, setWebOrders] = useState<WebOrder[]>(() => readLocalWebOrders());
  const [deletedWebOrderCodes, setDeletedWebOrderCodes] = useState<string[]>(() =>
    readDeletedWebOrderCodes()
  );
  const [pendingWebOrderOps, setPendingWebOrderOps] = useState<PendingWebOrderSyncOp[]>(() =>
    readPendingWebOrderOps()
  );
  const [settings, setSettings] = useState<ShopSettings>(() => readLocalSettings());
  const [firestorePendingWrites, setFirestorePendingWrites] = useState(false);
  const [syncError, setSyncError] = useState<string | null>(null);
  const [lastSuccessfulSyncAt, setLastSuccessfulSyncAt] = useState<number | null>(() =>
    readLastSyncAt()
  );
  const [syncErrorLogs, setSyncErrorLogs] = useState<SyncErrorLogEntry[]>(() =>
    readSyncErrorLogs()
  );
  const [connectionCheck, setConnectionCheck] = useState<FirestoreConnectionCheck>({
    status: 'unknown',
    checkedAt: null,
    latencyMs: null,
    message: '',
  });

  // Storefront integration live status
  const [storefrontUser, setStorefrontUser] = useState<User | null>(null);
  const [storefrontSyncStatus, setStorefrontSyncStatus] = useState<{
    state: 'idle' | 'syncing' | 'ok' | 'partial' | 'error';
    message: string;
    publicProductsCount?: number;
    publicLensesCount?: number;
    lastSyncedAt?: number;
  }>({ state: 'idle', message: '' });

  const knownServerCustomerIds = useRef<Set<string>>(new Set());
  const knownServerPriceIds = useRef<Set<string>>(new Set());
  const knownServerRepairIds = useRef<Set<string>>(new Set());
  const knownServerWebProductIds = useRef<Set<string>>(new Set());
  const knownServerWebOrderIds = useRef<Set<string>>(new Set());
  const deletedWebOrderCodesRef = useRef<Set<string>>(new Set(readDeletedWebOrderCodes()));
  const syncedDeletedOrderUserRef = useRef<string | null>(null);
  const autoConvertedOrderIds = useRef<Set<string>>(new Set());
  const convertedCustomerByOrderCode = useRef<Map<string, string>>(new Map());
  const cleanedDeletedOrderCustomerIds = useRef<Set<string>>(new Set());
  const isFlushing = useRef(false);
  const pendingFlushRequested = useRef(false);
  const userRef = useRef<User | null>(user);
  const isOnlineRef = useRef<boolean>(isOnline);
  const settingsRef = useRef<ShopSettings>(settings);
  const customersRef = useRef<CustomerRecord[]>(customers);
  const priceItemsRef = useRef<PriceItem[]>(priceItems);
  const repairsRef = useRef<RepairRecord[]>(repairs);
  const webProductsRef = useRef<WebProduct[]>(webProducts);
  const webOrdersRef = useRef<WebOrder[]>(webOrders);
  const pendingOpsRef = useRef<PendingSyncOp[]>(pendingOps);
  const pendingPriceOpsRef = useRef<PendingPriceSyncOp[]>(pendingPriceOps);
  const pendingRepairOpsRef = useRef<PendingRepairSyncOp[]>(pendingRepairOps);
  const pendingWebProductOpsRef = useRef<PendingWebProductSyncOp[]>(pendingWebProductOps);
  const pendingWebOrderOpsRef = useRef<PendingWebOrderSyncOp[]>(pendingWebOrderOps);

  useEffect(() => {
    userRef.current = user;
  }, [user]);
  useEffect(() => {
    isOnlineRef.current = isOnline;
  }, [isOnline]);
  useEffect(() => {
    settingsRef.current = settings;
    writeLocalSettings(settings);
  }, [settings]);

  // Persist local mirror whenever collections/pendingOps/settings change
  useEffect(() => {
    customersRef.current = customers;
    writeLocalCustomers(customers);
  }, [customers]);

  useEffect(() => {
    pendingOpsRef.current = pendingOps;
    writePendingOps(pendingOps);
  }, [pendingOps]);

  useEffect(() => {
    priceItemsRef.current = priceItems;
    writeLocalPriceItems(priceItems);
  }, [priceItems]);

  useEffect(() => {
    pendingPriceOpsRef.current = pendingPriceOps;
    writePendingPriceOps(pendingPriceOps);
  }, [pendingPriceOps]);

  useEffect(() => {
    repairsRef.current = repairs;
    writeLocalRepairs(repairs);
  }, [repairs]);

  useEffect(() => {
    pendingRepairOpsRef.current = pendingRepairOps;
    writePendingRepairOps(pendingRepairOps);
  }, [pendingRepairOps]);

  useEffect(() => {
    webProductsRef.current = webProducts;
    writeLocalWebProducts(webProducts);
  }, [webProducts]);

  useEffect(() => {
    pendingWebProductOpsRef.current = pendingWebProductOps;
    writePendingWebProductOps(pendingWebProductOps);
  }, [pendingWebProductOps]);

  useEffect(() => {
    webOrdersRef.current = webOrders;
    writeLocalWebOrders(webOrders);
  }, [webOrders]);

  useEffect(() => {
    const codes = Array.from(new Set(deletedWebOrderCodes.map(normalizeWebOrderCode).filter(Boolean)));
    deletedWebOrderCodesRef.current = new Set(codes);
    writeDeletedWebOrderCodes(codes);
  }, [deletedWebOrderCodes]);

  const rememberDeletedWebOrderCodes = useCallback((codes: string[]) => {
    const additions = codes
      .map(normalizeWebOrderCode)
      .filter((code) => Boolean(code) && !deletedWebOrderCodesRef.current.has(code));
    if (additions.length === 0) return;
    const next = Array.from(new Set([...deletedWebOrderCodesRef.current, ...additions]));
    deletedWebOrderCodesRef.current = new Set(next);
    writeDeletedWebOrderCodes(next);
    setDeletedWebOrderCodes(next);
  }, []);

  useEffect(() => {
    pendingWebOrderOpsRef.current = pendingWebOrderOps;
    writePendingWebOrderOps(pendingWebOrderOps);
  }, [pendingWebOrderOps]);

  const recordSuccessfulSync = useCallback((ts = Date.now()) => {
    setLastSuccessfulSyncAt(ts);
    writeLastSyncAt(ts);
  }, []);

  const appendSyncErrorLog = useCallback(
    (params: {
      err: unknown;
      source: SyncErrorLogEntry['source'];
      fallbackOperationType?: string;
      fallbackPath?: string | null;
    }): SyncErrorLogEntry => {
      const active = userRef.current;
      const entry = parseFirestoreSyncErrorEntry({
        err: params.err,
        source: params.source,
        fallbackOperationType: params.fallbackOperationType,
        fallbackPath: params.fallbackPath,
        authFallback: {
          uid: active?.uid ?? null,
          email: active?.email ?? null,
          emailVerified: active?.emailVerified ?? null,
        },
      });
      setSyncErrorLogs((prev) => {
        const latest = prev[0];
        if (
          latest &&
          latest.source === entry.source &&
          latest.operationType === entry.operationType &&
          latest.path === entry.path &&
          latest.message === entry.message &&
          entry.timestamp - latest.timestamp < 5_000
        ) {
          return prev;
        }
        const next = [entry, ...prev].slice(0, MAX_SYNC_ERROR_LOGS);
        writeSyncErrorLogs(next);
        return next;
      });
      return entry;
    },
    []
  );

  const clearSyncErrorLogs = useCallback(() => {
    setSyncErrorLogs([]);
    writeSyncErrorLogs([]);
    setSyncError(null);
  }, []);

  const removePendingSyncOp = useCallback((collectionKey: SyncCollectionKey, opId: string) => {
    switch (collectionKey) {
      case 'customers': {
        const next = pendingOpsRef.current.filter((op) => op.id !== opId);
        pendingOpsRef.current = next;
        writePendingOps(next);
        setPendingOps(next);
        break;
      }
      case 'prices': {
        const next = pendingPriceOpsRef.current.filter((op) => op.id !== opId);
        pendingPriceOpsRef.current = next;
        writePendingPriceOps(next);
        setPendingPriceOps(next);
        break;
      }
      case 'repairs': {
        const next = pendingRepairOpsRef.current.filter((op) => op.id !== opId);
        pendingRepairOpsRef.current = next;
        writePendingRepairOps(next);
        setPendingRepairOps(next);
        break;
      }
      case 'webProducts': {
        const next = pendingWebProductOpsRef.current.filter((op) => op.id !== opId);
        pendingWebProductOpsRef.current = next;
        writePendingWebProductOps(next);
        setPendingWebProductOps(next);
        break;
      }
      case 'webOrders': {
        const next = pendingWebOrderOpsRef.current.filter((op) => op.id !== opId);
        pendingWebOrderOpsRef.current = next;
        writePendingWebOrderOps(next);
        setPendingWebOrderOps(next);
        break;
      }
    }
  }, []);

  const checkCloudConnection = useCallback(async (): Promise<FirestoreConnectionCheck> => {
    setConnectionCheck((prev) => ({
      ...prev,
      status: 'checking',
      message: 'جاري فحص الاتصال بخادم Firestore...',
    }));
    const result = await testConnection();
    const nextCheck: FirestoreConnectionCheck = {
      status: result.status,
      checkedAt: result.checkedAt,
      latencyMs: result.latencyMs,
      message: result.message,
    };
    setConnectionCheck(nextCheck);
    if (result.status !== 'connected') {
      appendSyncErrorLog({
        err: new Error(result.message),
        source: 'connection',
        fallbackOperationType: OperationType.GET,
        fallbackPath: 'test/connection',
      });
    } else if (userRef.current?.emailVerified) {
      recordSuccessfulSync(result.checkedAt);
    }
    return nextCheck;
  }, [appendSyncErrorLog, recordSuccessfulSync]);

  // Watch primary Firebase auth state & secondary Storefront Firebase auth state
  useEffect(() => {
    const unsubMain = onAuthStateChanged(auth, (nextUser) => {
      setUser(nextUser);
      setAuthReady(true);
    });
    const unsubStorefront = onStorefrontAuthChanged((nextSfUser) => {
      setStorefrontUser(nextSfUser);
    });
    void checkCloudConnection();
    return () => {
      unsubMain();
      unsubStorefront();
    };
  }, [checkCloudConnection]);

  const commitUpsertToFirestore = useCallback(
    async (record: CustomerRecord, uid: string, shopName: string) => {
      const id = sanitizeId(record.id);
      const tok = sanitizeToken(record.tok);
      const customerRef = doc(db, 'customers', id);
      const trackRef = doc(db, 'track', tok);
      const batch = writeBatch(db);

      let existsOnServer = knownServerCustomerIds.current.has(id);
      if (!existsOnServer) {
        try {
          const existingCustSnap = await getDoc(customerRef);
          existsOnServer = existingCustSnap.exists();
          if (existsOnServer) {
            knownServerCustomerIds.current.add(id);
          }
        } catch {
          existsOnServer = false;
        }
      }

      const safeFramePrice = clampNumber(record.framePrice);
      const safeLensPrice = clampNumber(record.lensPrice);
      const safeTotal = clampNumber(record.total);
      const safePaid = clampNumber(record.paid);
      const safePhoto =
        record.photo && record.photo.startsWith('data:image/') && record.photo.length <= 350_000
          ? record.photo
          : '';
      const safeR = sanitizeEyeTuple(record.r);
      const safeL = sanitizeEyeTuple(record.l);
      const safeAdd = sanitizeAddPower(record.add);
      const safeIpd = sanitizeIpd(record.ipd);
      const safeUsageType = normalizeUsageType(record.usageType);
      const safeStatus = Math.max(0, Math.min(4, Math.trunc(record.status || 0)));
      const rawHist = Array.isArray(record.hist) ? record.hist.slice(0, 5) : [Date.now()];
      const safeHist = rawHist.map((item, idx) => {
        if (typeof item === 'number' && Number.isFinite(item) && item >= 0) {
          return Math.trunc(item);
        }
        return idx === 0 ? Date.now() : null;
      });
      if (safeHist.length === 0) {
        safeHist.push(Date.now());
      }
      const rawDate = String(record.date || '').trim().slice(0, 40);
      const safeDate = rawDate.length >= 10 ? rawDate : new Date().toISOString();
      const safeName = record.name.trim().slice(0, 120) || 'عميل';
      const safePhone = (record.phone || '').trim().slice(0, 30);
      const safeFrame = (record.frame || '').trim().slice(0, 120);
      const safeLens = (record.lens || '').trim().slice(0, 120);
      const safePickupDate = sanitizePickupDate(record.pickupDate);
      const safeDelivered = Boolean(record.delivered);

      if (existsOnServer) {
        batch.update(customerRef, {
          name: safeName,
          phone: safePhone,
          frame: safeFrame,
          lens: safeLens,
          framePrice: safeFramePrice,
          lensPrice: safeLensPrice,
          total: safeTotal,
          paid: safePaid,
          photo: safePhoto,
          r: safeR,
          l: safeL,
          add: safeAdd,
          ipd: safeIpd,
          usageType: safeUsageType,
          status: safeStatus,
          hist: safeHist,
          pickupDate: safePickupDate,
          delivered: safeDelivered,
          updatedAt: serverTimestamp(),
        });
      } else {
        batch.set(customerRef, {
          id,
          ownerId: uid,
          date: safeDate,
          name: safeName,
          phone: safePhone,
          frame: safeFrame,
          lens: safeLens,
          framePrice: safeFramePrice,
          lensPrice: safeLensPrice,
          total: safeTotal,
          paid: safePaid,
          photo: safePhoto,
          r: safeR,
          l: safeL,
          add: safeAdd,
          ipd: safeIpd,
          usageType: safeUsageType,
          status: safeStatus,
          hist: safeHist,
          tok,
          pickupDate: safePickupDate,
          delivered: safeDelivered,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }

      let trackExists = existsOnServer;
      try {
        const trackSnap = await getDoc(trackRef);
        trackExists = trackSnap.exists();
      } catch {
        trackExists = existsOnServer;
      }

      if (trackExists) {
        batch.update(trackRef, {
          shopName: shopName.slice(0, 80) || 'Mido Optics',
          n: safeName,
          frame: safeFrame,
          lens: safeLens,
          total: safeTotal,
          paid: safePaid,
          ph: safePhoto,
          r: safeR,
          l: safeL,
          add: safeAdd,
          ipd: safeIpd,
          usageType: safeUsageType,
          s: safeStatus,
          h: safeHist,
          pickupDate: safePickupDate,
          delivered: safeDelivered,
          updatedAt: serverTimestamp(),
        });
      } else {
        batch.set(trackRef, {
          tok,
          ownerId: uid,
          customerId: id,
          shopName: shopName.slice(0, 80) || 'Mido Optics',
          n: safeName,
          frame: safeFrame,
          lens: safeLens,
          total: safeTotal,
          paid: safePaid,
          ph: safePhoto,
          r: safeR,
          l: safeL,
          add: safeAdd,
          ipd: safeIpd,
          usageType: safeUsageType,
          s: safeStatus,
          h: safeHist,
          pickupDate: safePickupDate,
          delivered: safeDelivered,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }

      try {
        await batch.commit();
        knownServerCustomerIds.current.add(id);
      } catch (err) {
        handleFirestoreError(err, OperationType.WRITE, `customers/${id}`);
      }
    },
    []
  );

  const commitDeleteToFirestore = useCallback(async (customerId: string, tok?: string) => {
    const id = sanitizeId(customerId);
    const customerRef = doc(db, 'customers', id);
    let customerExists = knownServerCustomerIds.current.has(id);
    if (!customerExists) {
      try {
        const snap = await getDoc(customerRef);
        customerExists = snap.exists();
      } catch {
        customerExists = false;
      }
    }

    let trackRef: ReturnType<typeof doc> | null = null;
    let trackExists = false;
    if (tok) {
      const cleanTok = sanitizeToken(tok);
      if (cleanTok.length >= 8) {
        trackRef = doc(db, 'track', cleanTok);
        try {
          const trackSnap = await getDoc(trackRef);
          trackExists = trackSnap.exists();
        } catch {
          trackExists = false;
        }
      }
    }

    if (!customerExists && !trackExists) {
      knownServerCustomerIds.current.delete(id);
      return;
    }

    const batch = writeBatch(db);
    if (customerExists) {
      batch.delete(customerRef);
    }
    if (trackExists && trackRef) {
      batch.delete(trackRef);
    }
    try {
      await batch.commit();
      knownServerCustomerIds.current.delete(id);
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, `customers/${id}`);
    }
  }, []);

  const commitPriceUpsertToFirestore = useCallback(
    async (item: PriceItem, uid: string) => {
      const id = sanitizeId(item.id, 'p');
      const priceRef = doc(db, 'prices', id);

      let existsOnServer = knownServerPriceIds.current.has(id);
      if (!existsOnServer) {
        try {
          const snap = await getDoc(priceRef);
          existsOnServer = snap.exists();
          if (existsOnServer) {
            knownServerPriceIds.current.add(id);
          }
        } catch {
          existsOnServer = false;
        }
      }

      const safeName = item.name.trim().slice(0, 120) || 'صنف';
      const safeCategory = normalizePriceCategory(item.category);
      const safePrice = clampNumber(item.price);
      const safeNotes = (item.notes || '').trim().slice(0, 240);
      const safePhoto = safeCategory === 'frame' ? sanitizeFramePhoto(item.photo) : '';
      const safeCreatedAtMs = Math.max(0, Math.trunc(item.createdAtMs || Date.now()));
      const safeUpdatedAtMs = Math.max(0, Math.trunc(item.updatedAtMs || Date.now()));

      try {
        if (existsOnServer) {
          await updateDoc(priceRef, {
            name: safeName,
            category: safeCategory,
            price: safePrice,
            notes: safeNotes,
            photo: safePhoto,
            updatedAtMs: safeUpdatedAtMs,
            updatedAt: serverTimestamp(),
          });
        } else {
          await setDoc(priceRef, {
            id,
            ownerId: uid,
            name: safeName,
            category: safeCategory,
            price: safePrice,
            notes: safeNotes,
            photo: safePhoto,
            createdAtMs: safeCreatedAtMs,
            updatedAtMs: safeUpdatedAtMs,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
        }
        knownServerPriceIds.current.add(id);
      } catch (err) {
        handleFirestoreError(err, OperationType.WRITE, `prices/${id}`);
      }
    },
    []
  );

  const commitPriceDeleteToFirestore = useCallback(async (priceId: string) => {
    const id = sanitizeId(priceId, 'p');
    const priceRef = doc(db, 'prices', id);
    let exists = knownServerPriceIds.current.has(id);
    if (!exists) {
      try {
        const snap = await getDoc(priceRef);
        exists = snap.exists();
      } catch {
        exists = false;
      }
    }
    if (!exists) {
      knownServerPriceIds.current.delete(id);
      return;
    }
    try {
      await deleteDoc(priceRef);
      knownServerPriceIds.current.delete(id);
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, `prices/${id}`);
    }
  }, []);

  const commitRepairUpsertToFirestore = useCallback(
    async (record: RepairRecord, uid: string, shopName: string) => {
      const id = sanitizeId(record.id, 'r');
      const tok = sanitizeToken(record.tok);
      const repairRef = doc(db, 'repairs', id);
      const trackRef = doc(db, 'repairTrack', tok);
      const batch = writeBatch(db);

      let existsOnServer = knownServerRepairIds.current.has(id);
      if (!existsOnServer) {
        try {
          const existingSnap = await getDoc(repairRef);
          existsOnServer = existingSnap.exists();
          if (existsOnServer) {
            knownServerRepairIds.current.add(id);
          }
        } catch {
          existsOnServer = false;
        }
      }

      const safeCost = clampNumber(record.cost);
      const safePaid = clampNumber(record.paid);
      const safeStatus = Math.max(0, Math.min(4, Math.trunc(record.status || 0)));
      const rawHist = Array.isArray(record.hist) ? record.hist.slice(0, 5) : [Date.now()];
      const safeHist = rawHist.map((item, idx) => {
        if (typeof item === 'number' && Number.isFinite(item) && item >= 0) {
          return Math.trunc(item);
        }
        return idx === 0 ? Date.now() : null;
      });
      if (safeHist.length === 0) {
        safeHist.push(Date.now());
      }
      const rawDate = String(record.date || '').trim().slice(0, 40);
      const safeDate = rawDate.length >= 10 ? rawDate : new Date().toISOString();
      const safeName = record.name.trim().slice(0, 120) || 'عميل';
      const safePhone = (record.phone || '').trim().slice(0, 30);
      const safeGlasses = (record.glassesType || '').trim().slice(0, 120);
      const safeWelding = (record.weldingType || '').trim().slice(0, 120);
      const safeRep = (record.representativeName || '').trim().slice(0, 120);
      const safeNotes = (record.notes || '').trim().slice(0, 240);
      const safePickupDate = sanitizePickupDate(record.pickupDate);
      const safeDelivered = Boolean(record.delivered);

      if (existsOnServer) {
        batch.update(repairRef, {
          name: safeName,
          phone: safePhone,
          glassesType: safeGlasses,
          weldingType: safeWelding,
          representativeName: safeRep,
          cost: safeCost,
          paid: safePaid,
          notes: safeNotes,
          status: safeStatus,
          hist: safeHist,
          pickupDate: safePickupDate,
          delivered: safeDelivered,
          updatedAt: serverTimestamp(),
        });
      } else {
        batch.set(repairRef, {
          id,
          ownerId: uid,
          date: safeDate,
          name: safeName,
          phone: safePhone,
          glassesType: safeGlasses,
          weldingType: safeWelding,
          representativeName: safeRep,
          cost: safeCost,
          paid: safePaid,
          notes: safeNotes,
          status: safeStatus,
          hist: safeHist,
          tok,
          pickupDate: safePickupDate,
          delivered: safeDelivered,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }

      let trackExists = existsOnServer;
      try {
        const trackSnap = await getDoc(trackRef);
        trackExists = trackSnap.exists();
      } catch {
        trackExists = existsOnServer;
      }

      if (trackExists) {
        batch.update(trackRef, {
          shopName: shopName.slice(0, 80) || 'Mido Optics',
          n: safeName,
          glassesType: safeGlasses,
          weldingType: safeWelding,
          representativeName: safeRep,
          cost: safeCost,
          paid: safePaid,
          s: safeStatus,
          h: safeHist,
          pickupDate: safePickupDate,
          delivered: safeDelivered,
          updatedAt: serverTimestamp(),
        });
      } else {
        batch.set(trackRef, {
          tok,
          ownerId: uid,
          repairId: id,
          shopName: shopName.slice(0, 80) || 'Mido Optics',
          n: safeName,
          glassesType: safeGlasses,
          weldingType: safeWelding,
          representativeName: safeRep,
          cost: safeCost,
          paid: safePaid,
          s: safeStatus,
          h: safeHist,
          pickupDate: safePickupDate,
          delivered: safeDelivered,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }

      try {
        await batch.commit();
        knownServerRepairIds.current.add(id);
      } catch (err) {
        handleFirestoreError(err, OperationType.WRITE, `repairs/${id}`);
      }
    },
    []
  );

  const commitRepairDeleteToFirestore = useCallback(async (repairId: string, tok?: string) => {
    const id = sanitizeId(repairId, 'r');
    const repairRef = doc(db, 'repairs', id);
    let repairExists = knownServerRepairIds.current.has(id);
    if (!repairExists) {
      try {
        const snap = await getDoc(repairRef);
        repairExists = snap.exists();
      } catch {
        repairExists = false;
      }
    }

    let trackRef: ReturnType<typeof doc> | null = null;
    let trackExists = false;
    if (tok) {
      const cleanTok = sanitizeToken(tok);
      if (cleanTok.length >= 8) {
        trackRef = doc(db, 'repairTrack', cleanTok);
        try {
          const trackSnap = await getDoc(trackRef);
          trackExists = trackSnap.exists();
        } catch {
          trackExists = false;
        }
      }
    }

    if (!repairExists && !trackExists) {
      knownServerRepairIds.current.delete(id);
      return;
    }

    const batch = writeBatch(db);
    if (repairExists) {
      batch.delete(repairRef);
    }
    if (trackExists && trackRef) {
      batch.delete(trackRef);
    }
    try {
      await batch.commit();
      knownServerRepairIds.current.delete(id);
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, `repairs/${id}`);
    }
  }, []);

  const commitWebProductUpsertToFirestore = useCallback(
    async (product: WebProduct, uid: string) => {
      const id = sanitizeId(product.id, 'wp');
      const productRef = doc(db, 'webProducts', id);

      let existsOnServer = knownServerWebProductIds.current.has(id);
      if (!existsOnServer) {
        try {
          const snap = await getDoc(productRef);
          existsOnServer = snap.exists();
          if (existsOnServer) {
            knownServerWebProductIds.current.add(id);
          }
        } catch {
          existsOnServer = false;
        }
      }

      const safeName = product.name.trim().slice(0, 120) || 'منتج';
      const safeCategory = normalizeWebProductCategory(product.category);
      const safePrice = clampNumber(product.price);
      const safeColors = sanitizeProductColors(product.colors);
      const safeAvailable = Boolean(product.available);
      const safeNotes = (product.notes || '').trim().slice(0, 240);
      const safePhoto = sanitizeFramePhoto(product.photo);
      const safeCreatedAtMs = Math.max(0, Math.trunc(product.createdAtMs || Date.now()));
      const safeUpdatedAtMs = Math.max(0, Math.trunc(product.updatedAtMs || Date.now()));

      try {
        if (existsOnServer) {
          await updateDoc(productRef, {
            name: safeName,
            category: safeCategory,
            price: safePrice,
            colors: safeColors,
            available: safeAvailable,
            notes: safeNotes,
            photo: safePhoto,
            updatedAtMs: safeUpdatedAtMs,
            updatedAt: serverTimestamp(),
          });
        } else {
          await setDoc(productRef, {
            id,
            ownerId: uid,
            name: safeName,
            category: safeCategory,
            price: safePrice,
            colors: safeColors,
            available: safeAvailable,
            notes: safeNotes,
            photo: safePhoto,
            createdAtMs: safeCreatedAtMs,
            updatedAtMs: safeUpdatedAtMs,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
        }
        knownServerWebProductIds.current.add(id);
      } catch (err) {
        handleFirestoreError(err, OperationType.WRITE, `webProducts/${id}`);
      }
    },
    []
  );

  const commitWebProductDeleteToFirestore = useCallback(async (productId: string) => {
    const id = sanitizeId(productId, 'wp');
    const productRef = doc(db, 'webProducts', id);
    let exists = knownServerWebProductIds.current.has(id);
    if (!exists) {
      try {
        const snap = await getDoc(productRef);
        exists = snap.exists();
      } catch {
        exists = false;
      }
    }
    if (!exists) {
      knownServerWebProductIds.current.delete(id);
      return;
    }
    try {
      await deleteDoc(productRef);
      knownServerWebProductIds.current.delete(id);
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, `webProducts/${id}`);
    }
  }, []);

  const commitWebOrderUpsertToFirestore = useCallback(
    async (order: WebOrder, uid: string) => {
      const id = sanitizeId(order.id, 'wo');
      const orderRef = doc(db, 'webOrders', id);

      let existsOnServer = knownServerWebOrderIds.current.has(id);
      if (!existsOnServer) {
        try {
          const snap = await getDoc(orderRef);
          existsOnServer = snap.exists();
          if (existsOnServer) {
            knownServerWebOrderIds.current.add(id);
          }
        } catch {
          existsOnServer = false;
        }
      }

      const payload = {
        orderCode: String(order.orderCode || id).slice(0, 64),
        invoiceNumber: String(order.invoiceNumber || order.orderCode || id).slice(0, 64),
        orderType: order.orderType === 'preorder' ? 'preorder' : 'standard',
        customerName: order.customerName.trim().slice(0, 120) || 'عميل موقع',
        customerPhone: (order.customerPhone || '').trim().slice(0, 30),
        customerAddress: (order.customerAddress || '').trim().slice(0, 240),
        notes: (order.notes || '').trim().slice(0, 400),
        items: (order.items || []).slice(0, 50),
        prescription: order.prescription ?? null,
        frameSubtotal: clampNumber(order.frameSubtotal),
        lensSubtotal: clampNumber(order.lensSubtotal),
        total: clampNumber(order.total),
        status: normalizeWebOrderStatus(order.status),
        source: order.source || 'webhook',
        ...(order.convertedCustomerId
          ? { convertedCustomerId: sanitizeId(order.convertedCustomerId, 'c') }
          : {}),
        updatedAtMs: Math.max(0, Math.trunc(order.updatedAtMs || Date.now())),
        updatedAt: serverTimestamp(),
      };

      try {
        if (existsOnServer) {
          await updateDoc(orderRef, payload);
        } else {
          await setDoc(orderRef, {
            id,
            ownerId: uid,
            ...payload,
            createdAtMs: Math.max(0, Math.trunc(order.createdAtMs || Date.now())),
            createdAt: serverTimestamp(),
          });
        }
        knownServerWebOrderIds.current.add(id);
      } catch (err) {
        handleFirestoreError(err, OperationType.WRITE, `webOrders/${id}`);
      }
    },
    []
  );

  const commitWebOrderDeleteToFirestore = useCallback(async (orderId: string, orderCode?: string) => {
    const id = sanitizeId(orderId, 'wo');
    const orderRef = doc(db, 'webOrders', id);
    let exists = knownServerWebOrderIds.current.has(id);
    if (!exists) {
      try {
        const snap = await getDoc(orderRef);
        exists = snap.exists();
      } catch {
        exists = false;
      }
    }
    try {
      if (exists) {
        await deleteDoc(orderRef);
      }
      knownServerWebOrderIds.current.delete(id);
      if (orderCode && storefrontUser && !(user && user.emailVerified)) {
        await deleteStorefrontOrder(orderCode);
      }
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, `webOrders/${id}`);
    }
  }, [storefrontUser, user]);

  // Flush queued offline/pre-login ops when authenticated & online (with per-op isolation and timeout)
  const flushPendingOps = useCallback(async () => {
    const activeUser = userRef.current;
    if (!activeUser || !activeUser.emailVerified || !isOnlineRef.current) return;
    if (isFlushing.current) {
      pendingFlushRequested.current = true;
      return;
    }

    const runWithTimeout = async <T,>(promise: Promise<T>, label: string): Promise<T> => {
      let timerId: number | undefined;
      try {
        return await Promise.race([
          promise,
          new Promise<never>((_, reject) => {
            timerId = window.setTimeout(() => {
              reject(new Error(`انتهت مهلة المزامنة (${label}) — تحقق من الاتصال وأعد المحاولة`));
            }, 15_000);
          }),
        ]);
      } finally {
        if (timerId !== undefined) window.clearTimeout(timerId);
      }
    };

    const opsToRun = [...pendingOpsRef.current];
    const priceOpsToRun = [...pendingPriceOpsRef.current];
    const repairOpsToRun = [...pendingRepairOpsRef.current];
    const webProductOpsToRun = [...pendingWebProductOpsRef.current];
    const webOrderOpsToRun = [...pendingWebOrderOpsRef.current];

    if (
      opsToRun.length === 0 &&
      priceOpsToRun.length === 0 &&
      repairOpsToRun.length === 0 &&
      webProductOpsToRun.length === 0 &&
      webOrderOpsToRun.length === 0
    ) {
      return;
    }

    isFlushing.current = true;
    let firstErrorMessage: string | null = null;

    try {
      const shopName = settingsRef.current.shopName;
      let succeededTotal = 0;

      const succeededIds = new Set<string>();
      for (const op of opsToRun) {
        try {
          if (op.type === 'upsert' && op.record) {
            await runWithTimeout(
              commitUpsertToFirestore(op.record, activeUser.uid, shopName),
              'العملاء'
            );
            succeededIds.add(op.id);
            succeededTotal += 1;
          } else if (op.type === 'delete') {
            await runWithTimeout(
              commitDeleteToFirestore(op.customerId, op.tok),
              'حذف العميل'
            );
            succeededIds.add(op.id);
            succeededTotal += 1;
          }
        } catch (err) {
          const entry = appendSyncErrorLog({
            err,
            source: 'flush',
            fallbackOperationType: op.type === 'delete' ? OperationType.DELETE : OperationType.WRITE,
            fallbackPath: `customers/${op.customerId}`,
          });
          if (!firstErrorMessage) {
            firstErrorMessage = entry.message || 'تعذر مزامنة بعض العملاء';
          }
        }
      }
      if (succeededIds.size > 0) {
        setPendingOps((prev) => prev.filter((op) => !succeededIds.has(op.id)));
      }

      const succeededPriceOpIds = new Set<string>();
      for (const op of priceOpsToRun) {
        try {
          if (op.type === 'upsert' && op.item) {
            await runWithTimeout(
              commitPriceUpsertToFirestore(op.item, activeUser.uid),
              'الأسعار'
            );
            succeededPriceOpIds.add(op.id);
            succeededTotal += 1;
          } else if (op.type === 'delete') {
            await runWithTimeout(
              commitPriceDeleteToFirestore(op.priceId),
              'حذف السعر'
            );
            succeededPriceOpIds.add(op.id);
            succeededTotal += 1;
          }
        } catch (err) {
          const entry = appendSyncErrorLog({
            err,
            source: 'flush',
            fallbackOperationType: op.type === 'delete' ? OperationType.DELETE : OperationType.WRITE,
            fallbackPath: `prices/${op.priceId}`,
          });
          if (!firstErrorMessage) {
            firstErrorMessage = entry.message || 'تعذر مزامنة قائمة الأسعار';
          }
        }
      }
      if (succeededPriceOpIds.size > 0) {
        setPendingPriceOps((prev) => prev.filter((op) => !succeededPriceOpIds.has(op.id)));
      }

      const succeededRepairOpIds = new Set<string>();
      for (const op of repairOpsToRun) {
        try {
          if (op.type === 'upsert' && op.record) {
            await runWithTimeout(
              commitRepairUpsertToFirestore(op.record, activeUser.uid, shopName),
              'التصليحات'
            );
            succeededRepairOpIds.add(op.id);
            succeededTotal += 1;
          } else if (op.type === 'delete') {
            await runWithTimeout(
              commitRepairDeleteToFirestore(op.repairId, op.tok),
              'حذف التصليح'
            );
            succeededRepairOpIds.add(op.id);
            succeededTotal += 1;
          }
        } catch (err) {
          const entry = appendSyncErrorLog({
            err,
            source: 'flush',
            fallbackOperationType: op.type === 'delete' ? OperationType.DELETE : OperationType.WRITE,
            fallbackPath: `repairs/${op.repairId}`,
          });
          if (!firstErrorMessage) {
            firstErrorMessage = entry.message || 'تعذر مزامنة التصليحات';
          }
        }
      }
      if (succeededRepairOpIds.size > 0) {
        setPendingRepairOps((prev) => prev.filter((op) => !succeededRepairOpIds.has(op.id)));
      }

      const succeededWebProductOpIds = new Set<string>();
      for (const op of webProductOpsToRun) {
        try {
          if (op.type === 'upsert' && op.product) {
            await runWithTimeout(
              commitWebProductUpsertToFirestore(op.product, activeUser.uid),
              'منتجات الموقع'
            );
            succeededWebProductOpIds.add(op.id);
            succeededTotal += 1;
          } else if (op.type === 'delete') {
            await runWithTimeout(
              commitWebProductDeleteToFirestore(op.productId),
              'حذف منتج الموقع'
            );
            succeededWebProductOpIds.add(op.id);
            succeededTotal += 1;
          }
        } catch (err) {
          const entry = appendSyncErrorLog({
            err,
            source: 'flush',
            fallbackOperationType: op.type === 'delete' ? OperationType.DELETE : OperationType.WRITE,
            fallbackPath: `webProducts/${op.productId}`,
          });
          if (!firstErrorMessage) {
            firstErrorMessage = entry.message || 'تعذر مزامنة منتجات الموقع';
          }
        }
      }
      if (succeededWebProductOpIds.size > 0) {
        setPendingWebProductOps((prev) =>
          prev.filter((op) => !succeededWebProductOpIds.has(op.id))
        );
      }

      const succeededWebOrderOpIds = new Set<string>();
      for (const op of webOrderOpsToRun) {
        try {
          if (op.type === 'upsert' && op.order) {
            await runWithTimeout(
              commitWebOrderUpsertToFirestore(op.order, activeUser.uid),
              'طلبات الموقع'
            );
            succeededWebOrderOpIds.add(op.id);
            succeededTotal += 1;
          } else if (op.type === 'delete') {
            await runWithTimeout(
              commitWebOrderDeleteToFirestore(op.orderId, op.orderCode),
              'حذف طلب الموقع'
            );
            succeededWebOrderOpIds.add(op.id);
            succeededTotal += 1;
          }
        } catch (err) {
          const entry = appendSyncErrorLog({
            err,
            source: 'flush',
            fallbackOperationType: op.type === 'delete' ? OperationType.DELETE : OperationType.WRITE,
            fallbackPath: `webOrders/${op.orderId}`,
          });
          if (!firstErrorMessage) {
            firstErrorMessage = entry.message || 'تعذر مزامنة طلبات الموقع';
          }
        }
      }
      if (succeededWebOrderOpIds.size > 0) {
        setPendingWebOrderOps((prev) =>
          prev.filter((op) => !succeededWebOrderOpIds.has(op.id))
        );
      }

      if (!firstErrorMessage && succeededTotal > 0) {
        recordSuccessfulSync();
      }
      setSyncError(firstErrorMessage);
    } finally {
      isFlushing.current = false;
      if (pendingFlushRequested.current) {
        pendingFlushRequested.current = false;
        window.setTimeout(() => {
          void flushPendingOps();
        }, 120);
      }
    }
  }, [
    commitUpsertToFirestore,
    commitDeleteToFirestore,
    commitPriceUpsertToFirestore,
    commitPriceDeleteToFirestore,
    commitRepairUpsertToFirestore,
    commitRepairDeleteToFirestore,
    commitWebProductUpsertToFirestore,
    commitWebProductDeleteToFirestore,
    commitWebOrderUpsertToFirestore,
    commitWebOrderDeleteToFirestore,
    appendSyncErrorLog,
    recordSuccessfulSync,
  ]);

  useEffect(() => {
    void flushPendingOps();
  }, [
    user,
    isOnline,
    pendingOps,
    pendingPriceOps,
    pendingRepairOps,
    pendingWebProductOps,
    pendingWebOrderOps,
    flushPendingOps,
  ]);

  // Attach real-time Firestore listeners once authenticated
  useEffect(() => {
    if (!authReady || !user || !user.emailVerified) {
      knownServerCustomerIds.current.clear();
      knownServerPriceIds.current.clear();
      knownServerRepairIds.current.clear();
      knownServerWebProductIds.current.clear();
      knownServerWebOrderIds.current.clear();
      setFirestorePendingWrites(false);
      return;
    }

    const q = query(collection(db, 'customers'), where('ownerId', '==', user.uid));
    let isFirstSnapshot = true;

    const unsubCustomers = onSnapshot(
      q,
      { includeMetadataChanges: true },
      (snapshot) => {
        setFirestorePendingWrites(snapshot.metadata.hasPendingWrites);
        if (!snapshot.metadata.fromCache && !snapshot.metadata.hasPendingWrites) {
          recordSuccessfulSync();
          setSyncError(null);
        }

        const serverList: CustomerRecord[] = [];
        const nextKnown = new Set<string>();

        for (const docSnap of snapshot.docs) {
          const normalized = normalizeCustomerRecord(docSnap.data());
          if (normalized) {
            serverList.push(normalized);
            nextKnown.add(normalized.id);
          }
        }

        knownServerCustomerIds.current = nextKnown;

        // Queue any local pre-sign-in records (no ownerId) even when cloud already has records
        if (isFirstSnapshot) {
          isFirstSnapshot = false;
          const localOnly = collectUnsyncedPreSignInRecords({
            localRecords: readLocalCustomers(),
            serverKnownIds: nextKnown,
            pendingOps: readPendingOps(),
            getPendingId: (op) => op.customerId,
          });
          if (localOnly.length > 0) {
            setPendingOps((prev) => {
              const existingCustIds = new Set(prev.map((p) => p.customerId));
              const additions: PendingSyncOp[] = localOnly
                .filter((c) => !existingCustIds.has(c.id))
                .map((c) => ({
                  id: `migrate_${c.id}_${Date.now()}`,
                  type: 'upsert',
                  customerId: c.id,
                  record: { ...c, ownerId: user.uid },
                  tok: c.tok,
                  queuedAt: Date.now(),
                }));
              return additions.length ? [...prev, ...additions] : prev;
            });
          }
        }

        // Merge any un-flushed local pending operations on top of snapshot
        const currentPending = readPendingOps();
        const pendingDeletes = new Set(
          currentPending.filter((op) => op.type === 'delete').map((op) => op.customerId)
        );
        const pendingUpserts = new Map<string, CustomerRecord>();
        for (const op of currentPending) {
          if (op.type === 'upsert' && op.record) {
            pendingUpserts.set(op.customerId, op.record);
          }
        }

        const mergedMap = new Map<string, CustomerRecord>();
        for (const item of serverList) {
          if (!pendingDeletes.has(item.id)) {
            mergedMap.set(item.id, item);
          }
        }
        for (const [id, rec] of pendingUpserts.entries()) {
          mergedMap.set(id, rec);
        }

        const sorted = Array.from(mergedMap.values()).sort(
          (a, b) => Date.parse(b.date) - Date.parse(a.date)
        );
        setCustomers(sorted);
      },
      (err) => {
        const entry = appendSyncErrorLog({
          err,
          source: 'listener',
          fallbackOperationType: OperationType.LIST,
          fallbackPath: 'customers',
        });
        setSyncError(entry.message);
        try {
          handleFirestoreError(err, OperationType.LIST, 'customers');
        } catch {
          // Structured error logged in handleFirestoreError; keep app running offline-first
        }
      }
    );

    const settingsRef = doc(db, 'settings', user.uid);
    const unsubSettings = onSnapshot(
      settingsRef,
      { includeMetadataChanges: true },
      (snap) => {
        if (!snap.metadata.fromCache && !snap.metadata.hasPendingWrites) {
          recordSuccessfulSync();
        }
        if (snap.exists()) {
          const d = snap.data();
          const savedUrl = sanitizeWebsiteUrl(d.websiteUrl);
          setSettings({
            shopName: String(d.shopName || 'Mido Optics').slice(0, 80),
            autoWhatsApp: typeof d.autoWhatsApp === 'boolean' ? d.autoWhatsApp : true,
            waTemplate: String(d.waTemplate || DEFAULT_WA_TEMPLATE).slice(0, 600),
            publicBaseUrl: String(d.publicBaseUrl || '').trim().slice(0, 200),
            websiteUrl: savedUrl || DEFAULT_STOREFRONT_WEBSITE_URL,
            autoTransferWebOrdersToWhatsApp:
              typeof d.autoTransferWebOrdersToWhatsApp === 'boolean'
                ? d.autoTransferWebOrdersToWhatsApp
                : true,
          });
        }
      },
      (err) => {
        const entry = appendSyncErrorLog({
          err,
          source: 'listener',
          fallbackOperationType: OperationType.GET,
          fallbackPath: `settings/${user.uid}`,
        });
        setSyncError(entry.message);
        try {
          handleFirestoreError(err, OperationType.GET, `settings/${user.uid}`);
        } catch {
          // Structured error logged in handleFirestoreError; keep app running offline-first
        }
      }
    );

    const pricesQuery = query(collection(db, 'prices'), where('ownerId', '==', user.uid));
    let isFirstPriceSnapshot = true;

    const unsubPrices = onSnapshot(
      pricesQuery,
      { includeMetadataChanges: true },
      (snapshot) => {
        if (!snapshot.metadata.fromCache && !snapshot.metadata.hasPendingWrites) {
          recordSuccessfulSync();
        }
        const serverPrices: PriceItem[] = [];
        const nextKnownPrices = new Set<string>();

        for (const docSnap of snapshot.docs) {
          const normalized = normalizePriceItem(docSnap.data());
          if (normalized) {
            serverPrices.push(normalized);
            nextKnownPrices.add(normalized.id);
          }
        }

        knownServerPriceIds.current = nextKnownPrices;

        if (isFirstPriceSnapshot) {
          isFirstPriceSnapshot = false;
          const localOnlyPrices = collectUnsyncedPreSignInRecords({
            localRecords: readLocalPriceItems(),
            serverKnownIds: nextKnownPrices,
            pendingOps: readPendingPriceOps(),
            getPendingId: (op) => op.priceId,
          });
          if (localOnlyPrices.length > 0) {
            setPendingPriceOps((prev) => {
              const existingPriceIds = new Set(prev.map((p) => p.priceId));
              const additions: PendingPriceSyncOp[] = localOnlyPrices
                .filter((item) => !existingPriceIds.has(item.id))
                .map((item) => ({
                  id: `migrate_price_${item.id}_${Date.now()}`,
                  type: 'upsert',
                  priceId: item.id,
                  item: { ...item, ownerId: user.uid },
                  queuedAt: Date.now(),
                }));
              return additions.length ? [...prev, ...additions] : prev;
            });
          }
        }

        const currentPendingPrices = readPendingPriceOps();
        const pendingDeletes = new Set(
          currentPendingPrices.filter((op) => op.type === 'delete').map((op) => op.priceId)
        );
        const pendingUpserts = new Map<string, PriceItem>();
        for (const op of currentPendingPrices) {
          if (op.type === 'upsert' && op.item) {
            pendingUpserts.set(op.priceId, op.item);
          }
        }

        const mergedPrices = new Map<string, PriceItem>();
        for (const item of serverPrices) {
          if (!pendingDeletes.has(item.id)) {
            mergedPrices.set(item.id, item);
          }
        }
        for (const [id, item] of pendingUpserts.entries()) {
          mergedPrices.set(id, item);
        }

        setPriceItems(
          Array.from(mergedPrices.values()).sort((a, b) => b.updatedAtMs - a.updatedAtMs)
        );
      },
      (err) => {
        const entry = appendSyncErrorLog({
          err,
          source: 'listener',
          fallbackOperationType: OperationType.LIST,
          fallbackPath: 'prices',
        });
        setSyncError(entry.message);
        try {
          handleFirestoreError(err, OperationType.LIST, 'prices');
        } catch {
          // Structured error logged in handleFirestoreError; keep app running offline-first
        }
      }
    );

    const repairsQuery = query(collection(db, 'repairs'), where('ownerId', '==', user.uid));
    let isFirstRepairSnapshot = true;

    const unsubRepairs = onSnapshot(
      repairsQuery,
      { includeMetadataChanges: true },
      (snapshot) => {
        if (!snapshot.metadata.fromCache && !snapshot.metadata.hasPendingWrites) {
          recordSuccessfulSync();
        }
        const serverRepairs: RepairRecord[] = [];
        const nextKnownRepairs = new Set<string>();

        for (const docSnap of snapshot.docs) {
          const normalized = normalizeRepairRecord(docSnap.data());
          if (normalized) {
            serverRepairs.push(normalized);
            nextKnownRepairs.add(normalized.id);
          }
        }

        knownServerRepairIds.current = nextKnownRepairs;

        if (isFirstRepairSnapshot) {
          isFirstRepairSnapshot = false;
          const localOnlyRepairs = collectUnsyncedPreSignInRecords({
            localRecords: readLocalRepairs(),
            serverKnownIds: nextKnownRepairs,
            pendingOps: readPendingRepairOps(),
            getPendingId: (op) => op.repairId,
          });
          if (localOnlyRepairs.length > 0) {
            setPendingRepairOps((prev) => {
              const existingRepairIds = new Set(prev.map((p) => p.repairId));
              const additions: PendingRepairSyncOp[] = localOnlyRepairs
                .filter((r) => !existingRepairIds.has(r.id))
                .map((r) => ({
                  id: `migrate_rep_${r.id}_${Date.now()}`,
                  type: 'upsert',
                  repairId: r.id,
                  record: { ...r, ownerId: user.uid },
                  tok: r.tok,
                  queuedAt: Date.now(),
                }));
              return additions.length ? [...prev, ...additions] : prev;
            });
          }
        }

        const currentPendingRepairs = readPendingRepairOps();
        const pendingDeletes = new Set(
          currentPendingRepairs.filter((op) => op.type === 'delete').map((op) => op.repairId)
        );
        const pendingUpserts = new Map<string, RepairRecord>();
        for (const op of currentPendingRepairs) {
          if (op.type === 'upsert' && op.record) {
            pendingUpserts.set(op.repairId, op.record);
          }
        }

        const mergedRepairs = new Map<string, RepairRecord>();
        for (const item of serverRepairs) {
          if (!pendingDeletes.has(item.id)) {
            mergedRepairs.set(item.id, item);
          }
        }
        for (const [id, rec] of pendingUpserts.entries()) {
          mergedRepairs.set(id, rec);
        }

        setRepairs(
          Array.from(mergedRepairs.values()).sort(
            (a, b) => Date.parse(b.date) - Date.parse(a.date)
          )
        );
      },
      (err) => {
        const entry = appendSyncErrorLog({
          err,
          source: 'listener',
          fallbackOperationType: OperationType.LIST,
          fallbackPath: 'repairs',
        });
        setSyncError(entry.message);
        try {
          handleFirestoreError(err, OperationType.LIST, 'repairs');
        } catch {
          // Structured error logged in handleFirestoreError; keep app running offline-first
        }
      }
    );

    const webProductsQuery = query(
      collection(db, 'webProducts'),
      where('ownerId', '==', user.uid)
    );
    let isFirstWebProductSnapshot = true;

    const unsubWebProducts = onSnapshot(
      webProductsQuery,
      { includeMetadataChanges: true },
      (snapshot) => {
        if (!snapshot.metadata.fromCache && !snapshot.metadata.hasPendingWrites) {
          recordSuccessfulSync();
        }
        const serverProducts: WebProduct[] = [];
        const nextKnownProducts = new Set<string>();

        for (const docSnap of snapshot.docs) {
          const normalized = normalizeWebProduct(docSnap.data());
          if (normalized) {
            serverProducts.push(normalized);
            nextKnownProducts.add(normalized.id);
          }
        }

        knownServerWebProductIds.current = nextKnownProducts;

        if (isFirstWebProductSnapshot) {
          isFirstWebProductSnapshot = false;
          const localOnlyProducts = collectUnsyncedPreSignInRecords({
            localRecords: readLocalWebProducts(),
            serverKnownIds: nextKnownProducts,
            pendingOps: readPendingWebProductOps(),
            getPendingId: (op) => op.productId,
          });
          if (localOnlyProducts.length > 0) {
            setPendingWebProductOps((prev) => {
              const existingIds = new Set(prev.map((p) => p.productId));
              const additions: PendingWebProductSyncOp[] = localOnlyProducts
                .filter((item) => !existingIds.has(item.id))
                .map((item) => ({
                  id: `migrate_wp_${item.id}_${Date.now()}`,
                  type: 'upsert',
                  productId: item.id,
                  product: { ...item, ownerId: user.uid },
                  queuedAt: Date.now(),
                }));
              return additions.length ? [...prev, ...additions] : prev;
            });
          }
        }

        const currentPendingProducts = readPendingWebProductOps();
        const pendingDeletes = new Set(
          currentPendingProducts.filter((op) => op.type === 'delete').map((op) => op.productId)
        );
        const pendingUpserts = new Map<string, WebProduct>();
        for (const op of currentPendingProducts) {
          if (op.type === 'upsert' && op.product) {
            pendingUpserts.set(op.productId, op.product);
          }
        }

        const mergedProducts = new Map<string, WebProduct>();
        for (const item of serverProducts) {
          if (!pendingDeletes.has(item.id)) {
            mergedProducts.set(item.id, item);
          }
        }
        for (const [id, item] of pendingUpserts.entries()) {
          mergedProducts.set(id, item);
        }

        const sortedWebProducts = Array.from(mergedProducts.values()).sort(
          (a, b) => b.updatedAtMs - a.updatedAtMs
        );
        setWebProducts(sortedWebProducts);
        const publishedCounts = summarizeStorefrontCatalogCounts(sortedWebProducts);
        setStorefrontSyncStatus((prev) => ({
          ...prev,
          publicProductsCount: publishedCounts.publishedProductsCount,
          publicLensesCount: publishedCounts.publishedLensesCount,
        }));
        if (sortedWebProducts.length > 0) {
          void fetch('/api/storefront/local-catalog', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ products: sortedWebProducts }),
          }).catch(() => {});
        }
      },
      (err) => {
        const entry = appendSyncErrorLog({
          err,
          source: 'listener',
          fallbackOperationType: OperationType.LIST,
          fallbackPath: 'webProducts',
        });
        setSyncError(entry.message);
        try {
          handleFirestoreError(err, OperationType.LIST, 'webProducts');
        } catch {
          // Structured error logged in handleFirestoreError; keep app running offline-first
        }
      }
    );

    const webOrdersQuery = query(
      collection(db, 'webOrders'),
      where('ownerId', '==', user.uid)
    );
    let isFirstWebOrderSnapshot = true;

    const unsubWebOrders = onSnapshot(
      webOrdersQuery,
      { includeMetadataChanges: true },
      (snapshot) => {
        if (!snapshot.metadata.fromCache && !snapshot.metadata.hasPendingWrites) {
          recordSuccessfulSync();
        }
        const serverOrders: WebOrder[] = [];
        const nextKnownOrders = new Set<string>();

        for (const docSnap of snapshot.docs) {
          const normalized = normalizeWebOrder(docSnap.data(), 'webhook');
          if (normalized) {
            serverOrders.push(normalized);
            nextKnownOrders.add(normalized.id);
          }
        }

        knownServerWebOrderIds.current = nextKnownOrders;

        if (isFirstWebOrderSnapshot) {
          isFirstWebOrderSnapshot = false;
          const localOnlyOrders = collectUnsyncedPreSignInRecords({
            localRecords: readLocalWebOrders(),
            serverKnownIds: nextKnownOrders,
            pendingOps: readPendingWebOrderOps(),
            getPendingId: (op) => op.orderId,
          });
          if (localOnlyOrders.length > 0) {
            setPendingWebOrderOps((prev) => {
              const existingIds = new Set(prev.map((p) => p.orderId));
              const additions: PendingWebOrderSyncOp[] = localOnlyOrders
                .filter((item) => {
                  const code = normalizeWebOrderCode(item.orderCode);
                  return !existingIds.has(item.id) && !(code && deletedWebOrderCodesRef.current.has(code));
                })
                .map((item) => ({
                  id: `migrate_wo_${item.id}_${Date.now()}`,
                  type: 'upsert',
                  orderId: item.id,
                  orderCode: item.orderCode,
                  order: { ...item, ownerId: user.uid },
                  queuedAt: Date.now(),
                }));
              return additions.length ? [...prev, ...additions] : prev;
            });
          }
        }

        const currentPendingOrders = readPendingWebOrderOps();
        const pendingDeletes = new Set(
          currentPendingOrders.filter((op) => op.type === 'delete').map((op) => op.orderId)
        );
        const pendingUpserts = new Map<string, WebOrder>();
        for (const op of currentPendingOrders) {
          const code = normalizeWebOrderCode(op.orderCode || op.order?.orderCode);
          if (op.type === 'upsert' && op.order && !(code && deletedWebOrderCodesRef.current.has(code))) {
            pendingUpserts.set(op.orderId, op.order);
          }
        }

        const mergedOrders = new Map<string, WebOrder>();
        for (const item of serverOrders) {
          const code = normalizeWebOrderCode(item.orderCode);
          if (!pendingDeletes.has(item.id) && !(code && deletedWebOrderCodesRef.current.has(code))) {
            mergedOrders.set(item.id, item);
          }
        }
        for (const [id, item] of pendingUpserts.entries()) {
          mergedOrders.set(id, item);
        }

        setWebOrders(
          Array.from(mergedOrders.values()).sort((a, b) => b.createdAtMs - a.createdAtMs)
        );
      },
      (err) => {
        const entry = appendSyncErrorLog({
          err,
          source: 'listener',
          fallbackOperationType: OperationType.LIST,
          fallbackPath: 'webOrders',
        });
        setSyncError(entry.message);
        try {
          handleFirestoreError(err, OperationType.LIST, 'webOrders');
        } catch {
          // Structured error logged in handleFirestoreError; keep app running offline-first
        }
      }
    );

    return () => {
      unsubCustomers();
      unsubSettings();
      unsubPrices();
      unsubRepairs();
      unsubWebProducts();
      unsubWebOrders();
    };
  }, [authReady, user, appendSyncErrorLog, recordSuccessfulSync]);

  const queueOrSyncUpsert = useCallback(
    (record: CustomerRecord) => {
      // Queue-first persistence guarantees edits survive offline states, network errors, and reloads
      const opRecord = user ? { ...record, ownerId: record.ownerId || user.uid } : record;
      setPendingOps((prev) => [
        ...prev.filter((op) => op.customerId !== record.id),
        {
          id: `op_${record.id}_${Date.now()}`,
          type: 'upsert',
          customerId: record.id,
          record: opRecord,
          tok: opRecord.tok,
          queuedAt: Date.now(),
        },
      ]);
    },
    [user]
  );

  const saveCustomer = useCallback(
    (input: CustomerInput): { record: CustomerRecord; isNew: boolean } => {
      const existing = input.id ? customers.find((c) => c.id === input.id) : undefined;
      const isNew = !existing;
      const nowIso = new Date().toISOString();

      const record: CustomerRecord = existing
        ? {
            ...existing,
            name: input.name.trim().slice(0, 120),
            phone: input.phone.trim().slice(0, 30),
            frame: input.frame.trim().slice(0, 120),
            lens: input.lens.trim().slice(0, 120),
            framePrice: clampNumber(input.framePrice),
            lensPrice: clampNumber(input.lensPrice),
            total: clampNumber(input.total),
            paid: clampNumber(input.paid),
            photo: input.photo || '',
            r: sanitizeEyeTuple(input.r),
            l: sanitizeEyeTuple(input.l),
            add: sanitizeAddPower(input.add),
            ipd: sanitizeIpd(input.ipd),
            usageType: normalizeUsageType(input.usageType),
            pickupDate: sanitizePickupDate(input.pickupDate),
          }
        : {
            id: generateCustomerId(),
            ownerId: user?.uid,
            date: nowIso,
            name: input.name.trim().slice(0, 120),
            phone: input.phone.trim().slice(0, 30),
            frame: input.frame.trim().slice(0, 120),
            lens: input.lens.trim().slice(0, 120),
            framePrice: clampNumber(input.framePrice),
            lensPrice: clampNumber(input.lensPrice),
            total: clampNumber(input.total),
            paid: clampNumber(input.paid),
            photo: input.photo || '',
            r: sanitizeEyeTuple(input.r),
            l: sanitizeEyeTuple(input.l),
            add: sanitizeAddPower(input.add),
            ipd: sanitizeIpd(input.ipd),
            usageType: normalizeUsageType(input.usageType),
            status: 0,
            hist: [Date.now()],
            tok: generateToken(10),
            pickupDate: sanitizePickupDate(input.pickupDate),
            delivered: false,
          };

      setCustomers((prev) => {
        if (existing) {
          return prev.map((item) => (item.id === record.id ? record : item));
        }
        return [record, ...prev];
      });

      queueOrSyncUpsert(record);
      return { record, isNew };
    },
    [customers, user, queueOrSyncUpsert]
  );

  const updateOrderStage = useCallback(
    (customerId: string, nextStage: number): CustomerRecord | null => {
      const target = customers.find((c) => c.id === customerId);
      if (!target) return null;
      const clampedStage = Math.max(0, Math.min(4, Math.trunc(nextStage)));
      const updated: CustomerRecord = {
        ...target,
        status: clampedStage,
        hist: advanceHist(target.hist, clampedStage, Date.now()),
      };
      setCustomers((prev) => prev.map((c) => (c.id === customerId ? updated : c)));
      queueOrSyncUpsert(updated);
      return updated;
    },
    [customers, queueOrSyncUpsert]
  );

  const markCustomerDelivered = useCallback(
    (customerId: string): CustomerRecord | null => {
      const target = customers.find((c) => c.id === customerId);
      if (!target) return null;
      const updated = applyCustomerDeliverySettlement(target, Date.now());
      setCustomers((prev) => prev.map((c) => (c.id === customerId ? updated : c)));
      queueOrSyncUpsert(updated);
      return updated;
    },
    [customers, queueOrSyncUpsert]
  );

  const restoreCustomerOrder = useCallback(
    (customerId: string): CustomerRecord | null => {
      const target = customers.find((c) => c.id === customerId);
      if (!target) return null;
      const updated: CustomerRecord = {
        ...target,
        delivered: false,
      };
      setCustomers((prev) => prev.map((c) => (c.id === customerId ? updated : c)));
      queueOrSyncUpsert(updated);
      return updated;
    },
    [customers, queueOrSyncUpsert]
  );

  const deleteCustomer = useCallback(
    (customerId: string) => {
      const target = customersRef.current.find((c) => c.id === customerId);
      setCustomers((prev) => prev.filter((c) => c.id !== customerId));
      cleanedDeletedOrderCustomerIds.current.add(customerId);
      for (const [orderCode, convertedCustomerId] of convertedCustomerByOrderCode.current) {
        if (convertedCustomerId === customerId) convertedCustomerByOrderCode.current.delete(orderCode);
      }

      setPendingOps((prev) => [
        ...prev.filter((op) => op.customerId !== customerId),
        {
          id: `del_${customerId}_${Date.now()}`,
          type: 'delete',
          customerId,
          tok: target?.tok,
          queuedAt: Date.now(),
        },
      ]);
    },
    []
  );

  useEffect(() => {
    const deletedCodes = new Set(deletedWebOrderCodes.map(normalizeWebOrderCode).filter(Boolean));
    if (deletedCodes.size === 0) return;

    const customerIds = new Set<string>();
    for (const [orderCode, customerId] of convertedCustomerByOrderCode.current) {
      if (deletedCodes.has(orderCode)) customerIds.add(customerId);
    }
    for (const order of webOrders) {
      if (deletedCodes.has(normalizeWebOrderCode(order.orderCode)) && order.convertedCustomerId) {
        customerIds.add(order.convertedCustomerId);
      }
    }

    for (const customerId of customerIds) {
      if (!cleanedDeletedOrderCustomerIds.current.has(customerId)) deleteCustomer(customerId);
    }

    if (webOrders.some((order) => deletedCodes.has(normalizeWebOrderCode(order.orderCode)))) {
      setWebOrders((current) =>
        current.filter((order) => !deletedCodes.has(normalizeWebOrderCode(order.orderCode)))
      );
    }
  }, [deletedWebOrderCodes, webOrders, deleteCustomer]);

  const importCustomers = useCallback(
    (rawArray: unknown[]): number => {
      const normalized = rawArray
        .map(normalizeCustomerRecord)
        .filter((x): x is CustomerRecord => x !== null);
      if (normalized.length === 0) return 0;

      setCustomers((prev) => {
        const map = new Map<string, CustomerRecord>();
        for (const c of prev) map.set(c.id, c);
        for (const c of normalized) map.set(c.id, c);
        return Array.from(map.values()).sort(
          (a, b) => Date.parse(b.date) - Date.parse(a.date)
        );
      });

      for (const rec of normalized) {
        queueOrSyncUpsert(rec);
      }
      return normalized.length;
    },
    [queueOrSyncUpsert]
  );

  const loadSampleData = useCallback(() => {
    return importCustomers(SAMPLE_CUSTOMERS);
  }, [importCustomers]);

  const syncSettingsToFirestore = useCallback(
    async (next: ShopSettings, uid: string) => {
      const settingsRef = doc(db, 'settings', uid);
      try {
        const snap = await getDoc(settingsRef);
        const payload = {
          shopName: next.shopName,
          autoWhatsApp: next.autoWhatsApp,
          waTemplate: next.waTemplate,
          publicBaseUrl: next.publicBaseUrl,
          websiteUrl: next.websiteUrl || '',
          autoTransferWebOrdersToWhatsApp: Boolean(next.autoTransferWebOrdersToWhatsApp),
          updatedAt: serverTimestamp(),
        };
        if (snap.exists()) {
          await updateDoc(settingsRef, payload);
        } else {
          await setDoc(settingsRef, {
            ownerId: uid,
            ...payload,
            createdAt: serverTimestamp(),
          });
        }
        setSyncError(null);
        recordSuccessfulSync();
      } catch (err) {
        const entry = appendSyncErrorLog({
          err,
          source: 'settings',
          fallbackOperationType: OperationType.WRITE,
          fallbackPath: `settings/${uid}`,
        });
        setSyncError(entry.message || 'تعذر حفظ الإعدادات بالسحابة');
        handleFirestoreError(err, OperationType.WRITE, `settings/${uid}`);
      }
    },
    [appendSyncErrorLog, recordSuccessfulSync]
  );

  const updateSettings = useCallback(
    async (patch: Partial<ShopSettings>) => {
      const current = settingsRef.current;
      const next: ShopSettings = {
        ...current,
        ...patch,
        shopName: String(patch.shopName ?? current.shopName).slice(0, 80) || 'Mido Optics',
        waTemplate: String(patch.waTemplate ?? current.waTemplate).slice(0, 600),
        publicBaseUrl: String(patch.publicBaseUrl ?? current.publicBaseUrl).trim().slice(0, 200),
        websiteUrl: sanitizeWebsiteUrl(patch.websiteUrl ?? current.websiteUrl),
        autoTransferWebOrdersToWhatsApp:
          typeof patch.autoTransferWebOrdersToWhatsApp === 'boolean'
            ? patch.autoTransferWebOrdersToWhatsApp
            : current.autoTransferWebOrdersToWhatsApp ?? true,
      };
      setSettings(next);

      if (user && user.emailVerified) {
        await syncSettingsToFirestore(next, user.uid);
      }
    },
    [user, syncSettingsToFirestore]
  );

  const queueOrSyncPriceUpsert = useCallback(
    (item: PriceItem) => {
      const opItem = user ? { ...item, ownerId: item.ownerId || user.uid } : item;
      setPendingPriceOps((prev) => [
        ...prev.filter((op) => op.priceId !== item.id),
        {
          id: `price_op_${item.id}_${Date.now()}`,
          type: 'upsert',
          priceId: item.id,
          item: opItem,
          queuedAt: Date.now(),
        },
      ]);
    },
    [user]
  );

  const savePriceItem = useCallback(
    (input: PriceItemInput): { item: PriceItem; isNew: boolean } => {
      const existing = input.id ? priceItems.find((p) => p.id === input.id) : undefined;
      const isNew = !existing;
      const nowMs = Date.now();

      const safeCategory = normalizePriceCategory(input.category);
      const safePhoto = safeCategory === 'frame' ? sanitizeFramePhoto(input.photo) : '';

      const item: PriceItem = existing
        ? {
            ...existing,
            name: input.name.trim().slice(0, 120),
            category: safeCategory,
            price: clampNumber(input.price),
            notes: (input.notes || '').trim().slice(0, 240),
            photo: safePhoto,
            updatedAtMs: nowMs,
          }
        : {
            id: generatePriceItemId(),
            ownerId: user?.uid,
            name: input.name.trim().slice(0, 120),
            category: safeCategory,
            price: clampNumber(input.price),
            notes: (input.notes || '').trim().slice(0, 240),
            photo: safePhoto,
            createdAtMs: nowMs,
            updatedAtMs: nowMs,
          };

      setPriceItems((prev) => {
        if (existing) {
          return prev
            .map((p) => (p.id === item.id ? item : p))
            .sort((a, b) => b.updatedAtMs - a.updatedAtMs);
        }
        return [item, ...prev];
      });

      queueOrSyncPriceUpsert(item);
      return { item, isNew };
    },
    [priceItems, user, queueOrSyncPriceUpsert]
  );

  const deletePriceItem = useCallback((priceId: string) => {
    setPriceItems((prev) => prev.filter((p) => p.id !== priceId));
    setPendingPriceOps((prev) => [
      ...prev.filter((op) => op.priceId !== priceId),
      {
        id: `del_price_${priceId}_${Date.now()}`,
        type: 'delete',
        priceId,
        queuedAt: Date.now(),
      },
    ]);
  }, []);

  const loadStarterPriceItems = useCallback((): number => {
    const existingNames = new Set(
      priceItems.map((item) => `${item.category}::${item.name.trim().toLowerCase()}`)
    );
    const additions = STARTER_PRICE_ITEMS.filter(
      (item) => !existingNames.has(`${item.category}::${item.name.trim().toLowerCase()}`)
    ).map((item) => ({
      ...item,
      ownerId: user?.uid,
    }));

    if (additions.length === 0) return 0;

    setPriceItems((prev) =>
      [...additions, ...prev].sort((a, b) => b.updatedAtMs - a.updatedAtMs)
    );
    for (const item of additions) {
      queueOrSyncPriceUpsert(item);
    }
    return additions.length;
  }, [priceItems, user, queueOrSyncPriceUpsert]);

  const queueOrSyncRepairUpsert = useCallback(
    (record: RepairRecord) => {
      const opRecord = user ? { ...record, ownerId: record.ownerId || user.uid } : record;
      setPendingRepairOps((prev) => [
        ...prev.filter((op) => op.repairId !== record.id),
        {
          id: `rep_op_${record.id}_${Date.now()}`,
          type: 'upsert',
          repairId: record.id,
          record: opRecord,
          tok: opRecord.tok,
          queuedAt: Date.now(),
        },
      ]);
    },
    [user]
  );

  const saveRepair = useCallback(
    (input: RepairInput): { record: RepairRecord; isNew: boolean } => {
      const existing = input.id ? repairs.find((r) => r.id === input.id) : undefined;
      const isNew = !existing;
      const nowIso = new Date().toISOString();

      const record: RepairRecord = existing
        ? {
            ...existing,
            name: input.name.trim().slice(0, 120),
            phone: input.phone.trim().slice(0, 30),
            glassesType: input.glassesType.trim().slice(0, 120),
            weldingType: input.weldingType.trim().slice(0, 120),
            representativeName: input.representativeName.trim().slice(0, 120),
            cost: clampNumber(input.cost),
            paid: clampNumber(input.paid),
            notes: (input.notes || '').trim().slice(0, 240),
            pickupDate: sanitizePickupDate(input.pickupDate),
          }
        : {
            id: generateRepairId(),
            ownerId: user?.uid,
            date: nowIso,
            name: input.name.trim().slice(0, 120),
            phone: input.phone.trim().slice(0, 30),
            glassesType: input.glassesType.trim().slice(0, 120),
            weldingType: input.weldingType.trim().slice(0, 120),
            representativeName: input.representativeName.trim().slice(0, 120),
            cost: clampNumber(input.cost),
            paid: clampNumber(input.paid),
            notes: (input.notes || '').trim().slice(0, 240),
            status: 0,
            hist: [Date.now()],
            tok: generateToken(10),
            pickupDate: sanitizePickupDate(input.pickupDate),
            delivered: false,
          };

      setRepairs((prev) => {
        if (existing) {
          return prev.map((item) => (item.id === record.id ? record : item));
        }
        return [record, ...prev];
      });

      queueOrSyncRepairUpsert(record);
      return { record, isNew };
    },
    [repairs, user, queueOrSyncRepairUpsert]
  );

  const updateRepairStage = useCallback(
    (repairId: string, nextStage: number): RepairRecord | null => {
      const target = repairs.find((r) => r.id === repairId);
      if (!target) return null;
      const clampedStage = Math.max(0, Math.min(4, Math.trunc(nextStage)));
      const updated: RepairRecord = {
        ...target,
        status: clampedStage,
        hist: advanceHist(target.hist, clampedStage, Date.now()),
      };
      setRepairs((prev) => prev.map((r) => (r.id === repairId ? updated : r)));
      queueOrSyncRepairUpsert(updated);
      return updated;
    },
    [repairs, queueOrSyncRepairUpsert]
  );

  const markRepairDelivered = useCallback(
    (repairId: string): RepairRecord | null => {
      const target = repairs.find((r) => r.id === repairId);
      if (!target) return null;
      const updated = applyRepairDeliverySettlement(target, Date.now());
      setRepairs((prev) => prev.map((r) => (r.id === repairId ? updated : r)));
      queueOrSyncRepairUpsert(updated);
      return updated;
    },
    [repairs, queueOrSyncRepairUpsert]
  );

  const restoreRepairOrder = useCallback(
    (repairId: string): RepairRecord | null => {
      const target = repairs.find((r) => r.id === repairId);
      if (!target) return null;
      const updated: RepairRecord = {
        ...target,
        delivered: false,
      };
      setRepairs((prev) => prev.map((r) => (r.id === repairId ? updated : r)));
      queueOrSyncRepairUpsert(updated);
      return updated;
    },
    [repairs, queueOrSyncRepairUpsert]
  );

  const deleteRepair = useCallback((repairId: string) => {
    const target = repairsRef.current.find((r) => r.id === repairId);
    setRepairs((prev) => prev.filter((r) => r.id !== repairId));
    setPendingRepairOps((prev) => [
      ...prev.filter((op) => op.repairId !== repairId),
      {
        id: `del_rep_${repairId}_${Date.now()}`,
        type: 'delete',
        repairId,
        tok: target?.tok,
        queuedAt: Date.now(),
      },
    ]);
  }, []);

  const importRepairs = useCallback(
    (rawArray: unknown[]): number => {
      const normalized = rawArray
        .map(normalizeRepairRecord)
        .filter((x): x is RepairRecord => x !== null);
      if (normalized.length === 0) return 0;

      setRepairs((prev) => {
        const map = new Map<string, RepairRecord>();
        for (const r of prev) map.set(r.id, r);
        for (const r of normalized) map.set(r.id, r);
        return Array.from(map.values()).sort(
          (a, b) => Date.parse(b.date) - Date.parse(a.date)
        );
      });

      for (const rec of normalized) {
        queueOrSyncRepairUpsert(rec);
      }
      return normalized.length;
    },
    [queueOrSyncRepairUpsert]
  );

  const loadSampleRepairs = useCallback(() => {
    return importRepairs(SAMPLE_REPAIRS);
  }, [importRepairs]);

  const queueOrSyncWebProductUpsert = useCallback(
    (product: WebProduct) => {
      const opProduct = user ? { ...product, ownerId: product.ownerId || user.uid } : product;
      setPendingWebProductOps((prev) => [
        ...prev.filter((op) => op.productId !== product.id),
        {
          id: `wp_op_${product.id}_${Date.now()}`,
          type: 'upsert',
          productId: product.id,
          product: opProduct,
          queuedAt: Date.now(),
        },
      ]);
    },
    [user]
  );

  const pushSingleProductToStorefront = useCallback(
    async (product: WebProduct): Promise<{ synced: boolean; note: string }> => {
      const targetUrl = sanitizeWebsiteUrl(settings.websiteUrl);
      let localCatalogOk = false;
      let firebaseOk = false;
      let restOk = false;
      const notes: string[] = [];

      // 1. Always sync to the local shared storefront catalog (/shop)
      try {
        const localRes = await fetch('/api/storefront/local-catalog', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ product }),
        });
        if (localRes.ok && localRes.headers.get('content-type')?.includes('application/json')) {
          localCatalogOk = true;
        }
      } catch {
        // Offline or server unavailable; localStorage remains source of truth until online
      }

      // 2. Optionally push to Storefront Firebase when connected
      if (storefrontUser) {
        try {
          const sfRes = await upsertStorefrontCatalogItem(product);
          if (sfRes.ok) {
            firebaseOk = true;
          }
        } catch (err) {
          if (!localCatalogOk) {
            notes.push(formatStorefrontErrorMessage(err, storefrontUser.email, 'catalog'));
          }
        }
      }

      // 3. Push to external website API if configured
      if (targetUrl) {
        try {
          const isLens = product.category === 'lenses';
          const payload = isLens
            ? mapWebProductToStorefrontLens(product)
            : mapWebProductToStorefrontProduct(product);
          const slugId = isLens
            ? buildStorefrontSlug(product.id, 'lens')
            : buildStorefrontSlug(product.id, 'prod');
          const res = await authenticatedStorefrontFetch('/api/storefront/proxy', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              websiteUrl: targetUrl,
              path: isLens ? `/api/external/lenses/${slugId}` : `/api/external/products/${slugId}`,
              method: 'PUT',
              payload,
            }),
          });
          if (res.ok) {
            const data = (await res.json()) as { ok?: boolean; upstreamStatus?: number; data?: { error?: string } };
            if (data.ok) restOk = true;
          }
        } catch {
          // External storefront REST API is optional
        }
      }

      if (localCatalogOk || firebaseOk || restOk) {
        const msg =
          firebaseOk || restOk
            ? `تمت مزامنة «${product.name}» مع المتجر والموقع بنجاح`
            : `تم نشر «${product.name}» في واجهة المتجر (/shop) بنجاح`;
        setStorefrontSyncStatus((prev) => ({
          ...prev,
          state: 'ok',
          message: msg,
          lastSyncedAt: Date.now(),
        }));
        return { synced: true, note: msg };
      }

      const fallbackMsg = notes[0] || 'تم حفظ المنتج محلياً، وسيتم نشره تلقائياً عند توفر الاتصال';
      setStorefrontSyncStatus((prev) => ({
        ...prev,
        state: notes.length ? 'error' : 'partial',
        message: fallbackMsg,
      }));
      return { synced: false, note: fallbackMsg };
    },
    [settings.websiteUrl, storefrontUser]
  );

  const saveWebProduct = useCallback(
    (input: WebProductInput): { product: WebProduct; isNew: boolean } => {
      const existing = input.id ? webProducts.find((p) => p.id === input.id) : undefined;
      const isNew = !existing;
      const nowMs = Date.now();

      const product: WebProduct = existing
        ? {
            ...existing,
            name: input.name.trim().slice(0, 120),
            category: normalizeWebProductCategory(input.category),
            price: clampNumber(input.price),
            brand: (input.brand || '').trim().slice(0, 100),
            discountPrice: input.discountPrice && input.discountPrice > 0 ? clampNumber(input.discountPrice) : undefined,
            featured: Boolean(input.featured),
            newArrival: Boolean(input.newArrival),
            colors: sanitizeProductColors(input.colors),
            available: Boolean(input.available),
            notes: (input.notes || '').trim().slice(0, 240),
            photo: sanitizeFramePhoto(input.photo),
            updatedAtMs: nowMs,
          }
        : {
            id: generateWebProductId(),
            ownerId: user?.uid,
            name: input.name.trim().slice(0, 120),
            category: normalizeWebProductCategory(input.category),
            price: clampNumber(input.price),
            brand: (input.brand || '').trim().slice(0, 100),
            discountPrice: input.discountPrice && input.discountPrice > 0 ? clampNumber(input.discountPrice) : undefined,
            featured: Boolean(input.featured),
            newArrival: Boolean(input.newArrival),
            colors: sanitizeProductColors(input.colors),
            available: Boolean(input.available),
            notes: (input.notes || '').trim().slice(0, 240),
            photo: sanitizeFramePhoto(input.photo),
            createdAtMs: nowMs,
            updatedAtMs: nowMs,
          };

      setWebProducts((prev) => {
        if (existing) {
          return prev
            .map((p) => (p.id === product.id ? product : p))
            .sort((a, b) => b.updatedAtMs - a.updatedAtMs);
        }
        return [product, ...prev];
      });

      queueOrSyncWebProductUpsert(product);
      void pushSingleProductToStorefront(product);
      return { product, isNew };
    },
    [webProducts, user, queueOrSyncWebProductUpsert, pushSingleProductToStorefront]
  );

  const toggleWebProductAvailability = useCallback(
    (productId: string, nextAvailable?: boolean): WebProduct | null => {
      const target = webProducts.find((p) => p.id === productId);
      if (!target) return null;
      const next = typeof nextAvailable === 'boolean' ? nextAvailable : !target.available;
      const nowMs = Date.now();
      const updated: WebProduct = {
        ...target,
        available: next,
        updatedAtMs: nowMs,
      };

      setWebProducts((prev) =>
        prev
          .map((p) => (p.id === productId ? updated : p))
          .sort((a, b) => b.updatedAtMs - a.updatedAtMs)
      );

      queueOrSyncWebProductUpsert(updated);
      void pushSingleProductToStorefront(updated);
      return updated;
    },
    [webProducts, queueOrSyncWebProductUpsert, pushSingleProductToStorefront]
  );

  const deleteWebProduct = useCallback(
    (productId: string) => {
      const target = webProducts.find((p) => p.id === productId);
      setWebProducts((prev) => prev.filter((p) => p.id !== productId));

      setPendingWebProductOps((prev) => [
        ...prev.filter((op) => op.productId !== productId),
        {
          id: `del_wp_${productId}_${Date.now()}`,
          type: 'delete',
          productId,
          queuedAt: Date.now(),
        },
      ]);

      void fetch(`/api/storefront/local-catalog/${encodeURIComponent(productId)}`, {
        method: 'DELETE',
      }).catch(() => {});

      if (target && storefrontUser) {
        void deleteStorefrontCatalogItem(target).catch(() => {});
      }

      if (target) {
        const targetUrl = sanitizeWebsiteUrl(settings.websiteUrl);
        const isLens = target.category === 'lenses';
        const externalKey = buildStorefrontSlug(target.id, isLens ? 'lens' : 'prod');
        if (targetUrl) {
          void authenticatedStorefrontFetch('/api/storefront/proxy', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              websiteUrl: targetUrl,
              path: `/api/external/${isLens ? 'lenses' : 'products'}/${externalKey}`,
              method: 'DELETE',
            }),
          }).catch(() => {});
        }
      }
    },
    [webProducts, storefrontUser, settings.websiteUrl]
  );

  const syncAllProductsToStorefront = useCallback(async (): Promise<{
    synced: number;
    total: number;
    message: string;
  }> => {
    const currentProducts = webProductsRef.current;
    setStorefrontSyncStatus((prev) => ({
      ...prev,
      state: 'syncing',
      message: 'جاري مزامنة جميع المنتجات والعدسات مع المتجر...',
    }));

    // 1. Ensure cloud Firestore copy for all webProducts when signed in
    const activeUser = userRef.current;
    if (activeUser && activeUser.emailVerified && currentProducts.length > 0) {
      const existingIds = new Set(pendingWebProductOpsRef.current.map((op) => op.productId));
      const additions: PendingWebProductSyncOp[] = currentProducts
        .filter((p) => !existingIds.has(p.id) && !knownServerWebProductIds.current.has(sanitizeId(p.id, 'wp')))
        .map((p) => ({
          id: `sync_wp_${p.id}_${Date.now()}`,
          type: 'upsert',
          productId: p.id,
          product: { ...p, ownerId: p.ownerId || activeUser.uid },
          queuedAt: Date.now(),
        }));
      if (additions.length > 0) {
        const nextOps = [...pendingWebProductOpsRef.current, ...additions];
        pendingWebProductOpsRef.current = nextOps;
        writePendingWebProductOps(nextOps);
        setPendingWebProductOps(nextOps);
      }
      void flushPendingOps();
    }

    // 2. Push entire list to local /shop catalog endpoint
    let localBatchOk = false;
    try {
      const localRes = await fetch('/api/storefront/local-catalog', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ products: currentProducts }),
      });
      localBatchOk =
        localRes.ok && Boolean(localRes.headers.get('content-type')?.includes('application/json'));
    } catch {
      // ignore if offline
    }

    let synced = 0;
    let lastErrorNote = '';
    for (const product of currentProducts) {
      const res = await pushSingleProductToStorefront(product);
      if (res.synced) {
        synced += 1;
      } else if (res.note) {
        lastErrorNote = res.note;
      }
    }

    let cloudCounts: { publishedProductsCount: number; publishedLensesCount: number } | undefined;
    try {
      cloudCounts = await fetchPublicStorefrontCatalog();
    } catch {
      cloudCounts = undefined;
    }

    const counts = summarizeStorefrontCatalogCounts(currentProducts, cloudCounts);
    const allLocalPublished = currentProducts.length === 0 ? localBatchOk : synced === currentProducts.length;
    const msg =
      currentProducts.length === 0
        ? 'تم فحص التزامن مع واجهة المتجر (/shop) بنجاح — لا توجد منتجات مضافة بعد'
        : synced === currentProducts.length
        ? `تمت مزامنة ${synced} من ${currentProducts.length} منتج مع واجهة المتجر (/shop) بنجاح`
        : lastErrorNote || `تمت مزامنة ${synced} من ${currentProducts.length} منتج مع المتجر`;

    setStorefrontSyncStatus({
      state: allLocalPublished ? 'ok' : 'partial',
      message: msg,
      publicProductsCount: counts.publishedProductsCount,
      publicLensesCount: counts.publishedLensesCount,
      lastSyncedAt: Date.now(),
    });
    return { synced, total: currentProducts.length, message: msg };
  }, [pushSingleProductToStorefront, flushPendingOps]);

  // WebOrders CRUD + Auto-ingestion from Storefront Firebase & Webhook server + Transfer to WhatsApp Follow-Up
  const queueOrSyncWebOrderUpsert = useCallback(
    (order: WebOrder) => {
      const opOrder = user ? { ...order, ownerId: order.ownerId || user.uid } : order;
      setPendingWebOrderOps((prev) => [
        ...prev.filter((op) => op.orderId !== order.id),
        {
          id: `wo_op_${order.id}_${Date.now()}`,
          type: 'upsert',
          orderId: order.id,
          orderCode: order.orderCode,
          order: opOrder,
          queuedAt: Date.now(),
        },
      ]);
    },
    [user]
  );

  const upsertIncomingWebOrders = useCallback(
    (incoming: WebOrder[]): number => {
      if (!incoming.length) return 0;

      const normalizedIncoming = incoming
        .map((item) => normalizeWebOrder(item, item.source || 'webhook'))
        .filter((x): x is WebOrder => x !== null);
      if (normalizedIncoming.length === 0) return 0;

      const getOrderKey = (order: WebOrder) => normalizeWebOrderCode(order.orderCode) || order.id;
      const existingMap = new Map<string, WebOrder>(webOrders.map((o) => [getOrderKey(o), o]));
      const nextToPersist: WebOrder[] = [];

      for (const order of normalizedIncoming) {
        const orderCode = normalizeWebOrderCode(order.orderCode);
        if (orderCode && deletedWebOrderCodesRef.current.has(orderCode)) continue;
        const key = getOrderKey(order);
        const prev = existingMap.get(key);
        let merged: WebOrder = prev
          ? {
              ...order,
              id: prev.id,
              orderCode: prev.orderCode || order.orderCode,
              ownerId: prev.ownerId ?? user?.uid,
              convertedCustomerId: prev.convertedCustomerId || order.convertedCustomerId,
              // Preserve local status progression if locally modified more recently
              status:
                prev.updatedAtMs > order.updatedAtMs ? prev.status : order.status,
              updatedAtMs: Math.max(prev.updatedAtMs, order.updatedAtMs),
            }
          : {
              ...order,
              ownerId: user?.uid,
            };

        if (
          settings.autoTransferWebOrdersToWhatsApp !== false &&
          !merged.convertedCustomerId &&
          !autoConvertedOrderIds.current.has(orderCode || merged.id) &&
          merged.status !== 'cancelled'
        ) {
          autoConvertedOrderIds.current.add(orderCode || merged.id);
          const { record } = saveCustomer(mapWebOrderToCustomerInput(merged));
          if (orderCode) convertedCustomerByOrderCode.current.set(orderCode, record.id);
          merged = {
            ...merged,
            convertedCustomerId: record.id,
            updatedAtMs: Date.now(),
          };
        }
        if (orderCode && merged.convertedCustomerId) {
          convertedCustomerByOrderCode.current.set(orderCode, merged.convertedCustomerId);
        }

        const changed =
          !prev ||
          prev.status !== merged.status ||
          prev.total !== merged.total ||
          prev.convertedCustomerId !== merged.convertedCustomerId ||
          prev.items.length !== merged.items.length;

        if (changed) {
          nextToPersist.push(merged);
        }
        existingMap.set(key, merged);
      }

      setWebOrders(
        Array.from(existingMap.values()).sort((a, b) => b.createdAtMs - a.createdAtMs)
      );
      if (nextToPersist.length > 0) {
        for (const item of nextToPersist) {
          queueOrSyncWebOrderUpsert(item);
        }
      }

      return nextToPersist.length;
    },
    [
      webOrders,
      user?.uid,
      settings.autoTransferWebOrdersToWhatsApp,
      saveCustomer,
      queueOrSyncWebOrderUpsert,
    ]
  );

  const convertWebOrderToCustomer = useCallback(
    (orderId: string): { customer: CustomerRecord; isNew: boolean } | null => {
      const target = webOrders.find((o) => o.id === orderId);
      if (!target) return null;

      if (target.convertedCustomerId) {
        const existingCust = customers.find((c) => c.id === target.convertedCustomerId);
        if (existingCust) {
          const orderCode = normalizeWebOrderCode(target.orderCode);
          if (orderCode) convertedCustomerByOrderCode.current.set(orderCode, existingCust.id);
          return { customer: existingCust, isNew: false };
        }
      }

      const orderCode = normalizeWebOrderCode(target.orderCode);
      autoConvertedOrderIds.current.add(orderCode || target.id);
      const { record } = saveCustomer(mapWebOrderToCustomerInput(target));
      if (orderCode) convertedCustomerByOrderCode.current.set(orderCode, record.id);
      const updatedOrder: WebOrder = {
        ...target,
        convertedCustomerId: record.id,
        status: target.status === 'pending' ? 'confirmed' : target.status,
        updatedAtMs: Date.now(),
      };
      setWebOrders((prev) =>
        prev.map((o) => (o.id === target.id ? updatedOrder : o))
      );
      queueOrSyncWebOrderUpsert(updatedOrder);

      if (storefrontUser && target.status === 'pending') {
        void updateStorefrontOrderStatus(target.orderCode, 'confirmed').catch(() => {});
      }

      return { customer: record, isNew: true };
    },
    [webOrders, customers, saveCustomer, queueOrSyncWebOrderUpsert, storefrontUser]
  );

  const updateWebOrderStatus = useCallback(
    (orderId: string, nextStatus: WebOrderStatus): WebOrder | null => {
      const target = webOrders.find((o) => o.id === orderId);
      if (!target) return null;
      const updated: WebOrder = {
        ...target,
        status: nextStatus,
        updatedAtMs: Date.now(),
      };
      setWebOrders((prev) => prev.map((o) => (o.id === orderId ? updated : o)));
      queueOrSyncWebOrderUpsert(updated);

      if (storefrontUser) {
        void updateStorefrontOrderStatus(target.orderCode, nextStatus).catch(() => {});
      }

      const targetUrl = sanitizeWebsiteUrl(settings.websiteUrl);
      if (targetUrl) {
        void authenticatedStorefrontFetch('/api/storefront/proxy', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            websiteUrl: targetUrl,
            path: `/api/external/orders/${encodeURIComponent(target.orderCode)}/status`,
            method: 'PATCH',
            payload: { status: nextStatus },
          }),
        }).catch(() => {});
      }

      return updated;
    },
    [webOrders, queueOrSyncWebOrderUpsert, storefrontUser, settings.websiteUrl]
  );

  const deleteWebOrder = useCallback(
    (orderId: string) => {
      const target = webOrders.find((order) => order.id === orderId);
      const orderCode = normalizeWebOrderCode(target?.orderCode);
      if (orderCode) rememberDeletedWebOrderCodes([orderCode]);
      setWebOrders((prev) => prev.filter((o) => o.id !== orderId));

      if (target?.convertedCustomerId) {
        deleteCustomer(target.convertedCustomerId);
      }

      setPendingWebOrderOps((prev) => [
        ...prev.filter((op) =>
          op.orderId !== orderId &&
          (!orderCode || normalizeWebOrderCode(op.orderCode || op.order?.orderCode) !== orderCode)
        ),
        {
          id: `del_wo_${orderId}_${Date.now()}`,
          type: 'delete',
          orderId,
          orderCode: orderCode || undefined,
          queuedAt: Date.now(),
        },
      ]);
        void authenticatedStorefrontFetch(`/api/storefront/webhook-orders/${encodeURIComponent(orderId)}`, {
        method: 'DELETE',
      }).catch(() => {});

      if (orderCode && storefrontUser) {
        void deleteStorefrontOrder(orderCode).catch((err) => {
          setStorefrontSyncStatus((prev) => ({
            ...prev,
            state: 'error',
            message: formatStorefrontErrorMessage(err, storefrontUser.email, 'orders'),
          }));
        });
      }

      const targetUrl = sanitizeWebsiteUrl(settings.websiteUrl);
      if (targetUrl && orderCode) {
        void authenticatedStorefrontFetch('/api/storefront/proxy', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            websiteUrl: targetUrl,
            path: `/api/external/orders/${encodeURIComponent(orderCode)}`,
            method: 'DELETE',
          }),
        }).catch(() => {});
      }
    },
    [
      webOrders,
      rememberDeletedWebOrderCodes,
      deleteCustomer,
      user,
      storefrontUser,
      settings.websiteUrl,
      commitWebOrderDeleteToFirestore,
    ]
  );

  const pullOrdersFromStorefrontNow = useCallback(async (): Promise<{
    importedCount: number;
    webhookCount: number;
    firebaseCount: number;
    apiReachable: boolean;
    note: string;
  }> => {
    let webhookCount = 0;
    let firebaseCount = 0;
    let apiReachable = false;
    const gathered: WebOrder[] = [];
    const targetUrl = sanitizeWebsiteUrl(settings.websiteUrl);

    if (storefrontUser) {
      try {
        const deletedCodes = await fetchStorefrontDeletedOrderCodes();
        rememberDeletedWebOrderCodes(deletedCodes);
      } catch {
        // Keep local tombstones active if the shared deletion ledger is temporarily unavailable.
      }
    }

    if (targetUrl) {
      try {
        const localDeletedCodes = Array.from(deletedWebOrderCodesRef.current);
        for (let start = 0; start < localDeletedCodes.length; start += 200) {
          await authenticatedStorefrontFetch('/api/storefront/proxy', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              websiteUrl: targetUrl,
              path: '/api/external/deleted-orders',
              method: 'POST',
              payload: { orderCodes: localDeletedCodes.slice(start, start + 200) },
            }),
          });
        }
        const deletedRes = await authenticatedStorefrontFetch('/api/storefront/proxy', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            websiteUrl: targetUrl,
            path: '/api/external/deleted-orders',
            method: 'GET',
          }),
        });
        if (deletedRes.ok) {
          const deletedPayload = (await deletedRes.json()) as {
            ok?: boolean;
            data?: { deletedOrderCodes?: unknown[] };
          };
          if (deletedPayload.ok && Array.isArray(deletedPayload.data?.deletedOrderCodes)) {
            rememberDeletedWebOrderCodes(
              deletedPayload.data.deletedOrderCodes.map(normalizeWebOrderCode).filter(Boolean)
            );
          }
        }
      } catch {
        // Local tombstones and Firestore tombstones remain active if the remote API is unavailable.
      }
    }

    // 1. Pull from local Express webhook ingestion queue
    try {
      const res = await authenticatedStorefrontFetch('/api/storefront/webhook-orders');
      if (res.ok) {
        const data = (await res.json()) as { orders?: unknown[] };
        if (Array.isArray(data.orders)) {
          for (const raw of data.orders) {
            const norm = normalizeWebOrder(raw, 'webhook');
            if (norm) {
              gathered.push(norm);
              webhookCount += 1;
            }
          }
        }
      }
    } catch {
      // ignore offline webhook poll
    }

    // 2. Pull from Storefront Firebase if admin connected
    if (storefrontUser) {
      try {
        const sfOrders = await fetchStorefrontOrdersOnce();
        firebaseCount = sfOrders.length;
        gathered.push(...sfOrders);
      } catch {
        // handled below via state
      }
    }

    // 3. Probe Storefront REST API /api/external/orders via server-side proxy
    if (targetUrl) {
      try {
        const proxyRes = await authenticatedStorefrontFetch('/api/storefront/proxy', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            websiteUrl: targetUrl,
            path: '/api/external/orders',
            method: 'GET',
          }),
        });
        if (proxyRes.ok) {
          const data = (await proxyRes.json()) as {
            ok?: boolean;
            upstreamStatus?: number;
            data?: { orders?: unknown[] } | unknown[];
          };
          if (data.ok) {
            apiReachable = true;
            const list = Array.isArray(data.data)
              ? data.data
              : data.data && typeof data.data === 'object' && Array.isArray(data.data.orders)
              ? data.data.orders
              : [];
            for (const raw of list) {
              const norm = normalizeWebOrder(raw, 'api');
              if (norm) gathered.push(norm);
            }
          }
        }
      } catch {
        // ignore network error
      }
    }

    const importedCount = upsertIncomingWebOrders(gathered);
    const note = storefrontUser
      ? `تمت المزامنة: ${firebaseCount} طلب من قاعدة الموقع و${webhookCount} عبر المتجر والربط المباشر`
      : apiReachable
      ? `تمت المزامنة مع المتجر وموقع الويب (${gathered.length} طلب)`
      : `تم فحص الطلبات الواردة من المتجر (${webhookCount} طلب جاهز)`;

    return { importedCount, webhookCount, firebaseCount, apiReachable, note };
  }, [storefrontUser, settings.websiteUrl, upsertIncomingWebOrders, rememberDeletedWebOrderCodes]);

  // Keep a ref to latest upsertIncomingWebOrders so polling & Storefront snapshot never churn
  const upsertIncomingWebOrdersRef = useRef(upsertIncomingWebOrders);
  useEffect(() => {
    upsertIncomingWebOrdersRef.current = upsertIncomingWebOrders;
  }, [upsertIncomingWebOrders]);

  // Live subscription to Storefront Firebase `orders` when Storefront Admin is signed in
  useEffect(() => {
    if (!storefrontUser) return;
    const unsubOrders = subscribeStorefrontOrders(
      (orders) => {
        upsertIncomingWebOrdersRef.current(orders);
      },
      (err) => {
        appendSyncErrorLog({
          err,
          source: 'storefront',
          fallbackOperationType: OperationType.LIST,
          fallbackPath: 'storefront/orders',
        });
        setStorefrontSyncStatus((prev) => ({
          ...prev,
          state: 'error',
          message: formatStorefrontErrorMessage(err, storefrontUser.email, 'orders'),
        }));
      }
    );
    const unsubDeletedCodes = subscribeStorefrontDeletedOrderCodes(
      (codes) => {
        const normalized = codes.map(normalizeWebOrderCode).filter(Boolean);
        rememberDeletedWebOrderCodes(normalized);
      },
      (err) => {
        appendSyncErrorLog({
          err,
          source: 'storefront',
          fallbackOperationType: OperationType.LIST,
          fallbackPath: 'storefront/deletedOrders',
        });
        setStorefrontSyncStatus((prev) => ({
          ...prev,
          state: 'error',
          message: formatStorefrontErrorMessage(err, storefrontUser.email, 'orders'),
        }));
      }
    );
    return () => {
      unsubOrders();
      unsubDeletedCodes();
    };
  }, [storefrontUser, rememberDeletedWebOrderCodes]);

  useEffect(() => {
    if (!storefrontUser) {
      syncedDeletedOrderUserRef.current = null;
      return;
    }
    if (syncedDeletedOrderUserRef.current === storefrontUser.uid || deletedWebOrderCodes.length === 0) return;
    syncedDeletedOrderUserRef.current = storefrontUser.uid;
    void saveStorefrontDeletedOrderCodes(deletedWebOrderCodes).catch((err) => {
      setStorefrontSyncStatus((prev) => ({
        ...prev,
        state: 'partial',
        message: formatStorefrontErrorMessage(err, storefrontUser.email, 'orders'),
      }));
    });
  }, [storefrontUser, deletedWebOrderCodes]);

  // Poll local webhook receiver every 15s (plus on mount) so orders posted from storefront appear automatically
  useEffect(() => {
    let active = true;
    const pollWebhook = async () => {
      const targetUrl = sanitizeWebsiteUrl(settings.websiteUrl);
      if (targetUrl) {
        try {
          const res = await authenticatedStorefrontFetch('/api/storefront/proxy', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              websiteUrl: targetUrl,
              path: '/api/external/deleted-orders',
              method: 'GET',
            }),
          });
          if (res.ok && active) {
            const result = (await res.json()) as {
              ok?: boolean;
              data?: { deletedOrderCodes?: unknown[] };
            };
            if (result.ok && Array.isArray(result.data?.deletedOrderCodes)) {
              const codes = result.data.deletedOrderCodes.map(normalizeWebOrderCode).filter(Boolean);
              rememberDeletedWebOrderCodes(codes);
            }
          }
        } catch {
          // The dashboard remains usable when the storefront API is offline.
        }
      }

      try {
        const res = await authenticatedStorefrontFetch('/api/storefront/webhook-orders');
        if (res.ok && active) {
          const data = (await res.json()) as { orders?: unknown[] };
          if (Array.isArray(data.orders) && data.orders.length > 0) {
            const normalized = data.orders
              .map((raw) => normalizeWebOrder(raw, 'webhook'))
              .filter((x): x is WebOrder => x !== null);
            if (normalized.length > 0) upsertIncomingWebOrdersRef.current(normalized);
          }
        }
      } catch {
        // ignore transient poll failures
      }
    };
    void pollWebhook();
    const timer = window.setInterval(() => void pollWebhook(), 15000);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, [settings.websiteUrl, rememberDeletedWebOrderCodes]);

  // Keep local storefront catalog (/api/storefront/local-catalog) synced with dashboard webProducts
  useEffect(() => {
    let active = true;
    const syncLocalCatalog = async () => {
      try {
        if (webProductsRef.current.length > 0) {
          await fetch('/api/storefront/local-catalog', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ products: webProductsRef.current }),
          });
        }
        const res = await fetch('/api/storefront/local-catalog');
        if (!res.ok || !active) return;
        if (!res.headers.get('content-type')?.includes('application/json')) return;
        const data = (await res.json()) as { ok?: boolean; products?: unknown[] };
        if (!data.ok || !Array.isArray(data.products)) return;
        const serverItems = data.products
          .map(normalizeWebProduct)
          .filter((item): item is WebProduct => item !== null);
        if (serverItems.length === 0) return;

        let nextListForCounts = webProductsRef.current;
        setWebProducts((prev) => {
          const map = new Map<string, WebProduct>(prev.map((item) => [item.id, item]));
          let changed = false;
          for (const item of serverItems) {
            const existing = map.get(item.id);
            if (!existing || item.updatedAtMs > existing.updatedAtMs) {
              map.set(item.id, item);
              changed = true;
            }
          }
          if (!changed) return prev;
          const nextSorted = Array.from(map.values()).sort((a, b) => b.updatedAtMs - a.updatedAtMs);
          nextListForCounts = nextSorted;
          return nextSorted;
        });

        const localCounts = summarizeStorefrontCatalogCounts(nextListForCounts);
        setStorefrontSyncStatus((prev) => ({
          ...prev,
          publicProductsCount: localCounts.publishedProductsCount,
          publicLensesCount: localCounts.publishedLensesCount,
        }));
      } catch {
        // Ignore offline errors
      }
    };
    void syncLocalCatalog();
    return () => {
      active = false;
    };
  }, []);

  const signInStorefront = useCallback(async () => {
    const signedUser = await signInStorefrontAdmin();
    setStorefrontUser(signedUser);
    setStorefrontSyncStatus((prev) => ({
      ...prev,
      state: 'idle',
      message: '',
    }));
    return signedUser;
  }, []);

  const signOutStorefront = useCallback(async () => {
    await signOutStorefrontAdmin();
    setStorefrontUser(null);
    setStorefrontSyncStatus((prev) => ({
      ...prev,
      state: 'idle',
      message: '',
    }));
  }, []);

  const manualSync = useCallback(async () => {
    const conn = await checkCloudConnection();
    const activeUser = userRef.current;
    if (!activeUser || !activeUser.emailVerified || !isOnlineRef.current) return;
    if (conn.status !== 'connected') {
      setSyncError(conn.message);
      return;
    }

    // Queue any local pre-sign-in records across all collections and sync refs immediately before flush
    const unsyncedCust = collectUnsyncedPreSignInRecords({
      localRecords: customersRef.current,
      serverKnownIds: knownServerCustomerIds.current,
      pendingOps: pendingOpsRef.current,
      getPendingId: (op) => op.customerId,
    });
    if (unsyncedCust.length > 0) {
      const existing = new Set(pendingOpsRef.current.map((p) => p.customerId));
      const additions: PendingSyncOp[] = unsyncedCust
        .filter((c) => !existing.has(c.id))
        .map((c) => ({
          id: `manual_${c.id}_${Date.now()}`,
          type: 'upsert',
          customerId: c.id,
          record: { ...c, ownerId: activeUser.uid },
          tok: c.tok,
          queuedAt: Date.now(),
        }));
      if (additions.length > 0) {
        const nextOps = [...pendingOpsRef.current, ...additions];
        pendingOpsRef.current = nextOps;
        writePendingOps(nextOps);
        setPendingOps(nextOps);
      }
    }

    const unsyncedPrices = collectUnsyncedPreSignInRecords({
      localRecords: priceItemsRef.current,
      serverKnownIds: knownServerPriceIds.current,
      pendingOps: pendingPriceOpsRef.current,
      getPendingId: (op) => op.priceId,
    });
    if (unsyncedPrices.length > 0) {
      const existing = new Set(pendingPriceOpsRef.current.map((p) => p.priceId));
      const additions: PendingPriceSyncOp[] = unsyncedPrices
        .filter((item) => !existing.has(item.id))
        .map((item) => ({
          id: `manual_price_${item.id}_${Date.now()}`,
          type: 'upsert',
          priceId: item.id,
          item: { ...item, ownerId: activeUser.uid },
          queuedAt: Date.now(),
        }));
      if (additions.length > 0) {
        const nextPriceOps = [...pendingPriceOpsRef.current, ...additions];
        pendingPriceOpsRef.current = nextPriceOps;
        writePendingPriceOps(nextPriceOps);
        setPendingPriceOps(nextPriceOps);
      }
    }

    const unsyncedRepairs = collectUnsyncedPreSignInRecords({
      localRecords: repairsRef.current,
      serverKnownIds: knownServerRepairIds.current,
      pendingOps: pendingRepairOpsRef.current,
      getPendingId: (op) => op.repairId,
    });
    if (unsyncedRepairs.length > 0) {
      const existing = new Set(pendingRepairOpsRef.current.map((p) => p.repairId));
      const additions: PendingRepairSyncOp[] = unsyncedRepairs
        .filter((r) => !existing.has(r.id))
        .map((r) => ({
          id: `manual_rep_${r.id}_${Date.now()}`,
          type: 'upsert',
          repairId: r.id,
          record: { ...r, ownerId: activeUser.uid },
          tok: r.tok,
          queuedAt: Date.now(),
        }));
      if (additions.length > 0) {
        const nextRepairOps = [...pendingRepairOpsRef.current, ...additions];
        pendingRepairOpsRef.current = nextRepairOps;
        writePendingRepairOps(nextRepairOps);
        setPendingRepairOps(nextRepairOps);
      }
    }

    const unsyncedWebProds = collectUnsyncedPreSignInRecords({
      localRecords: webProductsRef.current,
      serverKnownIds: knownServerWebProductIds.current,
      pendingOps: pendingWebProductOpsRef.current,
      getPendingId: (op) => op.productId,
    });
    if (unsyncedWebProds.length > 0) {
      const existing = new Set(pendingWebProductOpsRef.current.map((p) => p.productId));
      const additions: PendingWebProductSyncOp[] = unsyncedWebProds
        .filter((p) => !existing.has(p.id))
        .map((p) => ({
          id: `manual_wp_${p.id}_${Date.now()}`,
          type: 'upsert',
          productId: p.id,
          product: { ...p, ownerId: activeUser.uid },
          queuedAt: Date.now(),
        }));
      if (additions.length > 0) {
        const nextWebProdOps = [...pendingWebProductOpsRef.current, ...additions];
        pendingWebProductOpsRef.current = nextWebProdOps;
        writePendingWebProductOps(nextWebProdOps);
        setPendingWebProductOps(nextWebProdOps);
      }
    }

    const unsyncedWebOrders = collectUnsyncedPreSignInRecords({
      localRecords: webOrdersRef.current,
      serverKnownIds: knownServerWebOrderIds.current,
      pendingOps: pendingWebOrderOpsRef.current,
      getPendingId: (op) => op.orderId,
    });
    if (unsyncedWebOrders.length > 0) {
      const existing = new Set(pendingWebOrderOpsRef.current.map((p) => p.orderId));
      const additions: PendingWebOrderSyncOp[] = unsyncedWebOrders
        .filter((o) => !existing.has(o.id))
        .map((o) => ({
          id: `manual_wo_${o.id}_${Date.now()}`,
          type: 'upsert',
          orderId: o.id,
          orderCode: o.orderCode,
          order: { ...o, ownerId: activeUser.uid },
          queuedAt: Date.now(),
        }));
      if (additions.length > 0) {
        const nextWebOrderOps = [...pendingWebOrderOpsRef.current, ...additions];
        pendingWebOrderOpsRef.current = nextWebOrderOps;
        writePendingWebOrderOps(nextWebOrderOps);
        setPendingWebOrderOps(nextWebOrderOps);
      }
    }

    try {
      await syncSettingsToFirestore(settingsRef.current, activeUser.uid);
    } catch {
      // syncSettingsToFirestore already records syncError
    }

    if (webProductsRef.current.length > 0) {
      void fetch('/api/storefront/local-catalog', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ products: webProductsRef.current }),
      }).catch(() => {});
    }

    await flushPendingOps();
  }, [checkCloudConnection, flushPendingOps, syncSettingsToFirestore]);

  const pendingSyncBreakdown = useMemo(
    () =>
      buildPendingSyncBreakdown({
        pendingOps,
        pendingPriceOps,
        pendingRepairOps,
        pendingWebProductOps,
        pendingWebOrderOps,
      }),
    [pendingOps, pendingPriceOps, pendingRepairOps, pendingWebProductOps, pendingWebOrderOps]
  );

  const totalPendingCount = pendingSyncBreakdown.total;

  const syncState: SyncState = useMemo(() => {
    if (syncError) return 'error';
    if (!isOnline) return 'offline';
    if (!user) return 'local-only';
    if (firestorePendingWrites || totalPendingCount > 0) {
      return 'syncing';
    }
    return 'synced';
  }, [syncError, isOnline, user, firestorePendingWrites, totalPendingCount]);

  return {
    user,
    authReady,
    isOnline,
    syncState,
    syncError,
    pendingCount: totalPendingCount,
    pendingSyncBreakdown,
    firestorePendingWrites,
    lastSuccessfulSyncAt,
    syncErrorLogs,
    connectionCheck,
    customers,
    priceItems,
    repairs,
    webProducts,
    webOrders,
    storefrontUser,
    storefrontSyncStatus,
    settings,
    saveCustomer,
    updateOrderStage,
    markCustomerDelivered,
    restoreCustomerOrder,
    deleteCustomer,
    importCustomers,
    loadSampleData,
    savePriceItem,
    deletePriceItem,
    loadStarterPriceItems,
    saveRepair,
    updateRepairStage,
    markRepairDelivered,
    restoreRepairOrder,
    deleteRepair,
    importRepairs,
    loadSampleRepairs,
    saveWebProduct,
    toggleWebProductAvailability,
    deleteWebProduct,
    syncAllProductsToStorefront,
    signInStorefront,
    signOutStorefront,
    upsertIncomingWebOrders,
    convertWebOrderToCustomer,
    updateWebOrderStatus,
    deleteWebOrder,
    pullOrdersFromStorefrontNow,
    updateSettings,
    flushPendingOps,
    manualSync,
    checkCloudConnection,
    clearSyncErrorLogs,
    removePendingSyncOp,
  };
}
