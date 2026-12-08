import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { onAuthStateChanged, User } from 'firebase/auth';
import {
  limit,
  onSnapshot,
  orderBy,
  query,
  where,
  writeBatch,
  serverTimestamp,
} from 'firebase/firestore';
import { auth, db } from '../../lib/firebase';
import {
  CreateModelWithVariantsInput,
  DEFAULT_INVENTORY_CATEGORIES,
  DEFAULT_INV_SETTINGS,
  InvBackupPayload,
  InvBackupRecord,
  InvCategory,
  InvCountItem,
  InvCountSession,
  InvImage,
  InvModel,
  InvMovement,
  InvPurchase,
  InvPurchaseLine,
  InvSaleLine,
  InvSaleLink,
  InvSaleOutboxJob,
  InvSettings,
  InvSource,
  InvVariant,
  StockAdjustmentInput,
  TransferStockInput,
  UpdateModelInput,
} from '../types';
import { getInvDict } from '../i18n';
import { allocateUniqueBarcodes, sanitizeBarcodeValue } from '../lib/barcode';
import { buildInventoryBackupPayload } from '../lib/backup';
import { applyCountScan, summarizeCountItems } from '../lib/counting';
import { ExcelImportValidatedRow } from '../lib/excel';
import { generateInvId, invCol, invCountItemsCol, invDoc } from '../lib/inventoryDb';
import {
  addVariantToModelTx,
  adjustVariantStockTx,
  applySaleDeductionTx,
  applySaleRestoreTx,
  approveCountSessionTx,
  cancelCountSessionInFirestore,
  createCountSessionInFirestore,
  createModelWithVariantsTx,
  ensureDefaultCategoriesInFirestore,
  lookupActiveVariantByBarcodeInFirestore,
  moveModelsCategoryInFirestore,
  permanentlyDeleteCategoryInFirestore,
  permanentlyDeleteModelInFirestore,
  permanentlyDeleteVariantInFirestore,
  recordPurchaseTx,
  saveBackupMetadataInFirestore,
  saveCategoryInFirestore,
  saveCountItemInFirestore,
  saveInvSettingsInFirestore,
  setModelTrashStatusInFirestore,
  setVariantTrashStatusInFirestore,
  transferStockTx,
  updateModelInFirestore,
  updateVariantInFirestore,
  upsertSaleLinkInFirestore,
} from '../lib/inventoryOps';
import {
  findActiveVariantByBarcodeOrSku,
  resolveVariantImageUrl,
} from '../lib/barcodeSaleLookup';
import {
  computeSaleDeduction,
  computeSaleRestore,
  loadSaleOutbox,
  saveSaleOutbox,
} from '../lib/saleIntegration';
import { buildModelSearchText, normalizeSearchText, normalizeSku, toFirestoreSafeId } from '../lib/search';

const LOCAL_STATE_KEY = 'mido_inv_local_state_v1';
const BROADCAST_CHANNEL_NAME = 'mido_inventory_sync_v1';

interface LocalInventoryState {
  categories: InvCategory[];
  models: InvModel[];
  variants: InvVariant[];
  images: InvImage[];
  movements: InvMovement[];
  saleLinks: InvSaleLink[];
  purchases: InvPurchase[];
  counts: InvCountSession[];
  countItems: Record<string, InvCountItem[]>;
  settings: InvSettings;
  backups: InvBackupRecord[];
  barcodeCounter: number;
  updatedAtMs: number;
}

function buildInitialDefaultCategories(ownerId = 'local'): InvCategory[] {
  return DEFAULT_INVENTORY_CATEGORIES.map((c) => ({
    ...c,
    ownerId,
    status: 'active',
  }));
}

function createInitialLocalState(): LocalInventoryState {
  return {
    categories: buildInitialDefaultCategories('local'),
    models: [],
    variants: [],
    images: [],
    movements: [],
    saleLinks: [],
    purchases: [],
    counts: [],
    countItems: {},
    settings: {
      ownerId: 'local',
      ...DEFAULT_INV_SETTINGS,
    },
    backups: [],
    barcodeCounter: 1,
    updatedAtMs: Date.now(),
  };
}

function readLocalState(): LocalInventoryState {
  if (typeof window === 'undefined') return createInitialLocalState();
  try {
    const raw = localStorage.getItem(LOCAL_STATE_KEY);
    if (!raw) {
      const init = createInitialLocalState();
      localStorage.setItem(LOCAL_STATE_KEY, JSON.stringify(init));
      return init;
    }
    const parsed = JSON.parse(raw) as Partial<LocalInventoryState>;
    const legacyDefaultArFix: Record<string, { from: string; to: string }> = {
      cat_fashion_estate: { from: 'فاشون إستيت', to: 'فاشون استيت' },
      cat_mens_sunglasses: { from: 'نظارات شمس رجالي', to: 'شمس رجالي' },
      cat_womens_sunglasses: { from: 'نظارات شمس حريمي', to: 'شمس حريمي' },
    };
    const categories =
      Array.isArray(parsed.categories) && parsed.categories.length > 0
        ? parsed.categories.map((cat) => {
            const fix = legacyDefaultArFix[cat.id];
            if (fix && cat.nameAr === fix.from) {
              return { ...cat, nameAr: fix.to };
            }
            return cat;
          })
        : buildInitialDefaultCategories('local');
    return {
      categories,
      models: Array.isArray(parsed.models) ? parsed.models : [],
      variants: Array.isArray(parsed.variants) ? parsed.variants : [],
      images: Array.isArray(parsed.images) ? parsed.images : [],
      movements: Array.isArray(parsed.movements) ? parsed.movements : [],
      saleLinks: Array.isArray(parsed.saleLinks) ? parsed.saleLinks : [],
      purchases: Array.isArray(parsed.purchases) ? parsed.purchases : [],
      counts: Array.isArray(parsed.counts) ? parsed.counts : [],
      countItems: parsed.countItems && typeof parsed.countItems === 'object' ? parsed.countItems : {},
      settings: parsed.settings
        ? { ...DEFAULT_INV_SETTINGS, ...parsed.settings, ownerId: 'local' }
        : { ownerId: 'local', ...DEFAULT_INV_SETTINGS },
      backups: Array.isArray(parsed.backups) ? parsed.backups : [],
      barcodeCounter: Math.max(1, Number(parsed.barcodeCounter) || 1),
      updatedAtMs: Number(parsed.updatedAtMs) || Date.now(),
    };
  } catch {
    return createInitialLocalState();
  }
}

export function useInventoryStore(source: InvSource) {
  const [user, setUser] = useState<User | null>(() => auth.currentUser);
  const [isOnline, setIsOnline] = useState<boolean>(() =>
    typeof navigator !== 'undefined' ? navigator.onLine : true
  );
  const [localState, setLocalState] = useState<LocalInventoryState>(() => readLocalState());
  const localStateRef = useRef<LocalInventoryState>(localState);
  localStateRef.current = localState;

  // Cloud state
  const [cloudCategories, setCloudCategories] = useState<InvCategory[]>([]);
  const [cloudModels, setCloudModels] = useState<InvModel[]>([]);
  const [cloudVariants, setCloudVariants] = useState<InvVariant[]>([]);
  const [cloudImages, setCloudImages] = useState<InvImage[]>([]);
  const [cloudMovements, setCloudMovements] = useState<InvMovement[]>([]);
  const [cloudSaleLinks, setCloudSaleLinks] = useState<InvSaleLink[]>([]);
  const [cloudPurchases, setCloudPurchases] = useState<InvPurchase[]>([]);
  const [cloudCounts, setCloudCounts] = useState<InvCountSession[]>([]);
  const [cloudCountItems, setCloudCountItems] = useState<Record<string, InvCountItem[]>>({});
  const [cloudSettings, setCloudSettings] = useState<InvSettings | null>(null);
  const [cloudBackups, setCloudBackups] = useState<InvBackupRecord[]>([]);

  const [activeCountSessionId, setActiveCountSessionId] = useState<string | null>(null);
  const [outboxJobs, setOutboxJobs] = useState<InvSaleOutboxJob[]>(() => loadSaleOutbox());
  const [lastSyncedAtMs, setLastSyncedAtMs] = useState<number>(() => Date.now());
  const [syncError, setSyncError] = useState<string | null>(null);
  const [cloudLoaded, setCloudLoaded] = useState(false);

  const channelRef = useRef<BroadcastChannel | null>(null);
  const seededDefaultCategoriesForUidRef = useRef<string | null>(null);
  const dailyBackupCheckedRef = useRef<string | null>(null);

  const isCloudActive = Boolean(user && user.emailVerified);
  const ownerId = user?.uid || 'local';

  // Auth subscription
  useEffect(() => {
    const unsub = onAuthStateChanged(auth, (u) => {
      setUser(u);
      if (!u || !u.emailVerified) {
        setCloudLoaded(false);
        seededDefaultCategoriesForUidRef.current = null;
      }
    });
    return () => unsub();
  }, []);

  // Online/offline detection
  useEffect(() => {
    const onOnline = () => setIsOnline(true);
    const onOffline = () => setIsOnline(false);
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    };
  }, []);

  // Cross-tab & same-origin BroadcastChannel + storage sync for local preview mode
  useEffect(() => {
    if (typeof BroadcastChannel !== 'undefined') {
      const ch = new BroadcastChannel(BROADCAST_CHANNEL_NAME);
      channelRef.current = ch;
      ch.onmessage = (evt) => {
        if (evt.data?.type === 'INV_LOCAL_UPDATED') {
          setLocalState(readLocalState());
          setLastSyncedAtMs(Date.now());
        } else if (evt.data?.type === 'INV_OUTBOX_UPDATED') {
          setOutboxJobs(loadSaleOutbox());
        }
      };
    }

    const onStorage = (e: StorageEvent) => {
      if (e.key === LOCAL_STATE_KEY) {
        setLocalState(readLocalState());
        setLastSyncedAtMs(Date.now());
      }
    };
    window.addEventListener('storage', onStorage);
    return () => {
      window.removeEventListener('storage', onStorage);
      channelRef.current?.close();
      channelRef.current = null;
    };
  }, []);

  const commitLocalState = useCallback(
    (updater: (prev: LocalInventoryState) => LocalInventoryState) => {
      const prev = localStateRef.current;
      const next = updater(prev);
      const stamped: LocalInventoryState = { ...next, updatedAtMs: Date.now() };
      localStateRef.current = stamped;
      try {
        localStorage.setItem(LOCAL_STATE_KEY, JSON.stringify(stamped));
        channelRef.current?.postMessage({ type: 'INV_LOCAL_UPDATED', at: stamped.updatedAtMs });
      } catch {
        // ignore storage quota errors
      }
      setLocalState(stamped);
      setLastSyncedAtMs(stamped.updatedAtMs);
    },
    []
  );

  // Cloud Firestore real-time listeners
  useEffect(() => {
    if (!isCloudActive || !user) return;
    const uid = user.uid;
    const unsubs: Array<() => void> = [];

    const markSynced = () => {
      setLastSyncedAtMs(Date.now());
      setSyncError(null);
      setCloudLoaded(true);
    };

    const handleErr = (label: string) => (err: Error) => {
      setSyncError(`${label}: ${err.message}`);
    };

    unsubs.push(
      onSnapshot(
        query(invCol('categories'), where('ownerId', '==', uid)),
        (snap) => {
          const list = snap.docs
            .map((d) => d.data() as InvCategory)
            .sort((a, b) => a.sortOrder - b.sortOrder);
          setCloudCategories(list);
          markSynced();
          if (seededDefaultCategoriesForUidRef.current !== uid) {
            seededDefaultCategoriesForUidRef.current = uid;
            void ensureDefaultCategoriesInFirestore(uid, list).catch(() => {});
          }
        },
        handleErr('inv_categories')
      )
    );

    unsubs.push(
      onSnapshot(
        query(invCol('models'), where('ownerId', '==', uid)),
        (snap) => {
          setCloudModels(snap.docs.map((d) => d.data() as InvModel));
          markSynced();
        },
        handleErr('inv_models')
      )
    );

    unsubs.push(
      onSnapshot(
        query(invCol('variants'), where('ownerId', '==', uid)),
        (snap) => {
          setCloudVariants(snap.docs.map((d) => d.data() as InvVariant));
          markSynced();
        },
        handleErr('inv_variants')
      )
    );

    unsubs.push(
      onSnapshot(
        query(invCol('images'), where('ownerId', '==', uid)),
        (snap) => {
          setCloudImages(snap.docs.map((d) => d.data() as InvImage));
        },
        handleErr('inv_images')
      )
    );

    unsubs.push(
      onSnapshot(
        query(invCol('saleLinks'), where('ownerId', '==', uid)),
        (snap) => {
          setCloudSaleLinks(snap.docs.map((d) => d.data() as InvSaleLink));
          markSynced();
        },
        handleErr('inv_saleLinks')
      )
    );

    unsubs.push(
      onSnapshot(
        invDoc('settings', uid),
        (snap) => {
          if (snap.exists()) {
            setCloudSettings({
              ...DEFAULT_INV_SETTINGS,
              ...(snap.data() as Partial<InvSettings>),
              ownerId: uid,
            });
          } else {
            setCloudSettings({ ownerId: uid, ...DEFAULT_INV_SETTINGS });
          }
        },
        handleErr('inv_settings')
      )
    );

    // Paginated queries with safe client-sort fallback if composite index is still building
    const subscribePaginated = <T extends { createdAtMs?: number; startedAtMs?: number }>(
      colName: 'movements' | 'purchases' | 'counts' | 'backups',
      orderField: 'createdAtMs' | 'startedAtMs',
      setter: (rows: T[]) => void
    ) => {
      let fallbackUnsub: (() => void) | null = null;
      const primaryUnsub = onSnapshot(
        query(invCol(colName), where('ownerId', '==', uid), orderBy(orderField, 'desc'), limit(300)),
        (snap) => {
          setter(snap.docs.map((d) => d.data() as T));
        },
        () => {
          // Fallback without composite index
          fallbackUnsub = onSnapshot(
            query(invCol(colName), where('ownerId', '==', uid), limit(300)),
            (snap) => {
              const items = snap.docs.map((d) => d.data() as T);
              items.sort((a, b) => ((b[orderField] as number) || 0) - ((a[orderField] as number) || 0));
              setter(items);
            },
            handleErr(colName)
          );
        }
      );
      unsubs.push(() => {
        primaryUnsub();
        if (fallbackUnsub) fallbackUnsub();
      });
    };

    subscribePaginated<InvMovement>('movements', 'createdAtMs', setCloudMovements);
    subscribePaginated<InvPurchase>('purchases', 'createdAtMs', setCloudPurchases);
    subscribePaginated<InvCountSession>('counts', 'startedAtMs', setCloudCounts);
    subscribePaginated<InvBackupRecord>('backups', 'createdAtMs', setCloudBackups);

    return () => {
      unsubs.forEach((u) => u());
    };
  }, [isCloudActive, user]);

  // Active counting session items listener when cloud-active
  useEffect(() => {
    if (!isCloudActive || !user || !activeCountSessionId) return;
    const unsub = onSnapshot(
      query(invCountItemsCol(activeCountSessionId), where('ownerId', '==', user.uid)),
      (snap) => {
        const rows = snap.docs.map((d) => d.data() as InvCountItem);
        setCloudCountItems((prev) => ({ ...prev, [activeCountSessionId]: rows }));
      }
    );
    return () => unsub();
  }, [isCloudActive, user, activeCountSessionId]);

  const categories = isCloudActive
    ? cloudCategories.length > 0
      ? cloudCategories
      : buildInitialDefaultCategories(ownerId)
    : localState.categories;
  const models = isCloudActive ? cloudModels : localState.models;
  const variants = isCloudActive ? cloudVariants : localState.variants;
  const images = isCloudActive ? cloudImages : localState.images;
  const movements = isCloudActive ? cloudMovements : localState.movements;
  const saleLinks = isCloudActive ? cloudSaleLinks : localState.saleLinks;
  const purchases = isCloudActive ? cloudPurchases : localState.purchases;
  const counts = isCloudActive ? cloudCounts : localState.counts;
  const countItemsBySession = isCloudActive ? cloudCountItems : localState.countItems;
  const settings: InvSettings = isCloudActive
    ? cloudSettings || { ownerId, ...DEFAULT_INV_SETTINGS }
    : localState.settings;
  const backups = isCloudActive ? cloudBackups : localState.backups;

  const imageMap = useMemo(() => new Map(images.map((img) => [img.id, img.dataUrl])), [images]);
  const existingBarcodesSet = useMemo(
    () => new Set(variants.map((v) => v.barcode.toUpperCase())),
    [variants]
  );

  const activeCategories = useMemo(
    () => categories.filter((c) => c.status === 'active').sort((a, b) => a.sortOrder - b.sortOrder),
    [categories]
  );
  const activeModels = useMemo(() => models.filter((m) => m.status === 'active'), [models]);
  const activeVariants = useMemo(() => variants.filter((v) => v.status === 'active'), [variants]);

  const lowStockAlerts = useMemo(
    () =>
      activeVariants
        .filter((v) => v.qty <= v.lowStockThreshold)
        .sort((a, b) => a.qty - b.qty),
    [activeVariants]
  );

  const assertOnlineForCloudMutation = useCallback(() => {
    if (isCloudActive && !isOnline) {
      const dict = getInvDict(settings.language);
      throw new Error(dict.offlineMutationBlocked);
    }
  }, [isCloudActive, isOnline, settings.language]);

  // --- Categories ---
  const addCategory = useCallback(
    async (name: string, nameAr?: string): Promise<InvCategory> => {
      assertOnlineForCloudMutation();
      const cleanName = name.trim().slice(0, 60);
      const cleanAr = (nameAr || name).trim().slice(0, 60);
      if (!cleanName) throw new Error('اسم التصنيف مطلوب');

      const slug = toFirestoreSafeId(cleanName) || generateInvId('cat');
      const dup = categories.find(
        (c) =>
          c.status === 'active' &&
          (normalizeSearchText(c.name) === normalizeSearchText(cleanName) ||
            normalizeSearchText(c.nameAr) === normalizeSearchText(cleanAr))
      );
      if (dup) throw new Error('يوجد تصنيف بنفس الاسم بالفعل');

      const newCat: InvCategory = {
        id: `cat_${slug}_${Date.now().toString(36)}`.slice(0, 64),
        ownerId,
        name: cleanName,
        nameAr: cleanAr,
        slug,
        sortOrder: categories.reduce((m, c) => Math.max(m, c.sortOrder), 0) + 1,
        isDefault: false,
        status: 'active',
      };

      if (isCloudActive) {
        await saveCategoryInFirestore(newCat);
      } else {
        commitLocalState((prev) => ({
          ...prev,
          categories: [...prev.categories, newCat],
        }));
      }
      return newCat;
    },
    [assertOnlineForCloudMutation, categories, commitLocalState, isCloudActive, ownerId]
  );

  const renameCategory = useCallback(
    async (categoryId: string, nextName: string, nextNameAr?: string): Promise<void> => {
      assertOnlineForCloudMutation();
      const target = categories.find((c) => c.id === categoryId);
      if (!target) throw new Error('التصنيف غير موجود');
      const cleanName = nextName.trim().slice(0, 60);
      const cleanAr = (nextNameAr || nextName).trim().slice(0, 60);
      if (!cleanName) throw new Error('اسم التصنيف مطلوب');

      const updated: InvCategory = {
        ...target,
        name: cleanName,
        nameAr: cleanAr,
        slug: toFirestoreSafeId(cleanName) || target.slug,
      };
      if (isCloudActive) {
        await saveCategoryInFirestore(updated);
      } else {
        commitLocalState((prev) => ({
          ...prev,
          categories: prev.categories.map((c) => (c.id === categoryId ? updated : c)),
        }));
      }
    },
    [assertOnlineForCloudMutation, categories, commitLocalState, isCloudActive]
  );

  const moveModelsToCategory = useCallback(
    async (modelIds: string[], targetCategoryId: string): Promise<void> => {
      assertOnlineForCloudMutation();
      const targetCat = categories.find((c) => c.id === targetCategoryId && c.status === 'active');
      if (!targetCat) throw new Error('التصنيف المستهدف غير موجود');
      const idSet = new Set(modelIds);
      const targetModels = models.filter((m) => idSet.has(m.id));
      const targetVariants = variants.filter((v) => idSet.has(v.modelId));
      if (targetModels.length === 0) return;

      if (isCloudActive) {
        await moveModelsCategoryInFirestore({
          models: targetModels,
          variants: targetVariants,
          targetCategory: targetCat,
        });
      } else {
        commitLocalState((prev) => ({
          ...prev,
          models: prev.models.map((m) =>
            idSet.has(m.id)
              ? {
                  ...m,
                  categoryId: targetCat.id,
                  searchText: buildModelSearchText({
                    sku: m.sku,
                    name: m.name,
                    brand: m.brand,
                    size: m.size,
                    categoryName: targetCat.name,
                    categoryNameAr: targetCat.nameAr,
                    notes: m.notes,
                  }),
                }
              : m
          ),
          variants: prev.variants.map((v) =>
            idSet.has(v.modelId) ? { ...v, categoryId: targetCat.id } : v
          ),
        }));
      }
    },
    [assertOnlineForCloudMutation, categories, commitLocalState, isCloudActive, models, variants]
  );

  const softDeleteCategory = useCallback(
    async (categoryId: string, moveProductsToCategoryId?: string): Promise<void> => {
      assertOnlineForCloudMutation();
      const target = categories.find((c) => c.id === categoryId);
      if (!target) throw new Error('التصنيف غير موجود');
      const linkedModels = models.filter((m) => m.categoryId === categoryId && m.status === 'active');
      if (linkedModels.length > 0) {
        if (!moveProductsToCategoryId || moveProductsToCategoryId === categoryId) {
          throw new Error('انقل المنتجات إلى تصنيف آخر أولاً قبل حذف هذا التصنيف');
        }
        await moveModelsToCategory(
          linkedModels.map((m) => m.id),
          moveProductsToCategoryId
        );
      }

      const updated: InvCategory = { ...target, status: 'trashed', deletedAtMs: Date.now() };
      if (isCloudActive) {
        await saveCategoryInFirestore(updated);
      } else {
        commitLocalState((prev) => ({
          ...prev,
          categories: prev.categories.map((c) => (c.id === categoryId ? updated : c)),
        }));
      }
    },
    [assertOnlineForCloudMutation, categories, commitLocalState, isCloudActive, models, moveModelsToCategory]
  );

  const restoreCategory = useCallback(
    async (categoryId: string): Promise<void> => {
      assertOnlineForCloudMutation();
      const target = categories.find((c) => c.id === categoryId);
      if (!target) return;
      const updated: InvCategory = { ...target, status: 'active', deletedAtMs: undefined };
      if (isCloudActive) {
        await saveCategoryInFirestore(updated);
      } else {
        commitLocalState((prev) => ({
          ...prev,
          categories: prev.categories.map((c) => (c.id === categoryId ? updated : c)),
        }));
      }
    },
    [assertOnlineForCloudMutation, categories, commitLocalState, isCloudActive]
  );

  const permanentDeleteCategory = useCallback(
    async (categoryId: string): Promise<void> => {
      assertOnlineForCloudMutation();
      const hasAnyModels = models.some((m) => m.categoryId === categoryId);
      if (hasAnyModels) {
        throw new Error('لا يمكن حذف التصنيف نهائياً لوجود موديلات مرتبطة به');
      }
      if (isCloudActive) {
        await permanentlyDeleteCategoryInFirestore(categoryId);
      } else {
        commitLocalState((prev) => ({
          ...prev,
          categories: prev.categories.filter((c) => c.id !== categoryId),
        }));
      }
    },
    [assertOnlineForCloudMutation, commitLocalState, isCloudActive, models]
  );

  // --- Models & Variants ---
  const createModelWithVariants = useCallback(
    async (input: CreateModelWithVariantsInput) => {
      assertOnlineForCloudMutation();
      const category = categories.find((c) => c.id === input.categoryId);
      if (isCloudActive) {
        return createModelWithVariantsTx({
          ownerId,
          input,
          category,
          source,
          existingBarcodes: existingBarcodesSet,
        });
      }

      const curLocal = localStateRef.current;
      const sku = input.sku.trim();
      const skuNormalized = normalizeSku(sku);
      if (!skuNormalized) throw new Error('SKU مطلوب');
      if (!input.name.trim()) throw new Error('اسم الموديل مطلوب');
      if (input.variants.length === 0) throw new Error('أضف لوناً واحداً على الأقل');

      if (curLocal.models.some((m) => m.skuNormalized === skuNormalized)) {
        throw new Error(`SKU موجود بالفعل: ${sku}`);
      }

      const liveBarcodes = new Set(
        curLocal.variants.map((v) => v.barcode.trim().toUpperCase()).filter(Boolean)
      );
      const requestedCodes = input.variants.map((v) => v.barcode);
      for (const req of requestedCodes) {
        const clean = req ? sanitizeBarcodeValue(req) : '';
        if (clean && liveBarcodes.has(clean)) {
          throw new Error(`الباركود مسجل مسبقاً: ${clean}`);
        }
      }

      const { codes, nextCounter } = allocateUniqueBarcodes({
        count: input.variants.length,
        existingBarcodes: liveBarcodes,
        startCounter: curLocal.barcodeCounter,
        requestedCodes,
      });

      const modelId = generateInvId('mod');
      const modelImgId = input.imageDataUrl ? generateInvId('img') : '';
      const nowMs = Date.now();
      const newImages: InvImage[] = [];
      if (modelImgId && input.imageDataUrl) {
        newImages.push({ id: modelImgId, ownerId, dataUrl: input.imageDataUrl, kind: 'model' });
      }

      const newModel: InvModel = {
        id: modelId,
        ownerId,
        sku,
        skuNormalized,
        name: input.name.trim().slice(0, 120),
        brand: input.brand.trim().slice(0, 80),
        categoryId: input.categoryId,
        size: input.size.trim().slice(0, 40),
        notes: input.notes.trim().slice(0, 500),
        ...(input.attributesText?.trim() ? { attributesText: input.attributesText.trim() } : {}),
        ...(modelImgId ? { imageId: modelImgId } : {}),
        status: 'active',
        variantCount: input.variants.length,
        searchText: buildModelSearchText({
          sku,
          name: input.name,
          brand: input.brand,
          size: input.size,
          categoryName: category?.name,
          categoryNameAr: category?.nameAr,
          notes: input.notes,
        }),
      };

      const newVariants: InvVariant[] = [];
      const newMovements: InvMovement[] = [];

      input.variants.forEach((vIn, idx) => {
        const varId = generateInvId('var');
        const vImgId = vIn.imageDataUrl ? generateInvId('img') : '';
        if (vImgId && vIn.imageDataUrl) {
          newImages.push({ id: vImgId, ownerId, dataUrl: vIn.imageDataUrl, kind: 'variant' });
        }
        const qty = Math.max(0, Math.trunc(Number(vIn.qty) || 0));
        const movId = generateInvId('mov');
        const vObj: InvVariant = {
          id: varId,
          ownerId,
          modelId,
          colorName: vIn.colorName.trim().slice(0, 60),
          qty,
          price: Math.max(0, Number(vIn.price) || 0),
          barcode: codes[idx],
          lowStockThreshold: Math.max(0, Math.trunc(Number(vIn.lowStockThreshold) || 0)),
          ...(vImgId ? { imageId: vImgId } : {}),
          status: 'active',
          lastMovementId: qty > 0 ? movId : '',
          sku,
          modelName: newModel.name,
          brand: newModel.brand,
          categoryId: newModel.categoryId,
          size: newModel.size,
        };
        newVariants.push(vObj);

        if (qty > 0) {
          newMovements.push({
            id: movId,
            ownerId,
            type: 'opening',
            variantId: varId,
            modelId,
            modelName: newModel.name,
            colorName: vObj.colorName,
            sku,
            barcode: vObj.barcode,
            qtyBefore: 0,
            qtyAfter: qty,
            delta: qty,
            reason: 'رصيد افتتاحي عند إضافة المنتج',
            source,
            refType: 'manual',
            refId: modelId,
            createdAtMs: nowMs + idx,
          });
        }
      });

      commitLocalState((prev) => ({
        ...prev,
        models: [newModel, ...prev.models],
        variants: [...newVariants, ...prev.variants],
        images: [...newImages, ...prev.images],
        movements: [...newMovements, ...prev.movements],
        barcodeCounter: nextCounter,
      }));

      return { model: newModel, variants: newVariants, images: newImages, movements: newMovements };
    },
    [
      assertOnlineForCloudMutation,
      categories,
      commitLocalState,
      existingBarcodesSet,
      isCloudActive,
      localState.barcodeCounter,
      localState.models,
      ownerId,
      source,
    ]
  );

  const updateModel = useCallback(
    async (input: UpdateModelInput): Promise<void> => {
      assertOnlineForCloudMutation();
      const existingModel = models.find((m) => m.id === input.id);
      if (!existingModel) throw new Error('الموديل غير موجود');
      const category = categories.find((c) => c.id === input.categoryId);
      const modelVariants = variants.filter((v) => v.modelId === existingModel.id);

      if (isCloudActive) {
        await updateModelInFirestore({
          ownerId,
          existingModel,
          input,
          category,
          modelVariants,
        });
        return;
      }

      const nextSku = input.sku.trim();
      const nextSkuNorm = normalizeSku(nextSku);
      if (!nextSkuNorm) throw new Error('SKU مطلوب');
      if (
        nextSkuNorm !== existingModel.skuNormalized &&
        models.some((m) => m.id !== existingModel.id && m.skuNormalized === nextSkuNorm)
      ) {
        throw new Error(`SKU موجود بالفعل: ${nextSku}`);
      }

      let nextImgId = existingModel.imageId || '';
      let addedImage: InvImage | null = null;
      if (input.imageDataUrl === null) {
        nextImgId = '';
      } else if (typeof input.imageDataUrl === 'string' && input.imageDataUrl.startsWith('data:')) {
        nextImgId = generateInvId('img');
        addedImage = { id: nextImgId, ownerId, dataUrl: input.imageDataUrl, kind: 'model' };
      }

      const searchText = buildModelSearchText({
        sku: nextSku,
        name: input.name,
        brand: input.brand,
        size: input.size,
        categoryName: category?.name,
        categoryNameAr: category?.nameAr,
        notes: input.notes,
      });

      commitLocalState((prev) => ({
        ...prev,
        images: addedImage ? [addedImage, ...prev.images] : prev.images,
        models: prev.models.map((m) =>
          m.id === existingModel.id
            ? {
                ...m,
                sku: nextSku,
                skuNormalized: nextSkuNorm,
                name: input.name.trim().slice(0, 120),
                brand: input.brand.trim().slice(0, 80),
                categoryId: input.categoryId,
                size: input.size.trim().slice(0, 40),
                notes: input.notes.trim().slice(0, 500),
                attributesText: (input.attributesText || '').trim().slice(0, 400),
                imageId: nextImgId || undefined,
                searchText,
              }
            : m
        ),
        variants: prev.variants.map((v) =>
          v.modelId === existingModel.id
            ? {
                ...v,
                sku: nextSku,
                modelName: input.name.trim().slice(0, 120),
                brand: input.brand.trim().slice(0, 80),
                categoryId: input.categoryId,
                size: input.size.trim().slice(0, 40),
              }
            : v
        ),
      }));
    },
    [assertOnlineForCloudMutation, categories, commitLocalState, isCloudActive, models, ownerId, variants]
  );

  const addVariantToModel = useCallback(
    async (params: {
      modelId: string;
      colorName: string;
      qty: number;
      price: number;
      barcode?: string;
      lowStockThreshold: number;
      imageDataUrl?: string;
    }) => {
      assertOnlineForCloudMutation();
      const model = models.find((m) => m.id === params.modelId);
      if (!model) throw new Error('الموديل غير موجود');

      if (isCloudActive) {
        return addVariantToModelTx({
          ownerId,
          model,
          colorName: params.colorName,
          qty: params.qty,
          price: params.price,
          barcode: params.barcode,
          lowStockThreshold: params.lowStockThreshold,
          imageDataUrl: params.imageDataUrl,
          source,
          existingBarcodes: existingBarcodesSet,
        });
      }

      const cleanReq = params.barcode ? sanitizeBarcodeValue(params.barcode) : '';
      if (cleanReq && existingBarcodesSet.has(cleanReq)) {
        throw new Error(`الباركود مسجل مسبقاً: ${cleanReq}`);
      }
      const { codes, nextCounter } = allocateUniqueBarcodes({
        count: 1,
        existingBarcodes: existingBarcodesSet,
        startCounter: localState.barcodeCounter,
        requestedCodes: [params.barcode],
      });

      const varId = generateInvId('var');
      const imgId = params.imageDataUrl ? generateInvId('img') : '';
      const qty = Math.max(0, Math.trunc(Number(params.qty) || 0));
      const movId = generateInvId('mov');

      const variant: InvVariant = {
        id: varId,
        ownerId,
        modelId: model.id,
        colorName: params.colorName.trim().slice(0, 60),
        qty,
        price: Math.max(0, Number(params.price) || 0),
        barcode: codes[0],
        lowStockThreshold: Math.max(0, Math.trunc(Number(params.lowStockThreshold) || 0)),
        ...(imgId ? { imageId: imgId } : {}),
        status: 'active',
        lastMovementId: qty > 0 ? movId : '',
        sku: model.sku,
        modelName: model.name,
        brand: model.brand,
        categoryId: model.categoryId,
        size: model.size,
      };

      const image: InvImage | undefined =
        imgId && params.imageDataUrl
          ? { id: imgId, ownerId, dataUrl: params.imageDataUrl, kind: 'variant' }
          : undefined;

      const movement: InvMovement | undefined =
        qty > 0
          ? {
              id: movId,
              ownerId,
              type: 'opening',
              variantId: varId,
              modelId: model.id,
              modelName: model.name,
              colorName: variant.colorName,
              sku: model.sku,
              barcode: variant.barcode,
              qtyBefore: 0,
              qtyAfter: qty,
              delta: qty,
              reason: 'رصيد افتتاحي للون جديد',
              source,
              refType: 'manual',
              refId: varId,
              createdAtMs: Date.now(),
            }
          : undefined;

      commitLocalState((prev) => ({
        ...prev,
        variants: [variant, ...prev.variants],
        models: prev.models.map((m) =>
          m.id === model.id ? { ...m, variantCount: (m.variantCount || 0) + 1 } : m
        ),
        images: image ? [image, ...prev.images] : prev.images,
        movements: movement ? [movement, ...prev.movements] : prev.movements,
        barcodeCounter: nextCounter,
      }));

      return { variant, image, movement };
    },
    [
      assertOnlineForCloudMutation,
      commitLocalState,
      existingBarcodesSet,
      isCloudActive,
      localState.barcodeCounter,
      models,
      ownerId,
      source,
    ]
  );

  const updateVariant = useCallback(
    async (params: {
      variantId: string;
      colorName: string;
      price: number;
      lowStockThreshold: number;
      imageDataUrl?: string | null;
    }): Promise<void> => {
      assertOnlineForCloudMutation();
      const existingVariant = variants.find((v) => v.id === params.variantId);
      if (!existingVariant) throw new Error('اللون غير موجود');

      if (isCloudActive) {
        await updateVariantInFirestore({
          ownerId,
          existingVariant,
          colorName: params.colorName,
          price: params.price,
          lowStockThreshold: params.lowStockThreshold,
          imageDataUrl: params.imageDataUrl,
        });
        return;
      }

      let nextImgId = existingVariant.imageId || '';
      let addedImg: InvImage | null = null;
      if (params.imageDataUrl === null) {
        nextImgId = '';
      } else if (typeof params.imageDataUrl === 'string' && params.imageDataUrl.startsWith('data:')) {
        nextImgId = generateInvId('img');
        addedImg = { id: nextImgId, ownerId, dataUrl: params.imageDataUrl, kind: 'variant' };
      }

      commitLocalState((prev) => ({
        ...prev,
        images: addedImg ? [addedImg, ...prev.images] : prev.images,
        variants: prev.variants.map((v) =>
          v.id === existingVariant.id
            ? {
                ...v,
                colorName: params.colorName.trim().slice(0, 60),
                price: Math.max(0, Number(params.price) || 0),
                lowStockThreshold: Math.max(0, Math.trunc(Number(params.lowStockThreshold) || 0)),
                imageId: nextImgId || undefined,
              }
            : v
        ),
      }));
    },
    [assertOnlineForCloudMutation, commitLocalState, isCloudActive, ownerId, variants]
  );

  const softDeleteModel = useCallback(
    async (modelId: string): Promise<void> => {
      assertOnlineForCloudMutation();
      const model = models.find((m) => m.id === modelId);
      if (!model) return;
      const modelVariants = variants.filter((v) => v.modelId === modelId);

      if (isCloudActive) {
        await setModelTrashStatusInFirestore({ model, variants: modelVariants, status: 'trashed' });
      } else {
        const now = Date.now();
        commitLocalState((prev) => ({
          ...prev,
          models: prev.models.map((m) =>
            m.id === modelId ? { ...m, status: 'trashed', deletedAtMs: now } : m
          ),
          variants: prev.variants.map((v) =>
            v.modelId === modelId ? { ...v, status: 'trashed', deletedAtMs: now } : v
          ),
        }));
      }
    },
    [assertOnlineForCloudMutation, commitLocalState, isCloudActive, models, variants]
  );

  const restoreModel = useCallback(
    async (modelId: string): Promise<void> => {
      assertOnlineForCloudMutation();
      const model = models.find((m) => m.id === modelId);
      if (!model) return;
      const modelVariants = variants.filter((v) => v.modelId === modelId);

      if (isCloudActive) {
        await setModelTrashStatusInFirestore({ model, variants: modelVariants, status: 'active' });
      } else {
        commitLocalState((prev) => ({
          ...prev,
          models: prev.models.map((m) =>
            m.id === modelId ? { ...m, status: 'active', deletedAtMs: undefined } : m
          ),
          variants: prev.variants.map((v) =>
            v.modelId === modelId ? { ...v, status: 'active', deletedAtMs: undefined } : v
          ),
        }));
      }
    },
    [assertOnlineForCloudMutation, commitLocalState, isCloudActive, models, variants]
  );

  const isVariantReferencedInSales = useCallback(
    (variantId: string) => saleLinks.some((link) => link.lines.some((l) => l.variantId === variantId)),
    [saleLinks]
  );

  const permanentDeleteModel = useCallback(
    async (modelId: string): Promise<void> => {
      assertOnlineForCloudMutation();
      const model = models.find((m) => m.id === modelId);
      if (!model) return;
      const modelVariants = variants.filter((v) => v.modelId === modelId);
      if (modelVariants.some((v) => isVariantReferencedInSales(v.id))) {
        throw new Error('لا يمكن الحذف النهائي لموديل مرتبط بفواتير مبيعات');
      }

      if (isCloudActive) {
        await permanentlyDeleteModelInFirestore(ownerId, model, modelVariants);
      } else {
        const varIds = new Set(modelVariants.map((v) => v.id));
        commitLocalState((prev) => ({
          ...prev,
          models: prev.models.filter((m) => m.id !== modelId),
          variants: prev.variants.filter((v) => !varIds.has(v.id)),
        }));
      }
    },
    [assertOnlineForCloudMutation, commitLocalState, isCloudActive, isVariantReferencedInSales, models, ownerId, variants]
  );

  const softDeleteVariant = useCallback(
    async (variantId: string): Promise<void> => {
      assertOnlineForCloudMutation();
      const variant = variants.find((v) => v.id === variantId);
      if (!variant) return;
      if (isCloudActive) {
        await setVariantTrashStatusInFirestore({ variant, status: 'trashed' });
      } else {
        const now = Date.now();
        commitLocalState((prev) => ({
          ...prev,
          variants: prev.variants.map((v) =>
            v.id === variantId ? { ...v, status: 'trashed', deletedAtMs: now } : v
          ),
        }));
      }
    },
    [assertOnlineForCloudMutation, commitLocalState, isCloudActive, variants]
  );

  const restoreVariant = useCallback(
    async (variantId: string): Promise<void> => {
      assertOnlineForCloudMutation();
      const variant = variants.find((v) => v.id === variantId);
      if (!variant) return;
      if (isCloudActive) {
        await setVariantTrashStatusInFirestore({ variant, status: 'active' });
      } else {
        commitLocalState((prev) => ({
          ...prev,
          variants: prev.variants.map((v) =>
            v.id === variantId ? { ...v, status: 'active', deletedAtMs: undefined } : v
          ),
        }));
      }
    },
    [assertOnlineForCloudMutation, commitLocalState, isCloudActive, variants]
  );

  const permanentDeleteVariant = useCallback(
    async (variantId: string): Promise<void> => {
      assertOnlineForCloudMutation();
      const variant = variants.find((v) => v.id === variantId);
      if (!variant) return;
      if (isVariantReferencedInSales(variantId)) {
        throw new Error('لا يمكن الحذف النهائي لصنف مرتبط بفاتورة مبيعات');
      }
      if (isCloudActive) {
        await permanentlyDeleteVariantInFirestore(variant);
      } else {
        commitLocalState((prev) => ({
          ...prev,
          variants: prev.variants.filter((v) => v.id !== variantId),
        }));
      }
    },
    [assertOnlineForCloudMutation, commitLocalState, isCloudActive, isVariantReferencedInSales, variants]
  );

  // --- Stock Mutations ---
  const adjustStock = useCallback(
    async (input: Omit<StockAdjustmentInput, 'source'>): Promise<InvMovement> => {
      assertOnlineForCloudMutation();
      const fullInput: StockAdjustmentInput = { ...input, source };
      if (isCloudActive) {
        return adjustVariantStockTx({ ownerId, input: fullInput });
      }

      const opId = (fullInput.operationId || generateInvId('mov')).slice(0, 96);
      const existing = localState.movements.find((m) => m.id === opId);
      if (existing) return existing;

      const v = localState.variants.find((item) => item.id === fullInput.variantId);
      if (!v) throw new Error('الصنف غير موجود');
      const qtyBefore = Math.max(0, Math.trunc(v.qty));
      const amount = Math.max(0, Math.trunc(Number(fullInput.quantity) || 0));
      let qtyAfter = qtyBefore;
      if (fullInput.operation === 'add') qtyAfter = qtyBefore + amount;
      else if (fullInput.operation === 'adjust') qtyAfter = amount;
      else qtyAfter = qtyBefore - amount;

      if (qtyAfter < 0) {
        throw new Error(`لا يمكن أن يصبح المخزون سالباً (المتوفر: ${qtyBefore})`);
      }
      const delta = qtyAfter - qtyBefore;
      if (delta === 0) {
        throw new Error('الكمية الجديدة مطابقة للكمية الحالية');
      }

      const mov: InvMovement = {
        id: opId,
        ownerId,
        type: fullInput.operation,
        variantId: v.id,
        modelId: v.modelId,
        modelName: v.modelName,
        colorName: v.colorName,
        sku: v.sku,
        barcode: v.barcode,
        qtyBefore,
        qtyAfter,
        delta,
        reason: fullInput.reason.trim().slice(0, 240) || fullInput.operation,
        source,
        refType: 'manual',
        refId: opId,
        createdAtMs: Date.now(),
      };

      commitLocalState((prev) => ({
        ...prev,
        variants: prev.variants.map((item) =>
          item.id === v.id ? { ...item, qty: qtyAfter, lastMovementId: opId } : item
        ),
        movements: [mov, ...prev.movements],
      }));
      return mov;
    },
    [assertOnlineForCloudMutation, commitLocalState, isCloudActive, localState.movements, localState.variants, ownerId, source]
  );

  const transferStock = useCallback(
    async (input: Omit<TransferStockInput, 'source'>): Promise<[InvMovement, InvMovement]> => {
      assertOnlineForCloudMutation();
      const fullInput: TransferStockInput = { ...input, source };
      if (isCloudActive) {
        return transferStockTx({ ownerId, input: fullInput });
      }

      const qty = Math.max(1, Math.trunc(Number(fullInput.quantity) || 0));
      if (fullInput.fromVariantId === fullInput.toVariantId) {
        throw new Error('اختر صنفين مختلفين للتحويل');
      }
      const fromV = localState.variants.find((v) => v.id === fullInput.fromVariantId);
      const toV = localState.variants.find((v) => v.id === fullInput.toVariantId);
      if (!fromV || !toV) throw new Error('أحد الصنفين غير موجود');
      if (fromV.status !== 'active' || toV.status !== 'active') {
        throw new Error('التحويل مسموح بين الأصناف النشطة فقط');
      }
      if (fromV.qty < qty) {
        throw new Error(`الكمية المتوفرة غير كافية في المصدر (${fromV.qty} < ${qty})`);
      }

      const refId = (fullInput.operationId || generateInvId('trf')).slice(0, 80);
      const outMovId = `${refId}_out`.slice(0, 96);
      const inMovId = `${refId}_in`.slice(0, 96);
      const nowMs = Date.now();
      const reason =
        fullInput.reason.trim().slice(0, 240) || `تحويل مخزون (${fromV.colorName} → ${toV.colorName})`;

      const outMov: InvMovement = {
        id: outMovId,
        ownerId,
        type: 'transfer_out',
        variantId: fromV.id,
        modelId: fromV.modelId,
        modelName: fromV.modelName,
        colorName: fromV.colorName,
        sku: fromV.sku,
        barcode: fromV.barcode,
        qtyBefore: fromV.qty,
        qtyAfter: fromV.qty - qty,
        delta: -qty,
        reason,
        source,
        refType: 'transfer',
        refId,
        transferPeerVariantId: toV.id,
        createdAtMs: nowMs,
      };
      const inMov: InvMovement = {
        id: inMovId,
        ownerId,
        type: 'transfer_in',
        variantId: toV.id,
        modelId: toV.modelId,
        modelName: toV.modelName,
        colorName: toV.colorName,
        sku: toV.sku,
        barcode: toV.barcode,
        qtyBefore: toV.qty,
        qtyAfter: toV.qty + qty,
        delta: qty,
        reason,
        source,
        refType: 'transfer',
        refId,
        transferPeerVariantId: fromV.id,
        createdAtMs: nowMs + 1,
      };

      commitLocalState((prev) => ({
        ...prev,
        variants: prev.variants.map((v) => {
          if (v.id === fromV.id) return { ...v, qty: fromV.qty - qty, lastMovementId: outMovId };
          if (v.id === toV.id) return { ...v, qty: toV.qty + qty, lastMovementId: inMovId };
          return v;
        }),
        movements: [inMov, outMov, ...prev.movements],
      }));

      return [outMov, inMov];
    },
    [assertOnlineForCloudMutation, commitLocalState, isCloudActive, localState.variants, ownerId, source]
  );

  const recordPurchase = useCallback(
    async (params: {
      date: string;
      supplier: string;
      note: string;
      lines: Array<{ variantId: string; qty: number }>;
    }): Promise<{ purchase: InvPurchase; movements: InvMovement[] }> => {
      assertOnlineForCloudMutation();
      if (isCloudActive) {
        return recordPurchaseTx({ ownerId, ...params, source });
      }

      const cleanLines = params.lines.filter((l) => l.qty > 0);
      if (!params.supplier.trim()) throw new Error('اسم المورد مطلوب');
      if (cleanLines.length === 0) throw new Error('أضف صنفاً واحداً على الأقل');

      const purchaseId = generateInvId('pur');
      const nowMs = Date.now();
      const movs: InvMovement[] = [];
      const purchaseLines: InvPurchaseLine[] = [];
      const deltaMap = new Map<string, { qtyAfter: number; movId: string }>();

      cleanLines.forEach((line, idx) => {
        const v = localState.variants.find((item) => item.id === line.variantId);
        if (!v) throw new Error('أحد الأصناف المحددة غير موجود');
        const prevUpdated = deltaMap.get(v.id)?.qtyAfter ?? v.qty;
        const addQty = Math.max(1, Math.trunc(line.qty));
        const qtyAfter = prevUpdated + addQty;
        const movId = `${purchaseId}_m${idx}`.slice(0, 96);
        deltaMap.set(v.id, { qtyAfter, movId });
        purchaseLines.push({
          variantId: v.id,
          modelId: v.modelId,
          modelName: v.modelName,
          colorName: v.colorName,
          barcode: v.barcode,
          qty: addQty,
        });
        movs.push({
          id: movId,
          ownerId,
          type: 'purchase_in',
          variantId: v.id,
          modelId: v.modelId,
          modelName: v.modelName,
          colorName: v.colorName,
          sku: v.sku,
          barcode: v.barcode,
          qtyBefore: prevUpdated,
          qtyAfter,
          delta: addQty,
          reason: `توريد من المورد: ${params.supplier.trim()}`,
          source,
          refType: 'purchase',
          refId: purchaseId,
          createdAtMs: nowMs + idx,
        });
      });

      const purchase: InvPurchase = {
        id: purchaseId,
        ownerId,
        date: params.date.slice(0, 40),
        supplier: params.supplier.trim().slice(0, 120),
        lines: purchaseLines,
        note: params.note.trim().slice(0, 400),
        createdAtMs: nowMs,
      };

      commitLocalState((prev) => ({
        ...prev,
        variants: prev.variants.map((v) => {
          const upd = deltaMap.get(v.id);
          return upd ? { ...v, qty: upd.qtyAfter, lastMovementId: upd.movId } : v;
        }),
        movements: [...movs, ...prev.movements],
        purchases: [purchase, ...prev.purchases],
      }));

      return { purchase, movements: movs };
    },
    [assertOnlineForCloudMutation, commitLocalState, isCloudActive, localState.variants, ownerId, source]
  );

  // --- Smart Counting ---
  const startCountSession = useCallback(
    async (title: string, note = ''): Promise<InvCountSession> => {
      assertOnlineForCloudMutation();
      const session: InvCountSession = {
        id: generateInvId('cnt'),
        ownerId,
        title: title.trim().slice(0, 120) || `جرد ${new Date().toISOString().slice(0, 10)}`,
        status: 'draft',
        startedAtMs: Date.now(),
        totalExpected: 0,
        totalCounted: 0,
        totalShortage: 0,
        totalSurplus: 0,
        note: note.trim().slice(0, 300),
      };

      if (isCloudActive) {
        await createCountSessionInFirestore(session);
      } else {
        commitLocalState((prev) => ({
          ...prev,
          counts: [session, ...prev.counts],
          countItems: { ...prev.countItems, [session.id]: [] },
        }));
      }
      setActiveCountSessionId(session.id);
      return session;
    },
    [assertOnlineForCloudMutation, commitLocalState, isCloudActive, ownerId]
  );

  const scanOrUpdateCountItem = useCallback(
    async (params: {
      sessionId: string;
      variant: InvVariant;
      delta?: number;
      setExactCount?: number;
    }): Promise<InvCountItem> => {
      assertOnlineForCloudMutation();
      const existingList = countItemsBySession[params.sessionId] || [];
      const currentMap = new Map(existingList.map((i) => [i.variantId, i]));
      const { nextMap, item } = applyCountScan({
        items: currentMap,
        variant: params.variant,
        sessionId: params.sessionId,
        ownerId,
        delta: params.delta,
        setExactCount: params.setExactCount,
      });

      if (isCloudActive) {
        await saveCountItemInFirestore(item);
      } else {
        commitLocalState((prev) => ({
          ...prev,
          countItems: {
            ...prev.countItems,
            [params.sessionId]: Array.from(nextMap.values()),
          },
        }));
      }
      return item;
    },
    [assertOnlineForCloudMutation, commitLocalState, countItemsBySession, isCloudActive, ownerId]
  );

  const approveCountSession = useCallback(
    async (sessionId: string): Promise<InvMovement[]> => {
      assertOnlineForCloudMutation();
      const session = counts.find((c) => c.id === sessionId);
      if (!session) throw new Error('جلسة الجرد غير موجودة');
      const items = countItemsBySession[sessionId] || [];
      if (items.length === 0) throw new Error('لا توجد أصناف مجرودة في هذه الجلسة');

      if (isCloudActive) {
        return approveCountSessionTx({ ownerId, session, items, source });
      }

      if (session.status !== 'draft') throw new Error('تم اعتماد أو إلغاء الجرد مسبقاً');
      const summary = summarizeCountItems(items);
      const nowMs = Date.now();
      const movs: InvMovement[] = [];
      const qtyUpdates = new Map<string, { qty: number; movId: string }>();

      items.forEach((item, idx) => {
        const v = localState.variants.find((x) => x.id === item.variantId);
        if (!v) return;
        const delta = item.countedQty - v.qty;
        if (delta !== 0) {
          const movId = `cnt_${session.id}_${v.id}`.slice(0, 96);
          qtyUpdates.set(v.id, { qty: item.countedQty, movId });
          movs.push({
            id: movId,
            ownerId,
            type: 'count_adjust',
            variantId: v.id,
            modelId: v.modelId,
            modelName: v.modelName,
            colorName: v.colorName,
            sku: v.sku,
            barcode: v.barcode,
            qtyBefore: v.qty,
            qtyAfter: item.countedQty,
            delta,
            reason: `تسوية جرد: ${session.title}`,
            source,
            refType: 'count',
            refId: session.id,
            createdAtMs: nowMs + idx,
          });
        }
      });

      commitLocalState((prev) => ({
        ...prev,
        variants: prev.variants.map((v) => {
          const upd = qtyUpdates.get(v.id);
          return upd ? { ...v, qty: upd.qty, lastMovementId: upd.movId } : v;
        }),
        movements: [...movs, ...prev.movements],
        counts: prev.counts.map((c) =>
          c.id === sessionId
            ? {
                ...c,
                status: 'approved',
                approvedAtMs: nowMs,
                totalExpected: summary.totalExpected,
                totalCounted: summary.totalCounted,
                totalShortage: summary.totalShortage,
                totalSurplus: summary.totalSurplus,
              }
            : c
        ),
      }));

      return movs;
    },
    [assertOnlineForCloudMutation, commitLocalState, countItemsBySession, counts, isCloudActive, localState.variants, ownerId, source]
  );

  const cancelCountSession = useCallback(
    async (sessionId: string): Promise<void> => {
      assertOnlineForCloudMutation();
      if (isCloudActive) {
        await cancelCountSessionInFirestore(sessionId);
      } else {
        commitLocalState((prev) => ({
          ...prev,
          counts: prev.counts.map((c) => (c.id === sessionId ? { ...c, status: 'cancelled' } : c)),
        }));
      }
    },
    [assertOnlineForCloudMutation, commitLocalState, isCloudActive]
  );

  // --- Excel Import ---
  const importValidatedExcelRows = useCallback(
    async (rows: ExcelImportValidatedRow[]): Promise<{ modelsCreated: number; variantsCreated: number }> => {
      assertOnlineForCloudMutation();
      const valid = rows.filter((r) => r.isValid && r.matchedCategoryId);
      if (valid.length === 0) throw new Error('لا توجد صفوف صالحة للاستيراد');

      const grouped = new Map<string, ExcelImportValidatedRow[]>();
      for (const row of valid) {
        const list = grouped.get(row.skuNormalized) || [];
        list.push(row);
        grouped.set(row.skuNormalized, list);
      }

      let modelsCreated = 0;
      let variantsCreated = 0;

      for (const [, groupRows] of grouped.entries()) {
        const first = groupRows[0];
        await createModelWithVariants({
          sku: first.sku,
          name: first.modelName,
          brand: first.brand,
          categoryId: first.matchedCategoryId!,
          size: first.size,
          notes: first.notes,
          variants: groupRows.map((r) => ({
            colorName: r.colorName,
            qty: r.qty,
            price: r.price,
            barcode: r.barcode || undefined,
            lowStockThreshold: r.lowStockThreshold,
          })),
        });
        modelsCreated += 1;
        variantsCreated += groupRows.length;
      }

      return { modelsCreated, variantsCreated };
    },
    [assertOnlineForCloudMutation, createModelWithVariants]
  );

  // --- Backup & Restore ---
  const createBackup = useCallback(
    async (kind: 'manual' | 'auto_daily' = 'manual', note = ''): Promise<{ record: InvBackupRecord; payload: InvBackupPayload }> => {
      const payload = buildInventoryBackupPayload({
        categories,
        models,
        variants,
        images,
        movements,
        purchases,
        saleLinks,
        settings,
      });

      const record: InvBackupRecord = {
        id: generateInvId(kind === 'auto_daily' ? 'bka' : 'bkm'),
        ownerId,
        kind,
        createdAtMs: payload.exportedAtMs,
        categoriesCount: categories.length,
        modelsCount: models.length,
        variantsCount: variants.length,
        movementsCount: movements.length,
        totalQty: variants.filter((v) => v.status === 'active').reduce((s, v) => s + v.qty, 0),
        hash: payload.hash,
        note: note || (kind === 'auto_daily' ? 'نسخة احتياطية يومية تلقائية' : 'نسخة احتياطية يدوية'),
        payloadJson: JSON.stringify(payload),
      };

      if (isCloudActive && isOnline) {
        // Store compact metadata + hash in Firestore (full JSON stays downloadable locally to respect 1MB doc cap)
        const cloudMeta: InvBackupRecord = {
          ...record,
          payloadJson:
            record.payloadJson && record.payloadJson.length < 350000 ? record.payloadJson : undefined,
        };
        await saveBackupMetadataInFirestore(cloudMeta);
      } else if (!isCloudActive) {
        commitLocalState((prev) => ({
          ...prev,
          backups: [record, ...prev.backups].slice(0, 30),
        }));
      }

      return { record, payload };
    },
    [backups, categories, commitLocalState, images, isCloudActive, isOnline, models, movements, ownerId, purchases, saleLinks, settings, variants]
  );

  // Daily automatic backup check (once per calendar day when there is inventory data)
  useEffect(() => {
    const today = new Date().toISOString().slice(0, 10);
    if (dailyBackupCheckedRef.current === today) return;
    if (models.length === 0 && variants.length === 0) return;
    if (isCloudActive && !cloudLoaded) return;

    dailyBackupCheckedRef.current = today;
    const hasTodayAuto = backups.some(
      (b) => b.kind === 'auto_daily' && new Date(b.createdAtMs).toISOString().slice(0, 10) === today
    );
    if (!hasTodayAuto) {
      void createBackup('auto_daily', `نسخة يومية تلقائية ${today}`).catch(() => {});
    }
  }, [backups, cloudLoaded, createBackup, isCloudActive, models.length, variants.length]);

  const restoreFromBackupPayload = useCallback(
    async (payload: InvBackupPayload): Promise<void> => {
      assertOnlineForCloudMutation();
      if (!isCloudActive) {
        commitLocalState((prev) => ({
          ...prev,
          categories: payload.categories.map((c) => ({ ...c, ownerId: 'local' })),
          models: payload.models.map((m) => ({ ...m, ownerId: 'local' })),
          variants: payload.variants.map((v) => ({ ...v, ownerId: 'local' })),
          images: payload.images.map((i) => ({ ...i, ownerId: 'local' })),
          movements: payload.movements.map((mv) => ({ ...mv, ownerId: 'local' })),
          purchases: payload.purchases.map((p) => ({ ...p, ownerId: 'local' })),
          saleLinks: payload.saleLinks.map((s) => ({ ...s, ownerId: 'local' })),
          settings: payload.settings ? { ...payload.settings, ownerId: 'local' } : prev.settings,
        }));
        return;
      }

      // Cloud restore: batch upsert categories, models, variants, images, settings
      // Chunk into 400-write Firestore batches safely
      const ops: Array<(batch: ReturnType<typeof writeBatch>) => void> = [];
      for (const c of payload.categories) {
        ops.push((b) =>
          b.set(invDoc('categories', c.id), { ...c, ownerId, createdAt: serverTimestamp(), updatedAt: serverTimestamp() })
        );
      }
      for (const img of payload.images) {
        ops.push((b) =>
          b.set(invDoc('images', img.id), { ...img, ownerId, createdAt: serverTimestamp(), updatedAt: serverTimestamp() })
        );
      }
      for (const m of payload.models) {
        ops.push((b) =>
          b.set(invDoc('models', m.id), { ...m, ownerId, createdAt: serverTimestamp(), updatedAt: serverTimestamp() })
        );
      }
      for (const v of payload.variants) {
        ops.push((b) =>
          b.set(invDoc('variants', v.id), { ...v, ownerId, createdAt: serverTimestamp(), updatedAt: serverTimestamp() })
        );
        ops.push((b) =>
          b.set(invDoc('barcodes', v.barcode), {
            barcode: v.barcode,
            ownerId,
            variantId: v.id,
            modelId: v.modelId,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          })
        );
      }

      for (let i = 0; i < ops.length; i += 400) {
        const batch = writeBatch(db);
        ops.slice(i, i + 400).forEach((fn) => fn(batch));
        await batch.commit();
      }
    },
    [assertOnlineForCloudMutation, commitLocalState, isCloudActive, ownerId]
  );

  // --- Settings ---
  const updateSettings = useCallback(
    async (patch: Partial<InvSettings>): Promise<void> => {
      const next: InvSettings = {
        ...settings,
        ...patch,
        ownerId,
      };
      if (isCloudActive) {
        assertOnlineForCloudMutation();
        await saveInvSettingsInFirestore(next);
      } else {
        commitLocalState((prev) => ({ ...prev, settings: next }));
      }
    },
    [assertOnlineForCloudMutation, commitLocalState, isCloudActive, ownerId, settings]
  );

  // --- Sales Invoice Integration ---
  const lookupVariantByBarcode = useCallback(
    async (rawCode: string): Promise<{ variant: InvVariant; imageUrl: string } | null> => {
      const localMatch = findActiveVariantByBarcodeOrSku(rawCode, activeVariants);
      if (localMatch) {
        return {
          variant: localMatch,
          imageUrl: resolveVariantImageUrl(localMatch, activeModels, imageMap),
        };
      }
      if (isCloudActive && isOnline && ownerId && ownerId !== 'local') {
        return lookupActiveVariantByBarcodeInFirestore({ ownerId, rawCode });
      }
      return null;
    },
    [activeModels, activeVariants, imageMap, isCloudActive, isOnline, ownerId]
  );

  const getSaleLinkForCustomer = useCallback(
    (customerId: string): InvSaleLink | undefined =>
      saleLinks.find((l) => l.customerId === customerId),
    [saleLinks]
  );

  const upsertSaleLink = useCallback(
    async (customerId: string, lines: InvSaleLine[]): Promise<void> => {
      if (isCloudActive) {
        if (!isOnline) {
          // Local cache fallback until outbox
          commitLocalState((prev) => {
            const exists = prev.saleLinks.find((l) => l.customerId === customerId);
            if (exists && exists.state !== 'pending') return prev;
            const nextLink: InvSaleLink = {
              customerId,
              ownerId,
              lines,
              state: 'pending',
            };
            return {
              ...prev,
              saleLinks: exists
                ? prev.saleLinks.map((l) => (l.customerId === customerId ? nextLink : l))
                : [nextLink, ...prev.saleLinks],
            };
          });
          return;
        }
        await upsertSaleLinkInFirestore({ ownerId, customerId, lines });
        return;
      }

      commitLocalState((prev) => {
        const existing = prev.saleLinks.find((l) => l.customerId === customerId);
        if (existing && existing.state !== 'pending') return prev;
        if (lines.length === 0 && !existing) return prev;
        const nextLink: InvSaleLink = {
          customerId,
          ownerId,
          lines,
          state: 'pending',
        };
        return {
          ...prev,
          saleLinks: existing
            ? prev.saleLinks.map((l) => (l.customerId === customerId ? nextLink : l))
            : [nextLink, ...prev.saleLinks],
        };
      });
    },
    [commitLocalState, isCloudActive, isOnline, ownerId]
  );

  const queueSaleOutboxJob = useCallback((job: Omit<InvSaleOutboxJob, 'id' | 'queuedAtMs'>) => {
    const current = loadSaleOutbox();
    const deduped = current.filter(
      (j) => !(j.customerId === job.customerId && j.action === job.action)
    );
    const next = [
      ...deduped,
      { ...job, id: `${job.action}_${job.customerId}`, queuedAtMs: Date.now() },
    ];
    saveSaleOutbox(next);
    setOutboxJobs(next);
    channelRef.current?.postMessage({ type: 'INV_OUTBOX_UPDATED' });
  }, []);

  const deductSaleForCustomer = useCallback(
    async (
      customerId: string
    ): Promise<{ status: 'deducted' | 'already_deducted' | 'no_link' | 'shortfall' | 'queued'; message?: string }> => {
      if (isCloudActive) {
        if (!isOnline) {
          queueSaleOutboxJob({ action: 'deduct', customerId, source });
          return { status: 'queued', message: 'تم جدولة خصم المخزون لحين عودة الاتصال' };
        }
        return applySaleDeductionTx({ customerId, source });
      }

      const curLocal = localStateRef.current;
      const link = curLocal.saleLinks.find((l) => l.customerId === customerId);
      if (!link) return { status: 'no_link' };
      const res = computeSaleDeduction({
        link,
        variants: curLocal.variants,
        existingMovements: curLocal.movements,
        source,
      });

      if (res.alreadyDone) return { status: 'already_deducted' };
      if (res.shortfall) {
        commitLocalState((prev) => ({
          ...prev,
          saleLinks: prev.saleLinks.map((l) => (l.customerId === customerId ? res.nextLink : l)),
        }));
        return { status: 'shortfall', message: res.shortfallMessage };
      }
      if (!res.applied) return { status: 'no_link' };

      commitLocalState((prev) => ({
        ...prev,
        variants: res.nextVariants,
        movements: [...res.newMovements, ...prev.movements],
        saleLinks: prev.saleLinks.map((l) => (l.customerId === customerId ? res.nextLink : l)),
      }));
      return { status: 'deducted' };
    },
    [commitLocalState, isCloudActive, isOnline, queueSaleOutboxJob, source]
  );

  const cancelSaleForCustomer = useCallback(
    async (
      customerId: string,
      cancelReason?: string
    ): Promise<{ status: 'restored' | 'cancelled_pending' | 'already_cancelled' | 'no_link' | 'queued' }> => {
      if (isCloudActive) {
        if (!isOnline) {
          queueSaleOutboxJob({ action: 'restore', customerId, cancelReason, source });
          return { status: 'queued' };
        }
        return applySaleRestoreTx({ customerId, source, cancelReason });
      }

      const curLocal = localStateRef.current;
      const link = curLocal.saleLinks.find((l) => l.customerId === customerId);
      if (!link) return { status: 'no_link' };
      const res = computeSaleRestore({
        link,
        variants: curLocal.variants,
        existingMovements: curLocal.movements,
        source,
        cancelReason,
      });
      if (res.alreadyDone) return { status: 'already_cancelled' };
      if (!res.applied) return { status: 'no_link' };

      commitLocalState((prev) => ({
        ...prev,
        variants: res.nextVariants,
        movements: [...res.newMovements, ...prev.movements],
        saleLinks: prev.saleLinks.map((l) => (l.customerId === customerId ? res.nextLink : l)),
      }));
      return { status: res.newMovements.length > 0 ? 'restored' : 'cancelled_pending' };
    },
    [commitLocalState, isCloudActive, isOnline, queueSaleOutboxJob, source]
  );

  // Flush queued sale outbox when online & cloud-active
  const flushSaleOutbox = useCallback(async () => {
    if (!isCloudActive || !isOnline) return;
    const jobs = loadSaleOutbox();
    if (jobs.length === 0) return;

    const remaining: InvSaleOutboxJob[] = [];
    for (const job of jobs) {
      try {
        if (job.action === 'deduct') {
          await applySaleDeductionTx({ customerId: job.customerId, source: job.source });
        } else {
          await applySaleRestoreTx({
            customerId: job.customerId,
            source: job.source,
            cancelReason: job.cancelReason,
          });
        }
      } catch {
        remaining.push(job);
      }
    }
    saveSaleOutbox(remaining);
    setOutboxJobs(remaining);
  }, [isCloudActive, isOnline]);

  useEffect(() => {
    if (isCloudActive && isOnline && outboxJobs.length > 0) {
      void flushSaleOutbox();
    }
  }, [flushSaleOutbox, isCloudActive, isOnline, outboxJobs.length]);

  return {
    user,
    ownerId,
    isOnline,
    isCloudActive,
    source,
    lastSyncedAtMs,
    syncError,
    outboxCount: outboxJobs.length,
    categories,
    activeCategories,
    models,
    activeModels,
    variants,
    activeVariants,
    images,
    imageMap,
    movements,
    saleLinks,
    purchases,
    counts,
    countItemsBySession,
    activeCountSessionId,
    setActiveCountSessionId,
    settings,
    backups,
    lowStockAlerts,
    // Actions
    addCategory,
    renameCategory,
    moveModelsToCategory,
    softDeleteCategory,
    restoreCategory,
    permanentDeleteCategory,
    createModelWithVariants,
    updateModel,
    addVariantToModel,
    updateVariant,
    softDeleteModel,
    restoreModel,
    permanentDeleteModel,
    softDeleteVariant,
    restoreVariant,
    permanentDeleteVariant,
    isVariantReferencedInSales,
    adjustStock,
    transferStock,
    recordPurchase,
    startCountSession,
    scanOrUpdateCountItem,
    approveCountSession,
    cancelCountSession,
    importValidatedExcelRows,
    createBackup,
    restoreFromBackupPayload,
    updateSettings,
    lookupVariantByBarcode,
    getSaleLinkForCustomer,
    upsertSaleLink,
    deductSaleForCustomer,
    cancelSaleForCustomer,
    flushSaleOutbox,
  };
}

export type InventoryStore = ReturnType<typeof useInventoryStore>;
