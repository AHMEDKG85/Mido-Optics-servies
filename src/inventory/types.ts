export type InvLanguage = 'ar' | 'en';
export type InvStatus = 'active' | 'trashed';
export type InvSource = 'inventory_website' | 'mido_app';

export type InvMovementType =
  | 'opening'
  | 'purchase_in'
  | 'add'
  | 'deduct'
  | 'adjust'
  | 'damaged'
  | 'missing'
  | 'transfer_out'
  | 'transfer_in'
  | 'sale_out'
  | 'sale_restore'
  | 'count_adjust'
  | 'restore_backup';

export type InvRefType = 'manual' | 'sale' | 'count' | 'purchase' | 'transfer' | 'backup';

export type InvSaleLinkState = 'pending' | 'deducted' | 'cancelled' | 'shortfall';

export type InvLabelPreset = 'thermal_50x30' | 'thermal_40x20' | 'a4_grid' | 'custom';

export type InvSectionTab =
  | 'dashboard'
  | 'products'
  | 'categories'
  | 'movements'
  | 'counting'
  | 'labels'
  | 'excel'
  | 'github'
  | 'reports'
  | 'trash'
  | 'backup'
  | 'settings';

export interface InvCategory {
  id: string;
  ownerId: string;
  name: string;
  nameAr: string;
  slug: string;
  sortOrder: number;
  isDefault: boolean;
  status: InvStatus;
  deletedAtMs?: number;
}

export interface InvModel {
  id: string;
  ownerId: string;
  sku: string;
  skuNormalized: string;
  name: string;
  brand: string;
  categoryId: string;
  size: string;
  notes: string;
  attributesText?: string;
  imageId?: string;
  status: InvStatus;
  deletedAtMs?: number;
  variantCount: number;
  searchText: string;
}

export interface InvVariant {
  id: string;
  ownerId: string;
  modelId: string;
  colorName: string;
  qty: number;
  price: number;
  barcode: string;
  lowStockThreshold: number;
  imageId?: string;
  status: InvStatus;
  deletedAtMs?: number;
  lastMovementId?: string;
  sku: string;
  modelName: string;
  brand: string;
  categoryId: string;
  size: string;
}

export interface InvImage {
  id: string;
  ownerId: string;
  dataUrl: string;
  kind: 'model' | 'variant';
}

export interface InvMovement {
  id: string;
  ownerId: string;
  type: InvMovementType;
  variantId: string;
  modelId: string;
  modelName: string;
  colorName: string;
  sku: string;
  barcode: string;
  qtyBefore: number;
  qtyAfter: number;
  delta: number;
  reason: string;
  source: InvSource;
  refType: InvRefType;
  refId: string;
  transferPeerVariantId?: string;
  createdAtMs: number;
}

export interface InvSaleLine {
  lineId: string;
  variantId: string;
  modelId: string;
  sku: string;
  modelName: string;
  colorName: string;
  barcode: string;
  qty: number;
  unitPrice: number;
}

export interface InvSaleLink {
  customerId: string;
  ownerId: string;
  lines: InvSaleLine[];
  state: InvSaleLinkState;
  deductedAtMs?: number;
  restoredAtMs?: number;
  cancelReason?: string;
  shortfallNote?: string;
}

export interface InvPurchaseLine {
  variantId: string;
  modelId: string;
  modelName: string;
  colorName: string;
  barcode: string;
  qty: number;
}

export interface InvPurchase {
  id: string;
  ownerId: string;
  date: string;
  supplier: string;
  lines: InvPurchaseLine[];
  note: string;
  createdAtMs: number;
}

export interface InvCountSession {
  id: string;
  ownerId: string;
  title: string;
  status: 'draft' | 'approved' | 'cancelled';
  startedAtMs: number;
  approvedAtMs?: number;
  totalExpected: number;
  totalCounted: number;
  totalShortage: number;
  totalSurplus: number;
  note: string;
}

export interface InvCountItem {
  variantId: string;
  ownerId: string;
  sessionId: string;
  modelId: string;
  sku: string;
  modelName: string;
  colorName: string;
  barcode: string;
  baseQty: number;
  countedQty: number;
  delta: number;
  updatedAtMs: number;
}

export interface InvSettings {
  ownerId: string;
  defaultLowStockThreshold: number;
  labelPreset: InvLabelPreset;
  labelWidthMm: number;
  labelHeightMm: number;
  language: InvLanguage;
}

export interface InvBackupRecord {
  id: string;
  ownerId: string;
  kind: 'manual' | 'auto_daily';
  createdAtMs: number;
  categoriesCount: number;
  modelsCount: number;
  variantsCount: number;
  movementsCount: number;
  totalQty: number;
  hash: string;
  note: string;
  payloadJson?: string;
}

export interface InvBackupPayload {
  version: 1;
  exportedAtMs: number;
  hash: string;
  categories: InvCategory[];
  models: InvModel[];
  variants: InvVariant[];
  images: InvImage[];
  movements: InvMovement[];
  purchases: InvPurchase[];
  saleLinks: InvSaleLink[];
  settings?: InvSettings | null;
}

export interface InvSaleOutboxJob {
  id: string;
  action: 'deduct' | 'restore';
  customerId: string;
  cancelReason?: string;
  source: InvSource;
  queuedAtMs: number;
}

export interface CreateVariantInput {
  colorName: string;
  qty: number;
  price: number;
  barcode?: string;
  lowStockThreshold: number;
  imageDataUrl?: string;
}

export interface CreateModelWithVariantsInput {
  sku: string;
  name: string;
  brand: string;
  categoryId: string;
  size: string;
  notes: string;
  attributesText?: string;
  imageDataUrl?: string;
  variants: CreateVariantInput[];
}

export interface UpdateModelInput {
  id: string;
  sku: string;
  name: string;
  brand: string;
  categoryId: string;
  size: string;
  notes: string;
  attributesText?: string;
  imageDataUrl?: string | null;
}

export interface StockAdjustmentInput {
  variantId: string;
  operation: 'add' | 'deduct' | 'adjust' | 'damaged' | 'missing';
  quantity: number;
  reason: string;
  source: InvSource;
  operationId?: string;
}

export interface TransferStockInput {
  fromVariantId: string;
  toVariantId: string;
  quantity: number;
  reason: string;
  source: InvSource;
  operationId?: string;
}

export const DEFAULT_INVENTORY_CATEGORIES: Array<
  Pick<InvCategory, 'id' | 'name' | 'nameAr' | 'slug' | 'sortOrder' | 'isDefault'>
> = [
  {
    id: 'cat_fashion_metal',
    name: 'Fashion Metal',
    nameAr: 'فاشون معدن',
    slug: 'fashion-metal',
    sortOrder: 1,
    isDefault: true,
  },
  {
    id: 'cat_fashion_plastic',
    name: 'Fashion Plastic',
    nameAr: 'فاشون بلاستيك',
    slug: 'fashion-plastic',
    sortOrder: 2,
    isDefault: true,
  },
  {
    id: 'cat_fashion_estate',
    name: 'Fashion Estate',
    nameAr: 'فاشون إستيت',
    slug: 'fashion-estate',
    sortOrder: 3,
    isDefault: true,
  },
  {
    id: 'cat_tr',
    name: 'TR',
    nameAr: 'TR',
    slug: 'tr',
    sortOrder: 4,
    isDefault: true,
  },
  {
    id: 'cat_mens_sunglasses',
    name: "Men's Sunglasses",
    nameAr: 'نظارات شمس رجالي',
    slug: 'mens-sunglasses',
    sortOrder: 5,
    isDefault: true,
  },
  {
    id: 'cat_womens_sunglasses',
    name: "Women's Sunglasses",
    nameAr: 'نظارات شمس حريمي',
    slug: 'womens-sunglasses',
    sortOrder: 6,
    isDefault: true,
  },
];

export const DEFAULT_INV_SETTINGS: Omit<InvSettings, 'ownerId'> = {
  defaultLowStockThreshold: 3,
  labelPreset: 'thermal_50x30',
  labelWidthMm: 50,
  labelHeightMm: 30,
  language: 'ar',
};
