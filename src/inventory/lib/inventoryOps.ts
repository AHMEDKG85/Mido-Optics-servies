import {
  doc,
  getDoc,
  getDocs,
  query,
  runTransaction,
  serverTimestamp,
  setDoc,
  updateDoc,
  deleteDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from '../../lib/firebase';
import {
  CreateModelWithVariantsInput,
  DEFAULT_INVENTORY_CATEGORIES,
  InvBackupRecord,
  InvCategory,
  InvCountItem,
  InvCountSession,
  InvImage,
  InvModel,
  InvMovement,
  InvMovementType,
  InvPurchase,
  InvPurchaseLine,
  InvSaleLine,
  InvSaleLink,
  InvSettings,
  InvSource,
  InvVariant,
  StockAdjustmentInput,
  TransferStockInput,
  UpdateModelInput,
} from '../types';
import {
  allocateUniqueBarcodes,
  formatBarcodeFromCounter,
  sanitizeBarcodeValue,
} from './barcode';
import {
  generateInvId,
  INV_COLLECTIONS,
  invCol,
  invCountItemDoc,
  invDoc,
  makeBarcodeCounterId,
  makeSkuDocId,
} from './inventoryDb';
import { buildModelSearchText, normalizeSku } from './search';
import {
  buildSaleOutMovementId,
  buildSaleRestoreMovementId,
} from './saleIntegration';
import {
  findActiveVariantByBarcodeOrSku,
  normalizeBarcodeQuery,
} from './barcodeSaleLookup';

export async function ensureDefaultCategoriesInFirestore(
  ownerId: string,
  existingCategories: InvCategory[]
): Promise<void> {
  const existingIds = new Set(existingCategories.map((c) => c.id));
  const missing = DEFAULT_INVENTORY_CATEGORIES.filter((c) => !existingIds.has(c.id));
  if (missing.length === 0) return;

  try {
    const batch = writeBatch(db);
    for (const cat of missing) {
      batch.set(invDoc('categories', cat.id), {
        ...cat,
        ownerId,
        status: 'active',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, INV_COLLECTIONS.categories);
  }
}

export async function createModelWithVariantsTx(params: {
  ownerId: string;
  input: CreateModelWithVariantsInput;
  category: InvCategory | undefined;
  source: InvSource;
  existingBarcodes: Set<string>;
}): Promise<{ model: InvModel; variants: InvVariant[]; images: InvImage[]; movements: InvMovement[] }> {
  const { ownerId, input, category, source, existingBarcodes } = params;
  const sku = input.sku.trim();
  const skuNormalized = normalizeSku(sku);
  if (!skuNormalized) throw new Error('SKU مطلوب');
  if (!input.name.trim()) throw new Error('اسم الموديل مطلوب');
  if (input.variants.length === 0) throw new Error('يجب إضافة لون واحد على الأقل');

  const modelId = generateInvId('mod');
  const skuDocId = makeSkuDocId(ownerId, skuNormalized);
  const counterId = makeBarcodeCounterId(ownerId);
  const modelImageId = input.imageDataUrl ? generateInvId('img') : '';

  const nowMs = Date.now();
  const variantIds = input.variants.map(() => generateInvId('var'));
  const variantImageIds = input.variants.map((v) =>
    v.imageDataUrl ? generateInvId('img') : ''
  );

  let createdModel!: InvModel;
  const createdVariants: InvVariant[] = [];
  const createdImages: InvImage[] = [];
  const createdMovements: InvMovement[] = [];

  try {
    await runTransaction(db, async (tx) => {
      const skuRef = invDoc('skus', skuDocId);
      const skuSnap = await tx.get(skuRef);
      if (skuSnap.exists()) {
        throw new Error(`SKU موجود بالفعل: ${sku}`);
      }

      const counterRef = invDoc('counters', counterId);
      const counterSnap = await tx.get(counterRef);
      const startCounter = counterSnap.exists()
        ? Math.max(1, Number(counterSnap.data().next) || 1)
        : 1;

      const requestedCodes = input.variants.map((v) => v.barcode);
      // Also check requested barcodes against Firestore inv_barcodes
      for (const reqCode of requestedCodes) {
        const clean = reqCode ? sanitizeBarcodeValue(reqCode) : '';
        if (clean) {
          const bSnap = await tx.get(invDoc('barcodes', clean));
          if (bSnap.exists()) {
            throw new Error(`الباركود مسجل مسبقاً: ${clean}`);
          }
        }
      }

      const { codes, nextCounter } = allocateUniqueBarcodes({
        count: input.variants.length,
        existingBarcodes,
        startCounter,
        requestedCodes,
      });

      // Verify generated barcodes do not exist in Firestore either
      for (let i = 0; i < codes.length; i++) {
        let candidate = codes[i];
        let probe = await tx.get(invDoc('barcodes', candidate));
        let guard = 0;
        let cursor = nextCounter;
        while (probe.exists() && guard < 25) {
          candidate = formatBarcodeFromCounter(cursor);
          cursor += 1;
          guard += 1;
          probe = await tx.get(invDoc('barcodes', candidate));
        }
        if (probe.exists()) {
          throw new Error('تعذر توليد باركود فريد، حاول مرة أخرى');
        }
        codes[i] = candidate;
      }

      const finalCounter = Math.max(nextCounter, startCounter + input.variants.length);
      if (counterSnap.exists()) {
        tx.update(counterRef, {
          next: finalCounter,
          updatedAt: serverTimestamp(),
        });
      } else {
        tx.set(counterRef, {
          id: counterId,
          ownerId,
          next: finalCounter,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }

      tx.set(skuRef, {
        id: skuDocId,
        skuNormalized,
        ownerId,
        modelId,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });

      if (modelImageId && input.imageDataUrl) {
        const img: InvImage = {
          id: modelImageId,
          ownerId,
          dataUrl: input.imageDataUrl,
          kind: 'model',
        };
        createdImages.push(img);
        tx.set(invDoc('images', modelImageId), {
          ...img,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }

      const searchText = buildModelSearchText({
        sku,
        name: input.name,
        brand: input.brand,
        size: input.size,
        categoryName: category?.name,
        categoryNameAr: category?.nameAr,
        notes: input.notes,
      });

      createdModel = {
        id: modelId,
        ownerId,
        sku,
        skuNormalized,
        name: input.name.trim().slice(0, 120),
        brand: input.brand.trim().slice(0, 80),
        categoryId: input.categoryId,
        size: input.size.trim().slice(0, 40),
        notes: input.notes.trim().slice(0, 500),
        ...(input.attributesText?.trim()
          ? { attributesText: input.attributesText.trim().slice(0, 400) }
          : {}),
        ...(modelImageId ? { imageId: modelImageId } : {}),
        status: 'active',
        variantCount: input.variants.length,
        searchText,
      };

      tx.set(invDoc('models', modelId), {
        ...createdModel,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });

      input.variants.forEach((vInput, idx) => {
        const variantId = variantIds[idx];
        const barcode = codes[idx];
        const vImageId = variantImageIds[idx];
        const qty = Math.max(0, Math.trunc(Number(vInput.qty) || 0));
        const price = Math.max(0, Number(vInput.price) || 0);
        const lowStockThreshold = Math.max(0, Math.trunc(Number(vInput.lowStockThreshold) || 0));
        const movId = generateInvId('mov');

        if (vImageId && vInput.imageDataUrl) {
          const vImg: InvImage = {
            id: vImageId,
            ownerId,
            dataUrl: vInput.imageDataUrl,
            kind: 'variant',
          };
          createdImages.push(vImg);
          tx.set(invDoc('images', vImageId), {
            ...vImg,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
        }

        const variantObj: InvVariant = {
          id: variantId,
          ownerId,
          modelId,
          colorName: vInput.colorName.trim().slice(0, 60),
          qty,
          price,
          barcode,
          lowStockThreshold,
          ...(vImageId ? { imageId: vImageId } : {}),
          status: 'active',
          lastMovementId: qty > 0 ? movId : '',
          sku,
          modelName: createdModel.name,
          brand: createdModel.brand,
          categoryId: createdModel.categoryId,
          size: createdModel.size,
        };
        createdVariants.push(variantObj);

        tx.set(invDoc('variants', variantId), {
          ...variantObj,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });

        tx.set(invDoc('barcodes', barcode), {
          barcode,
          ownerId,
          variantId,
          modelId,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });

        if (qty > 0) {
          const mov: InvMovement = {
            id: movId,
            ownerId,
            type: 'opening',
            variantId,
            modelId,
            modelName: createdModel.name,
            colorName: variantObj.colorName,
            sku,
            barcode,
            qtyBefore: 0,
            qtyAfter: qty,
            delta: qty,
            reason: 'رصيد افتتاحي عند إضافة المنتج',
            source,
            refType: 'manual',
            refId: modelId,
            createdAtMs: nowMs + idx,
          };
          createdMovements.push(mov);
          tx.set(invDoc('movements', movId), {
            ...mov,
            createdAt: serverTimestamp(),
          });
        }
      });
    });

    return {
      model: createdModel,
      variants: createdVariants,
      images: createdImages,
      movements: createdMovements,
    };
  } catch (error) {
    if (error instanceof Error && (error.message.includes('SKU') || error.message.includes('الباركود'))) {
      throw error;
    }
    handleFirestoreError(error, OperationType.WRITE, INV_COLLECTIONS.models);
  }
}

export async function adjustVariantStockTx(params: {
  ownerId: string;
  input: StockAdjustmentInput;
}): Promise<InvMovement> {
  const { ownerId, input } = params;
  const opId = (input.operationId || generateInvId('mov')).slice(0, 96);
  let createdMovement!: InvMovement;

  try {
    await runTransaction(db, async (tx) => {
      const movRef = invDoc('movements', opId);
      const movSnap = await tx.get(movRef);
      if (movSnap.exists()) {
        createdMovement = movSnap.data() as InvMovement;
        return;
      }

      const varRef = invDoc('variants', input.variantId);
      const varSnap = await tx.get(varRef);
      if (!varSnap.exists()) {
        throw new Error('الصنف غير موجود');
      }
      const v = varSnap.data() as InvVariant;
      const qtyBefore = Math.max(0, Math.trunc(v.qty));
      const amount = Math.max(0, Math.trunc(Number(input.quantity) || 0));

      let qtyAfter = qtyBefore;
      let movType: InvMovementType = 'adjust';

      switch (input.operation) {
        case 'add':
          qtyAfter = qtyBefore + amount;
          movType = 'add';
          break;
        case 'deduct':
          qtyAfter = qtyBefore - amount;
          movType = 'deduct';
          break;
        case 'damaged':
          qtyAfter = qtyBefore - amount;
          movType = 'damaged';
          break;
        case 'missing':
          qtyAfter = qtyBefore - amount;
          movType = 'missing';
          break;
        case 'adjust':
          qtyAfter = amount;
          movType = 'adjust';
          break;
      }

      if (qtyAfter < 0) {
        throw new Error(`لا يمكن أن يصبح المخزون سالباً (المتوفر: ${qtyBefore})`);
      }

      const delta = qtyAfter - qtyBefore;
      if (delta === 0) {
        throw new Error('الكمية الجديدة مطابقة للكمية الحالية');
      }

      tx.update(varRef, {
        qty: qtyAfter,
        lastMovementId: opId,
        updatedAt: serverTimestamp(),
      });

      createdMovement = {
        id: opId,
        ownerId,
        type: movType,
        variantId: v.id,
        modelId: v.modelId,
        modelName: v.modelName,
        colorName: v.colorName,
        sku: v.sku,
        barcode: v.barcode,
        qtyBefore,
        qtyAfter,
        delta,
        reason: input.reason.trim().slice(0, 240) || movType,
        source: input.source,
        refType: 'manual',
        refId: opId,
        createdAtMs: Date.now(),
      };

      tx.set(movRef, {
        ...createdMovement,
        createdAt: serverTimestamp(),
      });
    });

    return createdMovement;
  } catch (error) {
    if (error instanceof Error && !error.message.toLowerCase().includes('permission')) {
      throw error;
    }
    handleFirestoreError(error, OperationType.WRITE, INV_COLLECTIONS.variants);
  }
}

export async function transferStockTx(params: {
  ownerId: string;
  input: TransferStockInput;
}): Promise<[InvMovement, InvMovement]> {
  const { ownerId, input } = params;
  const qty = Math.max(1, Math.trunc(Number(input.quantity) || 0));
  if (input.fromVariantId === input.toVariantId) {
    throw new Error('اختر صنفين مختلفين للتحويل');
  }
  const transferRefId = (input.operationId || generateInvId('trf')).slice(0, 80);
  const outMovId = `${transferRefId}_out`.slice(0, 96);
  const inMovId = `${transferRefId}_in`.slice(0, 96);

  let outMov!: InvMovement;
  let inMov!: InvMovement;

  try {
    await runTransaction(db, async (tx) => {
      const fromRef = invDoc('variants', input.fromVariantId);
      const toRef = invDoc('variants', input.toVariantId);
      const outMovRef = invDoc('movements', outMovId);
      const inMovRef = invDoc('movements', inMovId);

      const [fromSnap, toSnap, outExist] = await Promise.all([
        tx.get(fromRef),
        tx.get(toRef),
        tx.get(outMovRef),
      ]);

      if (outExist.exists()) {
        outMov = outExist.data() as InvMovement;
        inMov = outMov;
        return;
      }

      if (!fromSnap.exists() || !toSnap.exists()) {
        throw new Error('أحد الصنفين غير موجود');
      }

      const fromV = fromSnap.data() as InvVariant;
      const toV = toSnap.data() as InvVariant;

      if (fromV.status !== 'active' || toV.status !== 'active') {
        throw new Error('التحويل مسموح بين الأصناف النشطة فقط');
      }

      if (fromV.qty < qty) {
        throw new Error(`الكمية المتوفرة غير كافية في المصدر (${fromV.qty} < ${qty})`);
      }

      const nowMs = Date.now();
      const fromAfter = fromV.qty - qty;
      const toAfter = toV.qty + qty;

      tx.update(fromRef, {
        qty: fromAfter,
        lastMovementId: outMovId,
        updatedAt: serverTimestamp(),
      });
      tx.update(toRef, {
        qty: toAfter,
        lastMovementId: inMovId,
        updatedAt: serverTimestamp(),
      });

      const reason = input.reason.trim().slice(0, 240) || `تحويل مخزون (${fromV.colorName} → ${toV.colorName})`;

      outMov = {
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
        qtyAfter: fromAfter,
        delta: -qty,
        reason,
        source: input.source,
        refType: 'transfer',
        refId: transferRefId,
        transferPeerVariantId: toV.id,
        createdAtMs: nowMs,
      };

      inMov = {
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
        qtyAfter: toAfter,
        delta: qty,
        reason,
        source: input.source,
        refType: 'transfer',
        refId: transferRefId,
        transferPeerVariantId: fromV.id,
        createdAtMs: nowMs + 1,
      };

      tx.set(outMovRef, { ...outMov, createdAt: serverTimestamp() });
      tx.set(inMovRef, { ...inMov, createdAt: serverTimestamp() });
    });

    return [outMov, inMov];
  } catch (error) {
    if (error instanceof Error && !error.message.toLowerCase().includes('permission')) {
      throw error;
    }
    handleFirestoreError(error, OperationType.WRITE, INV_COLLECTIONS.variants);
  }
}

export async function recordPurchaseTx(params: {
  ownerId: string;
  date: string;
  supplier: string;
  note: string;
  lines: Array<{ variantId: string; qty: number }>;
  source: InvSource;
}): Promise<{ purchase: InvPurchase; movements: InvMovement[] }> {
  const { ownerId, date, supplier, note, lines, source } = params;
  const purchaseId = generateInvId('pur');
  const cleanLines = lines.filter((l) => l.qty > 0);
  if (!supplier.trim()) throw new Error('اسم المورد مطلوب');
  if (cleanLines.length === 0) throw new Error('أضف صنفاً واحداً على الأقل');

  let purchase!: InvPurchase;
  const movements: InvMovement[] = [];

  try {
    await runTransaction(db, async (tx) => {
      const snaps = await Promise.all(
        cleanLines.map((l) => tx.get(invDoc('variants', l.variantId)))
      );

      const nowMs = Date.now();
      const purchaseLines: InvPurchaseLine[] = [];

      snaps.forEach((snap, idx) => {
        if (!snap.exists()) {
          throw new Error('أحد الأصناف المحددة غير موجود');
        }
        const v = snap.data() as InvVariant;
        const addQty = Math.max(1, Math.trunc(cleanLines[idx].qty));
        const qtyAfter = v.qty + addQty;
        const movId = `${purchaseId}_m${idx}`.slice(0, 96);

        tx.update(invDoc('variants', v.id), {
          qty: qtyAfter,
          lastMovementId: movId,
          updatedAt: serverTimestamp(),
        });

        purchaseLines.push({
          variantId: v.id,
          modelId: v.modelId,
          modelName: v.modelName,
          colorName: v.colorName,
          barcode: v.barcode,
          qty: addQty,
        });

        const mov: InvMovement = {
          id: movId,
          ownerId,
          type: 'purchase_in',
          variantId: v.id,
          modelId: v.modelId,
          modelName: v.modelName,
          colorName: v.colorName,
          sku: v.sku,
          barcode: v.barcode,
          qtyBefore: v.qty,
          qtyAfter,
          delta: addQty,
          reason: `توريد من المورد: ${supplier.trim()}`,
          source,
          refType: 'purchase',
          refId: purchaseId,
          createdAtMs: nowMs + idx,
        };
        movements.push(mov);
        tx.set(invDoc('movements', movId), {
          ...mov,
          createdAt: serverTimestamp(),
        });
      });

      purchase = {
        id: purchaseId,
        ownerId,
        date: date.slice(0, 40),
        supplier: supplier.trim().slice(0, 120),
        lines: purchaseLines,
        note: note.trim().slice(0, 400),
        createdAtMs: nowMs,
      };

      tx.set(invDoc('purchases', purchaseId), {
        ...purchase,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    });

    return { purchase, movements };
  } catch (error) {
    if (error instanceof Error && !error.message.toLowerCase().includes('permission')) {
      throw error;
    }
    handleFirestoreError(error, OperationType.WRITE, INV_COLLECTIONS.purchases);
  }
}

export async function approveCountSessionTx(params: {
  ownerId: string;
  session: InvCountSession;
  items: InvCountItem[];
  source: InvSource;
}): Promise<InvMovement[]> {
  const { ownerId, session, items, source } = params;
  const movements: InvMovement[] = [];

  try {
    await runTransaction(db, async (tx) => {
      const sessionRef = invDoc('counts', session.id);
      const sessionSnap = await tx.get(sessionRef);
      if (!sessionSnap.exists()) throw new Error('جلسة الجرد غير موجودة');
      const liveSession = sessionSnap.data() as InvCountSession;
      if (liveSession.status !== 'draft') {
        throw new Error('تم اعتماد أو إلغاء جلسة الجرد مسبقاً');
      }

      const varSnaps = await Promise.all(
        items.map((item) => tx.get(invDoc('variants', item.variantId)))
      );

      let totalExpected = 0;
      let totalCounted = 0;
      let totalShortage = 0;
      let totalSurplus = 0;
      const nowMs = Date.now();

      items.forEach((item, idx) => {
        const snap = varSnaps[idx];
        if (!snap.exists()) return;
        const v = snap.data() as InvVariant;
        const qtyBefore = v.qty;
        const qtyAfter = Math.max(0, Math.trunc(item.countedQty));
        const delta = qtyAfter - qtyBefore;

        totalExpected += qtyBefore;
        totalCounted += qtyAfter;
        if (delta < 0) totalShortage += Math.abs(delta);
        if (delta > 0) totalSurplus += delta;

        if (delta !== 0) {
          const movId = `cnt_${session.id}_${v.id}`.slice(0, 96);
          tx.update(invDoc('variants', v.id), {
            qty: qtyAfter,
            lastMovementId: movId,
            updatedAt: serverTimestamp(),
          });

          const mov: InvMovement = {
            id: movId,
            ownerId,
            type: 'count_adjust',
            variantId: v.id,
            modelId: v.modelId,
            modelName: v.modelName,
            colorName: v.colorName,
            sku: v.sku,
            barcode: v.barcode,
            qtyBefore,
            qtyAfter,
            delta,
            reason: `تسوية جرد: ${session.title}`,
            source,
            refType: 'count',
            refId: session.id,
            createdAtMs: nowMs + idx,
          };
          movements.push(mov);
          tx.set(invDoc('movements', movId), {
            ...mov,
            createdAt: serverTimestamp(),
          });
        }
      });

      tx.update(sessionRef, {
        status: 'approved',
        approvedAtMs: nowMs,
        totalExpected,
        totalCounted,
        totalShortage,
        totalSurplus,
        updatedAt: serverTimestamp(),
      });
    });

    return movements;
  } catch (error) {
    if (error instanceof Error && !error.message.toLowerCase().includes('permission')) {
      throw error;
    }
    handleFirestoreError(error, OperationType.WRITE, INV_COLLECTIONS.counts);
  }
}

export async function applySaleDeductionTx(params: {
  customerId: string;
  source: InvSource;
}): Promise<{ status: 'deducted' | 'already_deducted' | 'no_link' | 'shortfall'; message?: string }> {
  const { customerId, source } = params;
  let outcome: 'deducted' | 'already_deducted' | 'no_link' | 'shortfall' = 'no_link';
  let message: string | undefined;

  try {
    await runTransaction(db, async (tx) => {
      const linkRef = invDoc('saleLinks', customerId);
      const linkSnap = await tx.get(linkRef);
      if (!linkSnap.exists()) {
        outcome = 'no_link';
        return;
      }

      const link = linkSnap.data() as InvSaleLink;
      if (link.state === 'deducted') {
        outcome = 'already_deducted';
        return;
      }
      if (link.state === 'cancelled' || !link.lines || link.lines.length === 0) {
        outcome = 'no_link';
        return;
      }

      const varSnaps = await Promise.all(
        link.lines.map((line) => tx.get(invDoc('variants', line.variantId)))
      );
      const movSnaps = await Promise.all(
        link.lines.map((line) =>
          tx.get(invDoc('movements', buildSaleOutMovementId(customerId, line.lineId)))
        )
      );

      // Check stock sufficiency across all lines before any write
      for (let i = 0; i < link.lines.length; i++) {
        if (movSnaps[i].exists()) continue;
        const snap = varSnaps[i];
        const line = link.lines[i];
        if (!snap.exists()) {
          outcome = 'shortfall';
          message = `الصنف (${line.modelName}) غير موجود في المخزون`;
          tx.update(linkRef, {
            state: 'shortfall',
            shortfallNote: message.slice(0, 240),
            updatedAt: serverTimestamp(),
          });
          return;
        }
        const v = snap.data() as InvVariant;
        const need = Math.max(1, Math.trunc(line.qty));
        if (v.qty < need) {
          outcome = 'shortfall';
          message = `الرصيد غير كافٍ للصنف ${v.modelName} (${v.colorName}): المتوفر ${v.qty} والمطلوب ${need}`;
          tx.update(linkRef, {
            state: 'shortfall',
            shortfallNote: message.slice(0, 240),
            updatedAt: serverTimestamp(),
          });
          return;
        }
      }

      const nowMs = Date.now();
      for (let i = 0; i < link.lines.length; i++) {
        const line = link.lines[i];
        const movId = buildSaleOutMovementId(customerId, line.lineId);
        if (movSnaps[i].exists()) continue;

        const v = varSnaps[i].data() as InvVariant;
        const need = Math.max(1, Math.trunc(line.qty));
        const qtyAfter = v.qty - need;

        tx.update(invDoc('variants', v.id), {
          qty: qtyAfter,
          lastMovementId: movId,
          updatedAt: serverTimestamp(),
        });

        const mov: InvMovement = {
          id: movId,
          ownerId: link.ownerId,
          type: 'sale_out',
          variantId: v.id,
          modelId: v.modelId,
          modelName: v.modelName,
          colorName: v.colorName,
          sku: v.sku,
          barcode: v.barcode,
          qtyBefore: v.qty,
          qtyAfter,
          delta: -need,
          reason: `صرف فاتورة بيع #${customerId}`,
          source,
          refType: 'sale',
          refId: customerId,
          createdAtMs: nowMs + i,
        };

        tx.set(invDoc('movements', movId), {
          ...mov,
          createdAt: serverTimestamp(),
        });
      }

      tx.update(linkRef, {
        state: 'deducted',
        deductedAtMs: nowMs,
        shortfallNote: '',
        updatedAt: serverTimestamp(),
      });
      outcome = 'deducted';
    });

    return { status: outcome, message };
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, INV_COLLECTIONS.saleLinks);
  }
}

export async function applySaleRestoreTx(params: {
  customerId: string;
  source: InvSource;
  cancelReason?: string;
}): Promise<{ status: 'restored' | 'cancelled_pending' | 'already_cancelled' | 'no_link' }> {
  const { customerId, source, cancelReason = 'إلغاء فاتورة البيع' } = params;
  let outcome: 'restored' | 'cancelled_pending' | 'already_cancelled' | 'no_link' = 'no_link';

  try {
    await runTransaction(db, async (tx) => {
      const linkRef = invDoc('saleLinks', customerId);
      const linkSnap = await tx.get(linkRef);
      if (!linkSnap.exists()) {
        outcome = 'no_link';
        return;
      }

      const link = linkSnap.data() as InvSaleLink;
      if (link.state === 'cancelled') {
        outcome = 'already_cancelled';
        return;
      }

      const nowMs = Date.now();
      if (link.state !== 'deducted') {
        tx.update(linkRef, {
          state: 'cancelled',
          restoredAtMs: nowMs,
          cancelReason: cancelReason.slice(0, 240),
          updatedAt: serverTimestamp(),
        });
        outcome = 'cancelled_pending';
        return;
      }

      const varSnaps = await Promise.all(
        link.lines.map((line) => tx.get(invDoc('variants', line.variantId)))
      );
      const outSnaps = await Promise.all(
        link.lines.map((line) =>
          tx.get(invDoc('movements', buildSaleOutMovementId(customerId, line.lineId)))
        )
      );
      const inSnaps = await Promise.all(
        link.lines.map((line) =>
          tx.get(invDoc('movements', buildSaleRestoreMovementId(customerId, line.lineId)))
        )
      );

      for (let i = 0; i < link.lines.length; i++) {
        const line = link.lines[i];
        const restoreMovId = buildSaleRestoreMovementId(customerId, line.lineId);
        if (inSnaps[i].exists()) continue;
        if (!outSnaps[i].exists()) continue;
        if (!varSnaps[i].exists()) continue;

        const v = varSnaps[i].data() as InvVariant;
        const restoreQty = Math.max(1, Math.trunc(line.qty));
        const qtyAfter = v.qty + restoreQty;

        tx.update(invDoc('variants', v.id), {
          qty: qtyAfter,
          lastMovementId: restoreMovId,
          updatedAt: serverTimestamp(),
        });

        const mov: InvMovement = {
          id: restoreMovId,
          ownerId: link.ownerId,
          type: 'sale_restore',
          variantId: v.id,
          modelId: v.modelId,
          modelName: v.modelName,
          colorName: v.colorName,
          sku: v.sku,
          barcode: v.barcode,
          qtyBefore: v.qty,
          qtyAfter,
          delta: restoreQty,
          reason: cancelReason.slice(0, 240),
          source,
          refType: 'sale',
          refId: customerId,
          createdAtMs: nowMs + i,
        };
        tx.set(invDoc('movements', restoreMovId), {
          ...mov,
          createdAt: serverTimestamp(),
        });
      }

      tx.update(linkRef, {
        state: 'cancelled',
        restoredAtMs: nowMs,
        cancelReason: cancelReason.slice(0, 240),
        updatedAt: serverTimestamp(),
      });
      outcome = 'restored';
    });

    return { status: outcome };
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, INV_COLLECTIONS.saleLinks);
  }
}

export async function upsertSaleLinkInFirestore(params: {
  ownerId: string;
  customerId: string;
  lines: InvSaleLine[];
}): Promise<void> {
  const { ownerId, customerId, lines } = params;
  const ref = invDoc('saleLinks', customerId);
  try {
    const snap = await getDoc(ref);
    if (snap.exists()) {
      const existing = snap.data() as InvSaleLink;
      if (existing.state === 'pending') {
        await updateDoc(ref, {
          lines,
          updatedAt: serverTimestamp(),
        });
      }
      return;
    }

    if (lines.length === 0) return;

    await setDoc(ref, {
      customerId,
      ownerId,
      lines,
      state: 'pending',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, INV_COLLECTIONS.saleLinks);
  }
}

export async function saveCountItemInFirestore(item: InvCountItem): Promise<void> {
  const ref = invCountItemDoc(item.sessionId, item.variantId);
  try {
    const existing = await getDoc(ref);
    if (existing.exists()) {
      await updateDoc(ref, {
        countedQty: item.countedQty,
        delta: item.delta,
        updatedAtMs: item.updatedAtMs,
        updatedAt: serverTimestamp(),
      });
    } else {
      await setDoc(ref, {
        ...item,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, INV_COLLECTIONS.counts);
  }
}

export async function updateModelInFirestore(params: {
  ownerId: string;
  existingModel: InvModel;
  input: UpdateModelInput;
  category: InvCategory | undefined;
  modelVariants: InvVariant[];
}): Promise<void> {
  const { ownerId, existingModel, input, category, modelVariants } = params;
  const nextSku = input.sku.trim();
  const nextSkuNorm = normalizeSku(nextSku);
  if (!nextSkuNorm) throw new Error('SKU مطلوب');

  try {
    await runTransaction(db, async (tx) => {
      let nextImageId = existingModel.imageId || '';
      if (input.imageDataUrl === null) {
        nextImageId = '';
      } else if (typeof input.imageDataUrl === 'string' && input.imageDataUrl.startsWith('data:')) {
        nextImageId = generateInvId('img');
        tx.set(invDoc('images', nextImageId), {
          id: nextImageId,
          ownerId,
          dataUrl: input.imageDataUrl,
          kind: 'model',
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }

      if (nextSkuNorm !== existingModel.skuNormalized) {
        const oldSkuRef = invDoc('skus', makeSkuDocId(ownerId, existingModel.skuNormalized));
        const newSkuRef = invDoc('skus', makeSkuDocId(ownerId, nextSkuNorm));
        const newSkuSnap = await tx.get(newSkuRef);
        if (newSkuSnap.exists()) {
          throw new Error(`SKU موجود بالفعل: ${nextSku}`);
        }
        tx.delete(oldSkuRef);
        tx.set(newSkuRef, {
          id: makeSkuDocId(ownerId, nextSkuNorm),
          skuNormalized: nextSkuNorm,
          ownerId,
          modelId: existingModel.id,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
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

      tx.update(invDoc('models', existingModel.id), {
        sku: nextSku,
        skuNormalized: nextSkuNorm,
        name: input.name.trim().slice(0, 120),
        brand: input.brand.trim().slice(0, 80),
        categoryId: input.categoryId,
        size: input.size.trim().slice(0, 40),
        notes: input.notes.trim().slice(0, 500),
        attributesText: (input.attributesText || '').trim().slice(0, 400),
        imageId: nextImageId,
        variantCount: modelVariants.length,
        searchText,
        updatedAt: serverTimestamp(),
      });

      for (const v of modelVariants) {
        tx.update(invDoc('variants', v.id), {
          sku: nextSku,
          modelName: input.name.trim().slice(0, 120),
          brand: input.brand.trim().slice(0, 80),
          categoryId: input.categoryId,
          size: input.size.trim().slice(0, 40),
          updatedAt: serverTimestamp(),
        });
      }
    });
  } catch (error) {
    if (error instanceof Error && error.message.includes('SKU')) throw error;
    handleFirestoreError(error, OperationType.WRITE, INV_COLLECTIONS.models);
  }
}

export async function saveBackupMetadataInFirestore(record: InvBackupRecord): Promise<void> {
  try {
    await setDoc(invDoc('backups', record.id), {
      ...record,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, INV_COLLECTIONS.backups);
  }
}

export async function saveInvSettingsInFirestore(settings: InvSettings): Promise<void> {
  const ref = invDoc('settings', settings.ownerId);
  try {
    const existing = await getDoc(ref);
    if (existing.exists()) {
      await updateDoc(ref, {
        defaultLowStockThreshold: settings.defaultLowStockThreshold,
        labelPreset: settings.labelPreset,
        labelWidthMm: settings.labelWidthMm,
        labelHeightMm: settings.labelHeightMm,
        language: settings.language,
        updatedAt: serverTimestamp(),
      });
    } else {
      await setDoc(ref, {
        ...settings,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, INV_COLLECTIONS.settings);
  }
}

export async function permanentlyDeleteVariantInFirestore(variant: InvVariant): Promise<void> {
  try {
    const batch = writeBatch(db);
    batch.delete(invDoc('variants', variant.id));
    batch.delete(invDoc('barcodes', variant.barcode));
    if (variant.imageId) {
      batch.delete(invDoc('images', variant.imageId));
    }
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, INV_COLLECTIONS.variants);
  }
}

export async function permanentlyDeleteCategoryInFirestore(categoryId: string): Promise<void> {
  try {
    await deleteDoc(invDoc('categories', categoryId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, INV_COLLECTIONS.categories);
  }
}

export async function addVariantToModelTx(params: {
  ownerId: string;
  model: InvModel;
  colorName: string;
  qty: number;
  price: number;
  barcode?: string;
  lowStockThreshold: number;
  imageDataUrl?: string;
  source: InvSource;
  existingBarcodes: Set<string>;
}): Promise<{ variant: InvVariant; image?: InvImage; movement?: InvMovement }> {
  const { ownerId, model, colorName, source, existingBarcodes } = params;
  const variantId = generateInvId('var');
  const vImageId = params.imageDataUrl ? generateInvId('img') : '';
  const counterId = makeBarcodeCounterId(ownerId);
  const nowMs = Date.now();
  const qty = Math.max(0, Math.trunc(Number(params.qty) || 0));
  const price = Math.max(0, Number(params.price) || 0);
  const lowStockThreshold = Math.max(0, Math.trunc(Number(params.lowStockThreshold) || 0));

  let createdVariant!: InvVariant;
  let createdImage: InvImage | undefined;
  let createdMovement: InvMovement | undefined;

  try {
    await runTransaction(db, async (tx) => {
      const modRef = invDoc('models', model.id);
      const modSnap = await tx.get(modRef);
      if (!modSnap.exists()) throw new Error('الموديل غير موجود');
      const liveMod = modSnap.data() as InvModel;

      const counterRef = invDoc('counters', counterId);
      const counterSnap = await tx.get(counterRef);
      const startCounter = counterSnap.exists()
        ? Math.max(1, Number(counterSnap.data().next) || 1)
        : 1;

      const cleanReq = params.barcode ? sanitizeBarcodeValue(params.barcode) : '';
      if (cleanReq) {
        const bSnap = await tx.get(invDoc('barcodes', cleanReq));
        if (bSnap.exists()) {
          throw new Error(`الباركود مسجل مسبقاً: ${cleanReq}`);
        }
      }

      const { codes, nextCounter } = allocateUniqueBarcodes({
        count: 1,
        existingBarcodes,
        startCounter,
        requestedCodes: [params.barcode],
      });

      let barcode = codes[0];
      let probe = await tx.get(invDoc('barcodes', barcode));
      let cursor = nextCounter;
      let guard = 0;
      while (probe.exists() && guard < 25) {
        barcode = formatBarcodeFromCounter(cursor);
        cursor += 1;
        guard += 1;
        probe = await tx.get(invDoc('barcodes', barcode));
      }
      if (probe.exists()) {
        throw new Error('تعذر توليد باركود فريد');
      }

      const finalCounter = Math.max(nextCounter, cursor);
      if (counterSnap.exists()) {
        tx.update(counterRef, { next: finalCounter, updatedAt: serverTimestamp() });
      } else {
        tx.set(counterRef, {
          id: counterId,
          ownerId,
          next: finalCounter,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }

      if (vImageId && params.imageDataUrl) {
        createdImage = {
          id: vImageId,
          ownerId,
          dataUrl: params.imageDataUrl,
          kind: 'variant',
        };
        tx.set(invDoc('images', vImageId), {
          ...createdImage,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }

      const movId = generateInvId('mov');
      createdVariant = {
        id: variantId,
        ownerId,
        modelId: liveMod.id,
        colorName: colorName.trim().slice(0, 60),
        qty,
        price,
        barcode,
        lowStockThreshold,
        ...(vImageId ? { imageId: vImageId } : {}),
        status: 'active',
        lastMovementId: qty > 0 ? movId : '',
        sku: liveMod.sku,
        modelName: liveMod.name,
        brand: liveMod.brand,
        categoryId: liveMod.categoryId,
        size: liveMod.size,
      };

      tx.set(invDoc('variants', variantId), {
        ...createdVariant,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });

      tx.set(invDoc('barcodes', barcode), {
        barcode,
        ownerId,
        variantId,
        modelId: liveMod.id,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });

      tx.update(modRef, {
        variantCount: (liveMod.variantCount || 0) + 1,
        updatedAt: serverTimestamp(),
      });

      if (qty > 0) {
        createdMovement = {
          id: movId,
          ownerId,
          type: 'opening',
          variantId,
          modelId: liveMod.id,
          modelName: liveMod.name,
          colorName: createdVariant.colorName,
          sku: liveMod.sku,
          barcode,
          qtyBefore: 0,
          qtyAfter: qty,
          delta: qty,
          reason: 'رصيد افتتاحي للون جديد',
          source,
          refType: 'manual',
          refId: variantId,
          createdAtMs: nowMs,
        };
        tx.set(invDoc('movements', movId), {
          ...createdMovement,
          createdAt: serverTimestamp(),
        });
      }
    });

    return { variant: createdVariant, image: createdImage, movement: createdMovement };
  } catch (error) {
    if (error instanceof Error && error.message.includes('الباركود')) throw error;
    handleFirestoreError(error, OperationType.WRITE, INV_COLLECTIONS.variants);
  }
}

export async function updateVariantInFirestore(params: {
  ownerId: string;
  existingVariant: InvVariant;
  colorName: string;
  price: number;
  lowStockThreshold: number;
  imageDataUrl?: string | null;
}): Promise<void> {
  const { ownerId, existingVariant, colorName, price, lowStockThreshold, imageDataUrl } = params;
  try {
    let nextImageId = existingVariant.imageId || '';
    const batch = writeBatch(db);
    if (imageDataUrl === null) {
      nextImageId = '';
    } else if (typeof imageDataUrl === 'string' && imageDataUrl.startsWith('data:')) {
      nextImageId = generateInvId('img');
      batch.set(invDoc('images', nextImageId), {
        id: nextImageId,
        ownerId,
        dataUrl: imageDataUrl,
        kind: 'variant',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
    batch.update(invDoc('variants', existingVariant.id), {
      colorName: colorName.trim().slice(0, 60),
      price: Math.max(0, Number(price) || 0),
      lowStockThreshold: Math.max(0, Math.trunc(Number(lowStockThreshold) || 0)),
      imageId: nextImageId,
      updatedAt: serverTimestamp(),
    });
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, INV_COLLECTIONS.variants);
  }
}

export async function saveCategoryInFirestore(category: InvCategory): Promise<void> {
  try {
    const ref = invDoc('categories', category.id);
    const snap = await getDoc(ref);
    if (snap.exists()) {
      await updateDoc(ref, {
        name: category.name,
        nameAr: category.nameAr,
        slug: category.slug,
        sortOrder: category.sortOrder,
        status: category.status,
        deletedAtMs: category.deletedAtMs ?? null,
        updatedAt: serverTimestamp(),
      });
    } else {
      await setDoc(ref, {
        ...category,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, INV_COLLECTIONS.categories);
  }
}

export async function moveModelsCategoryInFirestore(params: {
  models: InvModel[];
  variants: InvVariant[];
  targetCategory: InvCategory;
}): Promise<void> {
  try {
    const batch = writeBatch(db);
    for (const m of params.models) {
      const searchText = buildModelSearchText({
        sku: m.sku,
        name: m.name,
        brand: m.brand,
        size: m.size,
        categoryName: params.targetCategory.name,
        categoryNameAr: params.targetCategory.nameAr,
        notes: m.notes,
      });
      batch.update(invDoc('models', m.id), {
        categoryId: params.targetCategory.id,
        searchText,
        updatedAt: serverTimestamp(),
      });
    }
    for (const v of params.variants) {
      batch.update(invDoc('variants', v.id), {
        categoryId: params.targetCategory.id,
        updatedAt: serverTimestamp(),
      });
    }
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, INV_COLLECTIONS.models);
  }
}

export async function setModelTrashStatusInFirestore(params: {
  model: InvModel;
  variants: InvVariant[];
  status: 'active' | 'trashed';
}): Promise<void> {
  const deletedAtMs = params.status === 'trashed' ? Date.now() : null;
  try {
    const batch = writeBatch(db);
    batch.update(invDoc('models', params.model.id), {
      status: params.status,
      deletedAtMs,
      updatedAt: serverTimestamp(),
    });
    for (const v of params.variants) {
      batch.update(invDoc('variants', v.id), {
        status: params.status,
        deletedAtMs,
        updatedAt: serverTimestamp(),
      });
    }
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, INV_COLLECTIONS.models);
  }
}

export async function setVariantTrashStatusInFirestore(params: {
  variant: InvVariant;
  status: 'active' | 'trashed';
}): Promise<void> {
  const deletedAtMs = params.status === 'trashed' ? Date.now() : null;
  try {
    await updateDoc(invDoc('variants', params.variant.id), {
      status: params.status,
      deletedAtMs,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, INV_COLLECTIONS.variants);
  }
}

export async function permanentlyDeleteModelInFirestore(
  ownerId: string,
  model: InvModel,
  variants: InvVariant[]
): Promise<void> {
  try {
    const batch = writeBatch(db);
    batch.delete(invDoc('models', model.id));
    batch.delete(invDoc('skus', makeSkuDocId(ownerId, model.skuNormalized)));
    if (model.imageId) {
      batch.delete(invDoc('images', model.imageId));
    }
    for (const v of variants) {
      batch.delete(invDoc('variants', v.id));
      batch.delete(invDoc('barcodes', v.barcode));
      if (v.imageId) {
        batch.delete(invDoc('images', v.imageId));
      }
    }
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, INV_COLLECTIONS.models);
  }
}

export async function createCountSessionInFirestore(session: InvCountSession): Promise<void> {
  try {
    await setDoc(invDoc('counts', session.id), {
      ...session,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, INV_COLLECTIONS.counts);
  }
}

export async function cancelCountSessionInFirestore(sessionId: string): Promise<void> {
  try {
    await updateDoc(invDoc('counts', sessionId), {
      status: 'cancelled',
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, INV_COLLECTIONS.counts);
  }
}

async function resolveFirestoreVariantImageUrl(variant: InvVariant): Promise<string> {
  try {
    if (variant.imageId) {
      const imgSnap = await getDoc(invDoc('images', variant.imageId));
      if (imgSnap.exists()) {
        const dataUrl = (imgSnap.data() as InvImage).dataUrl;
        if (dataUrl) return dataUrl;
      }
    }
    if (variant.modelId) {
      const modelSnap = await getDoc(invDoc('models', variant.modelId));
      if (modelSnap.exists()) {
        const model = modelSnap.data() as InvModel;
        if (model.imageId) {
          const modelImgSnap = await getDoc(invDoc('images', model.imageId));
          if (modelImgSnap.exists()) {
            return (modelImgSnap.data() as InvImage).dataUrl || '';
          }
        }
      }
    }
  } catch {
    // Ignore image fetch errors so product lookup still succeeds
  }
  return '';
}

export async function lookupActiveVariantByBarcodeInFirestore(params: {
  ownerId: string;
  rawCode: string;
}): Promise<{ variant: InvVariant; imageUrl: string } | null> {
  const clean = normalizeBarcodeQuery(params.rawCode);
  if (!clean || !params.ownerId) return null;

  try {
    if (/^[a-zA-Z0-9_-]{1,128}$/.test(clean)) {
      try {
        const barcodeSnap = await getDoc(invDoc('barcodes', clean));
        if (barcodeSnap.exists()) {
          const data = barcodeSnap.data() as { ownerId?: string; variantId?: string };
          if (data.ownerId === params.ownerId && data.variantId) {
            const varSnap = await getDoc(invDoc('variants', data.variantId));
            if (varSnap.exists()) {
              const variant = varSnap.data() as InvVariant;
              if (variant.status === 'active') {
                const imageUrl = await resolveFirestoreVariantImageUrl(variant);
                return { variant, imageUrl };
              }
            }
          }
        }
      } catch {
        // Ignore direct barcode lookup errors (e.g., doc owned by another user) and fall back to owner query
      }
    }

    const q = query(
      invCol('variants'),
      where('ownerId', '==', params.ownerId),
      where('status', '==', 'active')
    );
    const snap = await getDocs(q);
    const activeVariants = snap.docs.map((d) => d.data() as InvVariant);
    const matched = findActiveVariantByBarcodeOrSku(clean, activeVariants);
    if (!matched) return null;
    const imageUrl = await resolveFirestoreVariantImageUrl(matched);
    return { variant: matched, imageUrl };
  } catch {
    return null;
  }
}

