import {
  CustomerRecord,
  EyeTuple,
  FAMILY_RELATIONSHIP_LABELS,
  FamilyGroup,
  FamilyRelationship,
  InvoiceGlassesItem,
  USAGE_TYPE_LABELS,
  UsageType,
} from '../types/optics';
import {
  clampNumber,
  generateToken,
  sanitizeEyeTuple,
  sanitizeId,
} from './optics';

export function generateFamilyId(): string {
  return `fam_${Date.now()}_${generateToken(4)}`;
}

export function generatePersonId(seedId?: string): string {
  const clean = String(seedId ?? '')
    .trim()
    .replace(/[^a-zA-Z0-9_-]/g, '_');
  if (clean.length >= 1 && clean.length <= 64) {
    return clean;
  }
  return `per_${Date.now()}_${generateToken(4)}`;
}

export function getCustomerPersonId(
  customer: Pick<CustomerRecord, 'id' | 'personId'>
): string {
  const pid = String(customer.personId ?? '').trim();
  return pid || customer.id;
}

export function normalizeFamilyRole(raw: unknown): FamilyRelationship | '' {
  if (
    raw === 'father' ||
    raw === 'mother' ||
    raw === 'brother' ||
    raw === 'sister' ||
    raw === 'son' ||
    raw === 'daughter' ||
    raw === 'spouse' ||
    raw === 'other'
  ) {
    return raw;
  }
  return '';
}

export function formatFamilyRoleLabel(role: FamilyRelationship | '' | undefined): string {
  if (!role) return '';
  return FAMILY_RELATIONSHIP_LABELS[role] || '';
}

export function hasNonEmptyEyeTuple(tuple?: EyeTuple | null): boolean {
  if (!Array.isArray(tuple)) return false;
  return tuple.some((val) => {
    const clean = String(val ?? '').trim();
    return Boolean(clean && clean !== '-');
  });
}

export function hasReadingPrescription(
  customer: Pick<CustomerRecord, 'usageType' | 'readingR' | 'readingL'>
): boolean {
  return (
    customer.usageType === 'distance_reading' ||
    hasNonEmptyEyeTuple(customer.readingR) ||
    hasNonEmptyEyeTuple(customer.readingL)
  );
}

export function sanitizeInvoiceGlassesItems(raw: unknown): InvoiceGlassesItem[] {
  if (!Array.isArray(raw)) return [];
  const items: InvoiceGlassesItem[] = [];
  for (let i = 0; i < raw.length && items.length < 25; i += 1) {
    const entry = raw[i];
    if (!entry || typeof entry !== 'object') continue;
    const obj = entry as Record<string, unknown>;
    const frame = String(obj.frame ?? '').trim().slice(0, 120);
    const lens = String(obj.lens ?? '').trim().slice(0, 120);
    const framePrice = clampNumber(obj.framePrice);
    const lensPrice = clampNumber(obj.lensPrice);
    const qty = Math.max(1, Math.min(99, Math.trunc(clampNumber(obj.qty ?? 1, 1, 99))));
    const rawUsage = obj.usageType;
    const usageType: UsageType =
      rawUsage === 'distance' ||
      rawUsage === 'reading' ||
      rawUsage === 'distance_reading'
        ? rawUsage
        : '';

    if (!frame && !lens && framePrice <= 0 && lensPrice <= 0 && !obj.barcode && !obj.variantId) {
      continue;
    }

    const item: InvoiceGlassesItem = {
      id: sanitizeId(obj.id || `gi_${i + 1}`, 'gi'),
      frame,
      lens,
      framePrice,
      lensPrice,
      qty,
      usageType,
      ...(obj.variantId ? { variantId: String(obj.variantId).trim().slice(0, 128) } : {}),
      ...(obj.barcode ? { barcode: String(obj.barcode).trim().slice(0, 64) } : {}),
      ...(obj.colorName ? { colorName: String(obj.colorName).trim().slice(0, 60) } : {}),
    };
    items.push(item);
  }
  return items;
}

export interface InvoiceGlassesSummary {
  frameSummary: string;
  lensSummary: string;
  framePriceTotal: number;
  lensPriceTotal: number;
  totalPrice: number;
  derivedUsageType: UsageType;
  totalUnits: number;
}

export function summarizeInvoiceGlassesItems(
  items: InvoiceGlassesItem[],
  fallbackUsage: UsageType = ''
): InvoiceGlassesSummary {
  if (!Array.isArray(items) || items.length === 0) {
    return {
      frameSummary: '',
      lensSummary: '',
      framePriceTotal: 0,
      lensPriceTotal: 0,
      totalPrice: 0,
      derivedUsageType: fallbackUsage,
      totalUnits: 0,
    };
  }

  let framePriceTotal = 0;
  let lensPriceTotal = 0;
  let totalUnits = 0;
  const frameLabels: string[] = [];
  const lensLabels: string[] = [];
  const usageSet = new Set<Exclude<UsageType, ''>>();

  for (const item of items) {
    const qty = Math.max(1, Math.trunc(clampNumber(item.qty || 1, 1, 99)));
    totalUnits += qty;
    framePriceTotal += clampNumber(item.framePrice) * qty;
    lensPriceTotal += clampNumber(item.lensPrice) * qty;

    if (item.frame) {
      const colorPart = item.colorName ? ` (${item.colorName})` : '';
      const qtyPart = qty > 1 ? ` ×${qty}` : '';
      const usagePart = item.usageType ? ` [${USAGE_TYPE_LABELS[item.usageType]}]` : '';
      frameLabels.push(`${item.frame}${colorPart}${qtyPart}${usagePart}`);
    }
    if (item.lens) {
      lensLabels.push(item.lens);
    }
    if (item.usageType) {
      usageSet.add(item.usageType);
    }
  }

  let derivedUsageType: UsageType = fallbackUsage;
  if (usageSet.has('distance_reading') || (usageSet.has('distance') && usageSet.has('reading'))) {
    derivedUsageType = 'distance_reading';
  } else if (usageSet.size === 1) {
    derivedUsageType = Array.from(usageSet)[0];
  }

  const roundedFrame = Math.round(framePriceTotal * 100) / 100;
  const roundedLens = Math.round(lensPriceTotal * 100) / 100;

  return {
    frameSummary: frameLabels.join(' + ').slice(0, 120),
    lensSummary: Array.from(new Set(lensLabels)).join(' + ').slice(0, 120),
    framePriceTotal: roundedFrame,
    lensPriceTotal: roundedLens,
    totalPrice: Math.round((roundedFrame + roundedLens) * 100) / 100,
    derivedUsageType,
    totalUnits,
  };
}

export function normalizeFamilyGroup(raw: unknown): FamilyGroup | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  const name = String(obj.name ?? '').trim().slice(0, 120);
  if (!name) return null;

  const createdAtMs =
    typeof obj.createdAtMs === 'number' && Number.isFinite(obj.createdAtMs) && obj.createdAtMs >= 0
      ? Math.trunc(obj.createdAtMs)
      : Date.now();
  const updatedAtMs =
    typeof obj.updatedAtMs === 'number' && Number.isFinite(obj.updatedAtMs) && obj.updatedAtMs >= 0
      ? Math.trunc(obj.updatedAtMs)
      : createdAtMs;

  return {
    id: sanitizeId(obj.id, 'fam'),
    ownerId: obj.ownerId ? String(obj.ownerId).slice(0, 128) : undefined,
    name,
    primaryCustomerId: String(obj.primaryCustomerId ?? '').trim().slice(0, 64),
    primaryCustomerName: String(obj.primaryCustomerName ?? '').trim().slice(0, 120),
    notes: String(obj.notes ?? '').trim().slice(0, 300),
    createdAtMs,
    updatedAtMs,
  };
}

export interface IndividualCustomerProfile {
  personId: string;
  latestRecord: CustomerRecord;
  records: CustomerRecord[];
  invoiceCount: number;
  totalAmount: number;
  paidAmount: number;
  remainingAmount: number;
  familyId: string;
  familyRole: FamilyRelationship | '';
}

export function extractUniqueIndividuals(
  customers: CustomerRecord[]
): IndividualCustomerProfile[] {
  const byPerson = new Map<string, CustomerRecord[]>();

  for (const c of customers) {
    const pid = getCustomerPersonId(c);
    const list = byPerson.get(pid);
    if (list) {
      list.push(c);
    } else {
      byPerson.set(pid, [c]);
    }
  }

  const profiles: IndividualCustomerProfile[] = [];
  for (const [personId, recs] of byPerson.entries()) {
    const sorted = [...recs].sort((a, b) => Date.parse(b.date) - Date.parse(a.date));
    const latest = sorted[0];
    let totalAmount = 0;
    let paidAmount = 0;
    for (const r of sorted) {
      totalAmount += clampNumber(r.total);
      paidAmount += clampNumber(r.paid);
    }
    const roundedTotal = Math.round(totalAmount * 100) / 100;
    const roundedPaid = Math.round(paidAmount * 100) / 100;
    const linkedRecord = sorted.find((r) => Boolean(r.familyId)) || latest;

    profiles.push({
      personId,
      latestRecord: latest,
      records: sorted,
      invoiceCount: sorted.length,
      totalAmount: roundedTotal,
      paidAmount: roundedPaid,
      remainingAmount: Math.round((roundedTotal - roundedPaid) * 100) / 100,
      familyId: linkedRecord.familyId || '',
      familyRole: normalizeFamilyRole(linkedRecord.familyRole),
    });
  }

  return profiles.sort(
    (a, b) => Date.parse(b.latestRecord.date) - Date.parse(a.latestRecord.date)
  );
}

export interface FamilyMemberProfile extends IndividualCustomerProfile {
  isPrimary: boolean;
}

export function getFamilyMembersWithStats(
  family: Pick<FamilyGroup, 'id' | 'primaryCustomerId'>,
  customers: CustomerRecord[]
): FamilyMemberProfile[] {
  const individuals = extractUniqueIndividuals(customers).filter(
    (ind) => ind.familyId === family.id
  );

  return individuals
    .map((ind) => {
      const isPrimary =
        Boolean(family.primaryCustomerId) &&
        (ind.personId === family.primaryCustomerId ||
          ind.records.some((r) => r.id === family.primaryCustomerId));
      return {
        ...ind,
        isPrimary,
      };
    })
    .sort((a, b) => {
      if (a.isPrimary !== b.isPrimary) return a.isPrimary ? -1 : 1;
      return Date.parse(b.latestRecord.date) - Date.parse(a.latestRecord.date);
    });
}

export interface FamilyInvoiceEntry {
  invoice: CustomerRecord;
  personId: string;
  customerName: string;
  customerPhone: string;
  familyRole: FamilyRelationship | '';
  isPrimaryMember: boolean;
  remaining: number;
}

export function getFamilyInvoiceHistory(
  family: Pick<FamilyGroup, 'id' | 'primaryCustomerId'>,
  customers: CustomerRecord[],
  filterPersonId = ''
): FamilyInvoiceEntry[] {
  return customers
    .filter((c) => {
      if (c.familyId !== family.id) return false;
      if (filterPersonId && getCustomerPersonId(c) !== filterPersonId) return false;
      return true;
    })
    .sort((a, b) => Date.parse(b.date) - Date.parse(a.date))
    .map((invoice) => {
      const pid = getCustomerPersonId(invoice);
      const isPrimaryMember =
        Boolean(family.primaryCustomerId) &&
        (pid === family.primaryCustomerId || invoice.id === family.primaryCustomerId);
      return {
        invoice,
        personId: pid,
        customerName: invoice.name,
        customerPhone: invoice.phone,
        familyRole: normalizeFamilyRole(invoice.familyRole),
        isPrimaryMember,
        remaining: Math.round((clampNumber(invoice.total) - clampNumber(invoice.paid)) * 100) / 100,
      };
    });
}

export function summarizeFamilyFinancials(
  family: Pick<FamilyGroup, 'id' | 'primaryCustomerId'>,
  customers: CustomerRecord[]
): {
  memberCount: number;
  invoiceCount: number;
  totalRevenue: number;
  totalPaid: number;
  totalRemaining: number;
} {
  const members = getFamilyMembersWithStats(family, customers);
  const invoices = getFamilyInvoiceHistory(family, customers);
  let totalRevenue = 0;
  let totalPaid = 0;
  for (const entry of invoices) {
    totalRevenue += clampNumber(entry.invoice.total);
    totalPaid += clampNumber(entry.invoice.paid);
  }
  const rRev = Math.round(totalRevenue * 100) / 100;
  const rPaid = Math.round(totalPaid * 100) / 100;
  return {
    memberCount: members.length,
    invoiceCount: invoices.length,
    totalRevenue: rRev,
    totalPaid: rPaid,
    totalRemaining: Math.round((rRev - rPaid) * 100) / 100,
  };
}

export function assignFamilyPrimaryMember(
  family: FamilyGroup,
  member: Pick<CustomerRecord, 'id' | 'personId' | 'name'>,
  nowMs = Date.now()
): FamilyGroup {
  return {
    ...family,
    primaryCustomerId: getCustomerPersonId(member),
    primaryCustomerName: String(member.name || '').trim().slice(0, 120),
    updatedAtMs: nowMs,
  };
}

export function normalizeDualEyeRxInput(params: {
  usageType: UsageType;
  r: unknown;
  l: unknown;
  readingR?: unknown;
  readingL?: unknown;
}): {
  r: EyeTuple;
  l: EyeTuple;
  readingR?: EyeTuple;
  readingL?: EyeTuple;
} {
  const cleanR = sanitizeEyeTuple(params.r);
  const cleanL = sanitizeEyeTuple(params.l);
  const cleanReadR = params.readingR !== undefined ? sanitizeEyeTuple(params.readingR) : undefined;
  const cleanReadL = params.readingL !== undefined ? sanitizeEyeTuple(params.readingL) : undefined;

  const keepReading =
    params.usageType === 'distance_reading' ||
    hasNonEmptyEyeTuple(cleanReadR) ||
    hasNonEmptyEyeTuple(cleanReadL);

  if (!keepReading) {
    return { r: cleanR, l: cleanL };
  }

  return {
    r: cleanR,
    l: cleanL,
    readingR: cleanReadR || ['-', '-', '-'],
    readingL: cleanReadL || ['-', '-', '-'],
  };
}
