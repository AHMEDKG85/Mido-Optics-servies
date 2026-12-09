import {
  DEFAULT_MAIN_BRANCH_ID,
  InvBranch,
  InvBranchStock,
  InvCategory,
  InvImage,
  InvModel,
  InvVariant,
} from '../types';
import { sanitizeBarcodeValue } from './barcode';
import { makeBarcodeDocId, makeBranchStockId, makeSkuDocId } from './inventoryDb';
import { buildModelSearchText, normalizeSku, toFirestoreSafeId } from './search';

function clampInt(value: unknown, min: number, max: number, fallback = min): number {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, Math.trunc(n)));
}

function clampNum(value: unknown, min: number, max: number, fallback = min): number {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, n));
}

function safeIdField(raw: unknown, prefix: string, maxLen = 64): string {
  return toFirestoreSafeId(String(raw ?? ''), prefix).slice(0, maxLen);
}

function safeOptionalId(raw: unknown, maxLen = 64): string {
  const str = String(raw ?? '').trim();
  if (!str) return '';
  return str.replace(/[^a-zA-Z0-9_-]+/g, '_').replace(/^_+|_+$/g, '').slice(0, maxLen);
}

export function sanitizeBranchForCreate(
  br: InvBranch,
  ownerId: string
): Omit<InvBranch, 'deletedAtMs'> & { deletedAtMs?: number } {
  const id = safeIdField(br.id, 'branch');
  const status = br.status === 'trashed' ? 'trashed' : 'active';
  const out: Omit<InvBranch, 'deletedAtMs'> & { deletedAtMs?: number } = {
    id,
    ownerId,
    code: String(br.code || 'MAIN').trim().slice(0, 24) || 'MAIN',
    name: String(br.name || 'Main Branch').trim().slice(0, 80) || 'Main Branch',
    nameAr: String(br.nameAr || 'الفرع الرئيسي').trim().slice(0, 80) || 'الفرع الرئيسي',
    address: String(br.address || '').trim().slice(0, 200),
    phone: String(br.phone || '').trim().slice(0, 40),
    isDefault: Boolean(br.isDefault),
    sortOrder: clampInt(br.sortOrder, 0, 10000, 0),
    status,
  };
  if (status === 'trashed' && typeof br.deletedAtMs === 'number' && Number.isFinite(br.deletedAtMs) && br.deletedAtMs >= 0) {
    out.deletedAtMs = Math.trunc(br.deletedAtMs);
  }
  return out;
}

export function sanitizeBranchForUpdate(br: InvBranch) {
  return {
    code: String(br.code || 'MAIN').trim().slice(0, 24) || 'MAIN',
    name: String(br.name || 'Main Branch').trim().slice(0, 80) || 'Main Branch',
    nameAr: String(br.nameAr || 'الفرع الرئيسي').trim().slice(0, 80) || 'الفرع الرئيسي',
    address: String(br.address || '').trim().slice(0, 200),
    phone: String(br.phone || '').trim().slice(0, 40),
    sortOrder: clampInt(br.sortOrder, 0, 10000, 0),
  };
}

export function sanitizeBranchStockForCreate(bs: InvBranchStock, ownerId: string): InvBranchStock {
  const branchId = safeOptionalId(bs.branchId, 56) || DEFAULT_MAIN_BRANCH_ID;
  const variantId = safeIdField(bs.variantId, 'var', 60);
  const modelId = safeIdField(bs.modelId, 'mod', 64);
  const id = makeBranchStockId(branchId, variantId);
  return {
    id,
    ownerId,
    branchId,
    variantId,
    modelId,
    qty: clampInt(bs.qty, 0, 1_000_000, 0),
    lowStockThreshold: clampInt(bs.lowStockThreshold, 0, 100_000, 0),
    lastMovementId: String(bs.lastMovementId || '').trim().slice(0, 96),
  };
}

export function sanitizeBranchStockForUpdate(bs: InvBranchStock) {
  return {
    qty: clampInt(bs.qty, 0, 1_000_000, 0),
    lowStockThreshold: clampInt(bs.lowStockThreshold, 0, 100_000, 0),
    lastMovementId: String(bs.lastMovementId || '').trim().slice(0, 96),
  };
}

export function sanitizeCategoryForCreate(
  cat: InvCategory,
  ownerId: string
): Omit<InvCategory, 'deletedAtMs'> & { deletedAtMs?: number } {
  const id = safeIdField(cat.id, 'cat');
  const status = cat.status === 'trashed' ? 'trashed' : 'active';
  const out: Omit<InvCategory, 'deletedAtMs'> & { deletedAtMs?: number } = {
    id,
    ownerId,
    name: String(cat.name || 'Category').trim().slice(0, 80) || 'Category',
    nameAr: String(cat.nameAr || cat.name || 'تصنيف').trim().slice(0, 80) || 'تصنيف',
    slug: String(cat.slug || id).trim().slice(0, 80) || id,
    sortOrder: clampInt(cat.sortOrder, 0, 10000, 0),
    isDefault: Boolean(cat.isDefault),
    status,
  };
  if (status === 'trashed' && typeof cat.deletedAtMs === 'number' && Number.isFinite(cat.deletedAtMs) && cat.deletedAtMs >= 0) {
    out.deletedAtMs = Math.trunc(cat.deletedAtMs);
  }
  return out;
}

export function sanitizeCategoryForUpdate(cat: InvCategory) {
  return {
    name: String(cat.name || 'Category').trim().slice(0, 80) || 'Category',
    nameAr: String(cat.nameAr || cat.name || 'تصنيف').trim().slice(0, 80) || 'تصنيف',
    slug: String(cat.slug || cat.id).trim().slice(0, 80) || 'category',
    sortOrder: clampInt(cat.sortOrder, 0, 10000, 0),
  };
}

export function sanitizeImageForCreate(img: InvImage, ownerId: string): InvImage | null {
  const dataUrl = String(img.dataUrl || '').trim();
  if (!dataUrl || dataUrl.length > 200_000) return null;
  return {
    id: safeIdField(img.id, 'img'),
    ownerId,
    dataUrl,
    kind: img.kind === 'variant' ? 'variant' : 'model',
  };
}

export function sanitizeModelForCreate(model: InvModel, ownerId: string): InvModel {
  const id = safeIdField(model.id, 'mod');
  const sku = String(model.sku || id).trim().slice(0, 64) || id;
  const skuNormalized = (normalizeSku(model.skuNormalized || sku) || id).slice(0, 64);
  const name = String(model.name || sku).trim().slice(0, 120) || sku;
  const brand = String(model.brand || '').trim().slice(0, 80);
  const categoryId = safeIdField(model.categoryId, 'cat');
  const size = String(model.size || '').trim().slice(0, 40);
  const notes = String(model.notes || '').trim().slice(0, 500);
  const attributesText = String(model.attributesText || '').trim().slice(0, 400);
  const imageId = safeOptionalId(model.imageId, 64);
  const status = model.status === 'trashed' ? 'trashed' : 'active';
  const variantCount = clampInt(model.variantCount, 0, 500, 0);
  const searchText =
    String(model.searchText || '').trim().slice(0, 400) ||
    buildModelSearchText({ sku, name, brand, size, notes });

  const out: InvModel = {
    id,
    ownerId,
    sku,
    skuNormalized,
    name,
    brand,
    categoryId,
    size,
    notes,
    status,
    variantCount,
    searchText,
  };
  if (attributesText) out.attributesText = attributesText;
  if (imageId) out.imageId = imageId;
  if (status === 'trashed' && typeof model.deletedAtMs === 'number' && Number.isFinite(model.deletedAtMs) && model.deletedAtMs >= 0) {
    out.deletedAtMs = Math.trunc(model.deletedAtMs);
  }
  return out;
}

export function sanitizeModelForUpdate(model: InvModel) {
  const sku = String(model.sku || model.id).trim().slice(0, 64) || 'SKU';
  const skuNormalized = (normalizeSku(model.skuNormalized || sku) || 'SKU').slice(0, 64);
  const name = String(model.name || sku).trim().slice(0, 120) || sku;
  const brand = String(model.brand || '').trim().slice(0, 80);
  const categoryId = safeIdField(model.categoryId, 'cat');
  const size = String(model.size || '').trim().slice(0, 40);
  const notes = String(model.notes || '').trim().slice(0, 500);
  const attributesText = String(model.attributesText || '').trim().slice(0, 400);
  const imageId = safeOptionalId(model.imageId, 64);
  const searchText =
    String(model.searchText || '').trim().slice(0, 400) ||
    buildModelSearchText({ sku, name, brand, size, notes });

  return {
    sku,
    skuNormalized,
    name,
    brand,
    categoryId,
    size,
    notes,
    attributesText,
    imageId,
    variantCount: clampInt(model.variantCount, 0, 500, 0),
    searchText,
  };
}

export function sanitizeVariantForCreate(variant: InvVariant, ownerId: string): InvVariant {
  const id = safeIdField(variant.id, 'var');
  const modelId = safeIdField(variant.modelId, 'mod');
  const cleanBarcode =
    sanitizeBarcodeValue(String(variant.barcode || '')).slice(0, 64) ||
    safeIdField(variant.barcode || `MO_${id}`, 'MO', 64);
  const barcode = cleanBarcode.length >= 3 ? cleanBarcode : `${cleanBarcode}000`.slice(0, 64);
  const imageId = safeOptionalId(variant.imageId, 64);
  const status = variant.status === 'trashed' ? 'trashed' : 'active';
  const lastMovementId = String(variant.lastMovementId || '').trim().slice(0, 96);

  const out: InvVariant = {
    id,
    ownerId,
    modelId,
    colorName: String(variant.colorName || 'افتراضي').trim().slice(0, 60) || 'افتراضي',
    qty: clampInt(variant.qty, 0, 1_000_000, 0),
    price: clampNum(variant.price, 0, 10_000_000, 0),
    barcode,
    lowStockThreshold: clampInt(variant.lowStockThreshold, 0, 100_000, 0),
    status,
    lastMovementId,
    sku: String(variant.sku || modelId).trim().slice(0, 64) || modelId,
    modelName: String(variant.modelName || variant.sku || 'Model').trim().slice(0, 120) || 'Model',
    brand: String(variant.brand || '').trim().slice(0, 80),
    categoryId: safeIdField(variant.categoryId, 'cat'),
    size: String(variant.size || '').trim().slice(0, 40),
  };
  if (imageId) out.imageId = imageId;
  if (status === 'trashed' && typeof variant.deletedAtMs === 'number' && Number.isFinite(variant.deletedAtMs) && variant.deletedAtMs >= 0) {
    out.deletedAtMs = Math.trunc(variant.deletedAtMs);
  }
  return out;
}

export function sanitizeVariantForMetaUpdate(variant: InvVariant) {
  return {
    colorName: String(variant.colorName || 'افتراضي').trim().slice(0, 60) || 'افتراضي',
    price: clampNum(variant.price, 0, 10_000_000, 0),
    lowStockThreshold: clampInt(variant.lowStockThreshold, 0, 100_000, 0),
    imageId: safeOptionalId(variant.imageId, 64),
    sku: String(variant.sku || variant.modelId).trim().slice(0, 64) || 'SKU',
    modelName: String(variant.modelName || variant.sku || 'Model').trim().slice(0, 120) || 'Model',
    brand: String(variant.brand || '').trim().slice(0, 80),
    categoryId: safeIdField(variant.categoryId, 'cat'),
    size: String(variant.size || '').trim().slice(0, 40),
  };
}

export function sanitizeVariantForQtyUpdate(variant: InvVariant) {
  return {
    qty: clampInt(variant.qty, 0, 1_000_000, 0),
    lastMovementId: String(variant.lastMovementId || '').trim().slice(0, 96),
  };
}

export function buildSkuEntryForCreate(model: InvModel, ownerId: string) {
  const cleanModel = sanitizeModelForCreate(model, ownerId);
  const skuDocId = makeSkuDocId(ownerId, cleanModel.skuNormalized);
  return {
    docId: skuDocId,
    data: {
      id: skuDocId,
      skuNormalized: cleanModel.skuNormalized,
      ownerId,
      modelId: cleanModel.id,
    },
  };
}

export function buildBarcodeEntryForCreate(variant: InvVariant, ownerId: string) {
  const cleanVariant = sanitizeVariantForCreate(variant, ownerId);
  const barcodeDocId = makeBarcodeDocId(ownerId, cleanVariant.barcode);
  return {
    docId: barcodeDocId,
    data: {
      barcode: cleanVariant.barcode,
      ownerId,
      variantId: cleanVariant.id,
      modelId: cleanVariant.modelId,
    },
  };
}
