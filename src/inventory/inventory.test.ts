import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_INVENTORY_CATEGORIES,
  InvCategory,
  InvCountItem,
  InvCountSession,
  InvModel,
  InvMovement,
  InvPurchase,
  InvSaleLink,
  InvVariant,
} from './types';
import {
  buildModelSearchText,
  normalizeSearchText,
  normalizeSku,
  searchInventoryVariants,
} from './lib/search';
import {
  allocateUniqueBarcodes,
  formatBarcodeFromCounter,
  sanitizeBarcodeValue,
} from './lib/barcode';
import { applyCountScan, summarizeCountItems } from './lib/counting';
import {
  computeA4GridLayout,
  expandPrintableLabels,
  getLabelPresetDimensions,
} from './lib/labelPdf';
import { validateExcelImportRows } from './lib/excel';
import { buildInventoryReports } from './lib/reports';
import { buildInventoryBackupPayload, parseInventoryBackupPayload } from './lib/backup';
import {
  buildSaleLinesFromVariantSelection,
  buildSaleOutMovementId,
  buildSaleRestoreMovementId,
  computeSaleDeduction,
  computeSaleRestore,
} from './lib/saleIntegration';
import {
  buildGitHubCatalogTemplateJson,
  extractCategoriesFromTypesTs,
  mapGitHubItemsToImportRows,
  parseCsvInventoryText,
  parseGitHubInventoryText,
  parseGitHubRepoUrl,
  rankGitHubInventoryFiles,
  sanitizeGitHubRelativePath,
} from './lib/githubImport';
import {
  addScannedVariantLine,
  findActiveVariantByBarcodeOrSku,
  normalizeBarcodeQuery,
  removeSelectedLine,
  resolveVariantImageUrl,
  summarizeSelectedProducts,
  updateSelectedLineQty,
} from './lib/barcodeSaleLookup';

function makeDefaultCategories(): InvCategory[] {
  return DEFAULT_INVENTORY_CATEGORIES.map((c) => ({
    ...c,
    ownerId: 'owner_1',
    status: 'active',
  }));
}

function makeFashion205Fixture(): { model: InvModel; variants: InvVariant[] } {
  const model: InvModel = {
    id: 'mdl_fashion205',
    ownerId: 'owner_1',
    sku: 'FASH-205',
    skuNormalized: 'FASH-205',
    name: 'FASHION 205',
    brand: 'MIDO',
    categoryId: 'cat_fashion_metal',
    size: '52-18-140',
    notes: 'إطار طبي أنيق',
    status: 'active',
    variantCount: 3,
    searchText: buildModelSearchText({
      sku: 'FASH-205',
      name: 'FASHION 205',
      brand: 'MIDO',
      size: '52-18-140',
      categoryName: 'Fashion Metal',
      categoryNameAr: 'فاشون معدن',
    }),
  };

  const variants: InvVariant[] = [
    {
      id: 'var_fash205_black',
      ownerId: 'owner_1',
      modelId: model.id,
      colorName: 'Black',
      qty: 10,
      price: 950,
      barcode: 'MO00000001',
      lowStockThreshold: 3,
      status: 'active',
      sku: 'FASH-205',
      modelName: 'FASHION 205',
      brand: 'MIDO',
      categoryId: 'cat_fashion_metal',
      size: '52-18-140',
    },
    {
      id: 'var_fash205_brown',
      ownerId: 'owner_1',
      modelId: model.id,
      colorName: 'Brown',
      qty: 6,
      price: 950,
      barcode: 'MO00000002',
      lowStockThreshold: 3,
      status: 'active',
      sku: 'FASH-205',
      modelName: 'FASHION 205',
      brand: 'MIDO',
      categoryId: 'cat_fashion_metal',
      size: '52-18-140',
    },
    {
      id: 'var_fash205_gold',
      ownerId: 'owner_1',
      modelId: model.id,
      colorName: 'Gold',
      qty: 4,
      price: 990,
      barcode: 'MO00000003',
      lowStockThreshold: 3,
      status: 'active',
      sku: 'FASH-205',
      modelName: 'FASHION 205',
      brand: 'MIDO',
      categoryId: 'cat_fashion_metal',
      size: '52-18-140',
    },
  ];

  return { model, variants };
}

test('default categories match the 6 required optical categories', () => {
  assert.equal(DEFAULT_INVENTORY_CATEGORIES.length, 6);
  assert.deepEqual(
    DEFAULT_INVENTORY_CATEGORIES.map((c) => c.name),
    [
      'Fashion Metal',
      'Fashion Plastic',
      'Fashion Estate',
      'TR',
      "Men's Sunglasses",
      "Women's Sunglasses",
    ]
  );
  assert.deepEqual(
    DEFAULT_INVENTORY_CATEGORIES.map((c) => c.nameAr),
    [
      'فاشون معدن',
      'فاشون بلاستيك',
      'فاشون استيت',
      'TR',
      'شمس رجالي',
      'شمس حريمي',
    ]
  );
});

test('Arabic normalization and unified search across barcode, SKU, model, brand, color, and category', () => {
  assert.equal(normalizeSearchText('إِطَارٌ شَمْسِيّ'), 'اطار شمسي');
  assert.equal(normalizeSearchText('فاشون إستيت'), normalizeSearchText('فاشون استيت'));
  assert.equal(normalizeSku('  fash 205  '), 'FASH-205');

  const categories = makeDefaultCategories();
  const { model, variants } = makeFashion205Fixture();

  const byBarcode = searchInventoryVariants({
    query: 'MO00000002',
    variants,
    models: [model],
    categories,
  });
  assert.equal(byBarcode.length, 1);
  assert.equal(byBarcode[0].variant.colorName, 'Brown');

  const byArabicNotes = searchInventoryVariants({
    query: 'اطار',
    variants,
    models: [model],
    categories,
  });
  assert.equal(byArabicNotes.length, 3);

  const byBrandAndColor = searchInventoryVariants({
    query: 'mido gold',
    variants,
    models: [model],
    categories,
  });
  assert.equal(byBrandAndColor.length, 1);
  assert.equal(byBrandAndColor[0].variant.id, 'var_fash205_gold');
});

test('Code 128 barcode generator formats sequential unique codes and avoids collisions', () => {
  assert.equal(formatBarcodeFromCounter(1), 'MO00000001');
  assert.equal(formatBarcodeFromCounter(42), 'MO00000042');
  assert.equal(sanitizeBarcodeValue(' mo-205 / black '), 'MO-205BLACK');

  const existing = new Set(['MO00000001', 'MO00000002', 'CUSTOM99']);
  const alloc = allocateUniqueBarcodes({
    count: 3,
    existingBarcodes: existing,
    startCounter: 1,
    requestedCodes: ['CUSTOM99', 'CUSTOM100', undefined],
  });

  // First collides with CUSTOM99 so it gets MO00000003; second keeps CUSTOM100; third gets MO00000004
  assert.deepEqual(alloc.codes, ['MO00000003', 'CUSTOM100', 'MO00000004']);
  assert.equal(new Set(alloc.codes).size, 3);
  assert.equal(alloc.nextCounter, 5);
});

test('smart counting increments repeated scans and calculates shortages and surpluses without mutating stock', () => {
  const { variants } = makeFashion205Fixture();
  const black = variants[0]; // qty 10
  const brown = variants[1]; // qty 6

  let map = new Map<string, InvCountItem>();
  map = applyCountScan({
    items: map,
    variant: black,
    sessionId: 'cnt_1',
    ownerId: 'owner_1',
  }).nextMap;
  map = applyCountScan({
    items: map,
    variant: black,
    sessionId: 'cnt_1',
    ownerId: 'owner_1',
  }).nextMap;

  assert.equal(map.get(black.id)?.countedQty, 2);
  assert.equal(map.get(black.id)?.delta, -8);

  map = applyCountScan({
    items: map,
    variant: brown,
    sessionId: 'cnt_1',
    ownerId: 'owner_1',
    setExactCount: 8,
  }).nextMap;

  const summary = summarizeCountItems(Array.from(map.values()));
  assert.equal(summary.totalExpected, 16);
  assert.equal(summary.totalCounted, 10);
  assert.equal(summary.totalShortage, 8);
  assert.equal(summary.totalSurplus, 2);
  assert.equal(summary.itemsWithDiff, 2);
});

test('label PDF layout presets, copy expansion, and A4 grid placement calculations', () => {
  assert.deepEqual(getLabelPresetDimensions('thermal_50x30'), { widthMm: 50, heightMm: 30 });
  assert.deepEqual(getLabelPresetDimensions('thermal_40x20'), { widthMm: 40, heightMm: 20 });

  const expanded = expandPrintableLabels([
    { variantId: 'v1', modelName: 'FASHION 205', colorName: 'Black', barcode: 'MO00000001', sku: 'FASH-205', copies: 3 },
    { variantId: 'v2', modelName: 'FASHION 205', colorName: 'Gold', barcode: 'MO00000003', sku: 'FASH-205', copies: 2 },
  ]);
  assert.equal(expanded.length, 5);

  const a4 = computeA4GridLayout(30, 50, 30);
  assert.equal(a4.cols, 3);
  assert.equal(a4.rows, 8);
  assert.equal(a4.perPage, 24);
  assert.equal(a4.placements.length, 30);
  assert.equal(a4.placements[0].pageIndex, 0);
  assert.equal(a4.placements[24].pageIndex, 1);
});

test('Excel import validator groups multi-color models and flags duplicate SKUs, barcodes, and unknown categories', () => {
  const categories = makeDefaultCategories();
  const { model, variants } = makeFashion205Fixture();

  const validation = validateExcelImportRows({
    existingModels: [model],
    existingVariants: variants,
    categories,
    defaultThreshold: 3,
    rawRows: [
      {
        rowNumber: 2,
        sku: 'NEW-301',
        modelName: 'TR CLASSIC 301',
        brand: 'MIDO',
        category: 'TR',
        size: '54-17-142',
        notes: '',
        colorName: 'Matte Black',
        qty: 8,
        price: 750,
        lowStockThreshold: 2,
        barcode: '',
      },
      {
        rowNumber: 3,
        sku: 'NEW-301',
        modelName: 'TR CLASSIC 301',
        brand: 'MIDO',
        category: 'TR',
        size: '54-17-142',
        notes: '',
        colorName: 'Blue',
        qty: 5,
        price: 750,
        lowStockThreshold: 2,
        barcode: 'NEWBC301',
      },
      {
        rowNumber: 4,
        sku: 'FASH-205', // Duplicate existing SKU
        modelName: 'FASHION 205',
        brand: 'MIDO',
        category: 'Fashion Metal',
        size: '52-18-140',
        notes: '',
        colorName: 'Silver',
        qty: 4,
        price: 900,
        lowStockThreshold: 3,
        barcode: 'MO00000001', // Duplicate existing barcode
      },
      {
        rowNumber: 5,
        sku: 'NEW-302',
        modelName: 'BAD CAT',
        brand: 'MIDO',
        category: 'NonExistentCategory',
        size: '',
        notes: '',
        colorName: 'Red',
        qty: 2,
        price: 500,
        lowStockThreshold: 1,
        barcode: '',
      },
    ],
  });

  assert.equal(validation.validCount, 2);
  assert.equal(validation.errorCount, 2);
  assert.equal(validation.groupedModelsCount, 1);
  assert.equal(validation.rows[0].isValid, true);
  assert.equal(validation.rows[1].isValid, true);
  assert.equal(validation.rows[2].isValid, false);
  assert.ok(validation.rows[2].errors.length >= 2);
  assert.equal(validation.rows[3].isValid, false);
});

test('reports compute totals, net sales, fast/slow movers, shortages, and exclude any purchase cost/profit fields', () => {
  const categories = makeDefaultCategories();
  const { model, variants } = makeFashion205Fixture();
  // Set Gold to low stock (2 <= 3) and add a 0-qty variant for out-of-stock
  variants[2].qty = 2;
  const zeroVariant: InvVariant = {
    ...variants[0],
    id: 'var_fash205_silver',
    colorName: 'Silver',
    qty: 0,
    barcode: 'MO00000004',
  };
  const allVariants = [...variants, zeroVariant];

  const movements: InvMovement[] = [
    {
      id: 'm1',
      ownerId: 'owner_1',
      type: 'purchase_in',
      variantId: variants[0].id,
      modelId: model.id,
      modelName: model.name,
      colorName: 'Black',
      sku: model.sku,
      barcode: variants[0].barcode,
      qtyBefore: 5,
      qtyAfter: 10,
      delta: 5,
      reason: 'توريد',
      source: 'inventory_website',
      refType: 'purchase',
      refId: 'pur_1',
      createdAtMs: 1000,
    },
    {
      id: 'm2',
      ownerId: 'owner_1',
      type: 'sale_out',
      variantId: variants[0].id,
      modelId: model.id,
      modelName: model.name,
      colorName: 'Black',
      sku: model.sku,
      barcode: variants[0].barcode,
      qtyBefore: 12,
      qtyAfter: 10,
      delta: -2,
      reason: 'فاتورة',
      source: 'mido_app',
      refType: 'sale',
      refId: 'cust_1',
      createdAtMs: 2000,
    },
    {
      id: 'm3',
      ownerId: 'owner_1',
      type: 'damaged',
      variantId: variants[1].id,
      modelId: model.id,
      modelName: model.name,
      colorName: 'Brown',
      sku: model.sku,
      barcode: variants[1].barcode,
      qtyBefore: 7,
      qtyAfter: 6,
      delta: -1,
      reason: 'كسر',
      source: 'mido_app',
      refType: 'manual',
      refId: 'op_1',
      createdAtMs: 3000,
    },
  ];

  const purchases: InvPurchase[] = [
    {
      id: 'pur_1',
      ownerId: 'owner_1',
      date: '2026-12-07',
      supplier: 'مورد السلام',
      lines: [
        {
          variantId: variants[0].id,
          modelId: model.id,
          modelName: model.name,
          colorName: 'Black',
          barcode: variants[0].barcode,
          qty: 5,
        },
      ],
      note: '',
      createdAtMs: 1000,
    },
  ];

  const counts: InvCountSession[] = [
    {
      id: 'cnt_1',
      ownerId: 'owner_1',
      title: 'جرد شهري',
      status: 'approved',
      startedAtMs: 4000,
      approvedAtMs: 4500,
      totalExpected: 10,
      totalCounted: 9,
      totalShortage: 1,
      totalSurplus: 0,
      note: '',
    },
  ];

  const report = buildInventoryReports({
    categories,
    models: [model],
    variants: allVariants,
    movements,
    purchases,
    counts,
    filter: {},
  });

  assert.equal(report.totalModels, 1);
  assert.equal(report.totalVariants, 4);
  assert.equal(report.totalQty, 18); // 10 + 6 + 2 + 0
  assert.equal(report.totalSoldQty, 2);
  assert.equal(report.totalPurchasedQty, 5);
  assert.equal(report.outOfStockVariants.length, 1);
  assert.equal(report.lowStockVariants.length, 1);
  assert.equal(report.shortages.damagedUnits, 1);
  assert.equal(report.shortages.countSessionShortageUnits, 1);

  const reportJson = JSON.stringify(report).toLowerCase();
  assert.equal(reportJson.includes('purchaseprice'), false);
  assert.equal(reportJson.includes('profit'), false);
});

test('backup payload serialization produces consistent hash and parses cleanly', () => {
  const categories = makeDefaultCategories();
  const { model, variants } = makeFashion205Fixture();
  const payload = buildInventoryBackupPayload({
    categories,
    models: [model],
    variants,
    images: [],
    movements: [],
    purchases: [],
    saleLinks: [],
    exportedAtMs: 1700000000000,
  });
  const parsed = parseInventoryBackupPayload(JSON.stringify(payload));
  assert.ok(parsed);
  assert.equal(parsed.hash, payload.hash);
  assert.equal(parsed.models[0].sku, 'FASH-205');
  assert.equal(parseInventoryBackupPayload('{"version":99}'), null);
});

test('invoice sale lifecycle: deduct on delivery once, block negative stock, restore once on cancel, and do not touch stock on customer delete alone', () => {
  const { variants } = makeFashion205Fixture();
  const black = variants[0]; // qty 10
  const customerId = 'cust_1001';

  const lines = buildSaleLinesFromVariantSelection([{ variant: black, qty: 2 }]);
  const pendingLink: InvSaleLink = {
    customerId,
    ownerId: 'owner_1',
    lines,
    state: 'pending',
  };

  // 1) Delivery deducts once
  const firstDeduct = computeSaleDeduction({
    link: pendingLink,
    variants,
    existingMovements: [],
    source: 'mido_app',
    nowMs: 10_000,
  });
  assert.equal(firstDeduct.applied, true);
  assert.equal(firstDeduct.nextLink.state, 'deducted');
  assert.equal(firstDeduct.nextVariants.find((v) => v.id === black.id)?.qty, 8);
  assert.equal(firstDeduct.newMovements.length, 1);
  assert.equal(
    firstDeduct.newMovements[0].id,
    buildSaleOutMovementId(customerId, lines[0].lineId)
  );

  // 2) Duplicate delivery attempt is a strict no-op (never deducts twice)
  const secondDeduct = computeSaleDeduction({
    link: firstDeduct.nextLink,
    variants: firstDeduct.nextVariants,
    existingMovements: firstDeduct.newMovements,
    source: 'mido_app',
    nowMs: 11_000,
  });
  assert.equal(secondDeduct.applied, false);
  assert.equal(secondDeduct.alreadyDone, true);
  assert.equal(secondDeduct.nextVariants.find((v) => v.id === black.id)?.qty, 8);

  // 3) Cancelling the sale restores stock once
  const firstRestore = computeSaleRestore({
    link: firstDeduct.nextLink,
    variants: firstDeduct.nextVariants,
    existingMovements: firstDeduct.newMovements,
    source: 'mido_app',
    cancelReason: 'العميل ألغى الطلب',
    nowMs: 12_000,
  });
  assert.equal(firstRestore.applied, true);
  assert.equal(firstRestore.nextLink.state, 'cancelled');
  assert.equal(firstRestore.nextVariants.find((v) => v.id === black.id)?.qty, 10);
  assert.equal(
    firstRestore.newMovements[0].id,
    buildSaleRestoreMovementId(customerId, lines[0].lineId)
  );

  // 4) Cancelling a second time is a strict no-op (never restores twice)
  const secondRestore = computeSaleRestore({
    link: firstRestore.nextLink,
    variants: firstRestore.nextVariants,
    existingMovements: [...firstDeduct.newMovements, ...firstRestore.newMovements],
    source: 'mido_app',
    nowMs: 13_000,
  });
  assert.equal(secondRestore.applied, false);
  assert.equal(secondRestore.alreadyDone, true);
  assert.equal(secondRestore.nextVariants.find((v) => v.id === black.id)?.qty, 10);

  // 5) Insufficient stock sets shortfall without negative inventory
  const hugeLines = buildSaleLinesFromVariantSelection([{ variant: variants[2], qty: 99 }]); // Gold qty 4
  const shortfallRes = computeSaleDeduction({
    link: {
      customerId: 'cust_1002',
      ownerId: 'owner_1',
      lines: hugeLines,
      state: 'pending',
    },
    variants,
    existingMovements: [],
    source: 'mido_app',
  });
  assert.equal(shortfallRes.applied, false);
  assert.equal(shortfallRes.shortfall, true);
  assert.equal(shortfallRes.nextLink.state, 'shortfall');
  assert.equal(shortfallRes.nextVariants.find((v) => v.id === variants[2].id)?.qty, 4);

  // 6) Unlinked / repair invoice (0 lines) makes zero inventory changes
  const unlinkedRes = computeSaleDeduction({
    link: {
      customerId: 'repair_only',
      ownerId: 'owner_1',
      lines: [],
      state: 'pending',
    },
    variants,
    existingMovements: [],
    source: 'mido_app',
  });
  assert.equal(unlinkedRes.applied, false);
  assert.equal(unlinkedRes.newMovements.length, 0);
});

test('GitHub repository URL validation and SSRF path sanitization accept GitHub repos and reject non-GitHub or traversal inputs', () => {
  const parsed = parseGitHubRepoUrl('https://github.com/AHMEDKG85/Mido-Optics-Glasses.git');
  assert.ok(parsed);
  assert.equal(parsed.owner, 'AHMEDKG85');
  assert.equal(parsed.repo, 'Mido-Optics-Glasses');
  assert.equal(parsed.canonicalGitUrl, 'https://github.com/AHMEDKG85/Mido-Optics-Glasses.git');

  const blobParsed = parseGitHubRepoUrl(
    'https://github.com/AHMEDKG85/Mido-Optics-Glasses/blob/main/data/glasses-catalog.json'
  );
  assert.ok(blobParsed);
  assert.equal(blobParsed.branchHint, 'main');
  assert.equal(blobParsed.filePathHint, 'data/glasses-catalog.json');

  assert.equal(parseGitHubRepoUrl('https://evil.example.com/AHMEDKG85/repo'), null);
  assert.equal(parseGitHubRepoUrl('http://127.0.0.1:3000/test/repo'), null);

  assert.equal(sanitizeGitHubRelativePath('/data/catalog.json'), 'data/catalog.json');
  assert.equal(sanitizeGitHubRelativePath('../../etc/passwd'), null);
  assert.equal(sanitizeGitHubRelativePath('bad\\path.json'), null);
});

test('GitHub catalog ranking, JSON/CSV/backup parsing, and import validation map cleanly into inventory rows', () => {
  const ranked = rankGitHubInventoryFiles([
    'package.json',
    'firebase-blueprint.json',
    'README.md',
    'notes/extra.json',
    'data/glasses-catalog.json',
  ]);
  assert.deepEqual(ranked, ['data/glasses-catalog.json', 'notes/extra.json']);

  const categories = makeDefaultCategories();
  const templateJson = buildGitHubCatalogTemplateJson(categories);
  const parsedTemplate = parseGitHubInventoryText('glasses-catalog.json', templateJson);
  assert.ok(parsedTemplate);
  assert.equal(parsedTemplate.kind, 'catalog');
  assert.equal(parsedTemplate.items.length, 3);
  assert.equal(parsedTemplate.items[0].sku, 'MDO-F205');
  assert.equal(parsedTemplate.items[0].colorName, 'أسود × ذهبي');

  const mapped = mapGitHubItemsToImportRows({
    items: parsedTemplate.items,
    existingModels: [],
    existingVariants: [],
    categories,
    defaultThreshold: 3,
  });
  assert.equal(mapped.validCount, 3);
  assert.equal(mapped.errorCount, 0);
  assert.equal(mapped.groupedModelsCount, 2);

  // CSV parsing with quoted values and Arabic headers
  const csvSample =
    'sku,modelName,brand,category,colorName,qty,price,size\n' +
    'CSV-101,"TR Frame, Sport",MIDO,TR,Matte Blue,7,820,53-18-140\n';
  const csvItems = parseCsvInventoryText(csvSample);
  assert.equal(csvItems.length, 1);
  assert.equal(csvItems[0].modelName, 'TR Frame, Sport');
  assert.equal(csvItems[0].qty, 7);
  assert.equal(csvItems[0].price, 820);

  // Backup v1 JSON payload support
  const { model, variants } = makeFashion205Fixture();
  const backupJson = JSON.stringify({
    version: 1,
    exportedAtMs: 1700000000000,
    hash: 'abc',
    categories,
    models: [model],
    variants,
    images: [],
    movements: [],
    purchases: [],
    saleLinks: [],
  });
  const parsedBackup = parseGitHubInventoryText('backup.json', backupJson);
  assert.ok(parsedBackup);
  assert.equal(parsedBackup.kind, 'backup');
  assert.equal(parsedBackup.items.length, 3);

  // Category extraction from Mido-Optics-Glasses src/inventory/types.ts
  const catsFromTs = extractCategoriesFromTypesTs(`
    export const DEFAULT_INVENTORY_CATEGORIES = [
      { id: 'cat_fashion_metal', name: 'Fashion Metal', nameAr: 'فاشون معدن', slug: 'fashion-metal', sortOrder: 1, isDefault: true },
      { id: 'cat_tr', name: 'TR', nameAr: 'TR', slug: 'tr', sortOrder: 4, isDefault: true },
    ];
  `);
  assert.equal(catsFromTs.length, 2);
  assert.equal(catsFromTs[0].nameAr, 'فاشون معدن');
});

test('barcode scanner lookup resolves product + model image, prevents duplicate accidental scans, supports multi-product totals, and respects stock caps', () => {
  const { model, variants } = makeFashion205Fixture();
  const modelWithImg: InvModel = { ...model, imageId: 'img_model_205' };
  const black: InvVariant = { ...variants[0], imageId: 'img_var_black' }; // qty 10, price 950, MO00000001
  const brown: InvVariant = { ...variants[1] }; // no variant imageId -> falls back to modelWithImg, qty 6, price 950, MO00000002
  const outOfStock: InvVariant = {
    ...variants[2],
    qty: 0,
    barcode: 'MO00000003',
  };
  const trashed: InvVariant = {
    ...variants[0],
    id: 'var_trashed',
    barcode: 'MO00000099',
    status: 'trashed',
  };

  const images = new Map<string, string>([
    ['img_model_205', 'data:image/png;base64,MODELIMG'],
    ['img_var_black', 'data:image/png;base64,BLACKIMG'],
  ]);

  // Arabic numerals and whitespace normalization
  assert.equal(normalizeBarcodeQuery('  mo٠000000١  '), 'MO00000001');

  // Lookup by barcode & SKU & ignore trashed
  const foundBlack = findActiveVariantByBarcodeOrSku('mo00000001', [
    black,
    brown,
    outOfStock,
    trashed,
  ]);
  assert.equal(foundBlack?.id, black.id);
  assert.equal(findActiveVariantByBarcodeOrSku('MO00000099', [black, trashed]), null);
  assert.equal(findActiveVariantByBarcodeOrSku('DOESNOTEXIST', [black, brown]), null);

  // Image resolution: variant image first, model fallback second
  assert.equal(
    resolveVariantImageUrl(black, [modelWithImg], images),
    'data:image/png;base64,BLACKIMG'
  );
  assert.equal(
    resolveVariantImageUrl(brown, [modelWithImg], images),
    'data:image/png;base64,MODELIMG'
  );

  // Add first scanned product
  const add1 = addScannedVariantLine(
    [],
    black,
    resolveVariantImageUrl(black, [modelWithImg], images)
  );
  assert.equal(add1.status, 'added');
  assert.equal(add1.nextLines.length, 1);

  // Duplicate accidental scan of the exact same barcode MUST NOT duplicate or auto-increment qty
  const dupScan = addScannedVariantLine(
    add1.nextLines,
    black,
    resolveVariantImageUrl(black, [modelWithImg], images)
  );
  assert.equal(dupScan.status, 'duplicate');
  assert.equal(dupScan.nextLines.length, 1);
  assert.equal(dupScan.nextLines[0].qty, 1);

  // Out-of-stock product is blocked cleanly
  const oosScan = addScannedVariantLine(add1.nextLines, outOfStock, '');
  assert.equal(oosScan.status, 'out_of_stock');
  assert.equal(oosScan.nextLines.length, 1);

  // Add second distinct product (Brown)
  const add2 = addScannedVariantLine(
    add1.nextLines,
    brown,
    resolveVariantImageUrl(brown, [modelWithImg], images)
  );
  assert.equal(add2.status, 'added');
  assert.equal(add2.nextLines.length, 2);

  // Multi-product automatic total calculation
  const summary2 = summarizeSelectedProducts(add2.nextLines);
  assert.equal(summary2.framePriceTotal, 1900);
  assert.equal(summary2.totalUnits, 2);
  assert.equal(summary2.primaryImageUrl, 'data:image/png;base64,BLACKIMG');
  assert.match(summary2.frameLabel, /FASHION 205 \(Black\)/);
  assert.match(summary2.frameLabel, /FASHION 205 \(Brown\)/);

  // Explicit qty increment + cap at available stock (6 for brown)
  const incBrown = updateSelectedLineQty(add2.nextLines, brown.id, 2);
  assert.equal(summarizeSelectedProducts(incBrown.nextLines).framePriceTotal, 2850);
  const exceedStock = updateSelectedLineQty(incBrown.nextLines, brown.id, 99);
  assert.ok(exceedStock.cappedMessage);
  assert.equal(exceedStock.nextLines.find((l) => l.variant.id === brown.id)?.qty, 2);

  // Remove first product cleanly updates total & primary image
  const afterRemove = removeSelectedLine(incBrown.nextLines, black.id);
  const summaryAfter = summarizeSelectedProducts(afterRemove);
  assert.equal(afterRemove.length, 1);
  assert.equal(summaryAfter.framePriceTotal, 1900);
  assert.equal(summaryAfter.primaryImageUrl, 'data:image/png;base64,MODELIMG');
});
