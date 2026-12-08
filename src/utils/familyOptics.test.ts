import test from 'node:test';
import assert from 'node:assert/strict';
import {
  assignFamilyPrimaryMember,
  extractUniqueIndividuals,
  formatFamilyRoleLabel,
  getCustomerPersonId,
  getFamilyInvoiceHistory,
  getFamilyMembersWithStats,
  hasReadingPrescription,
  normalizeDualEyeRxInput,
  normalizeFamilyGroup,
  normalizeFamilyRole,
  sanitizeInvoiceGlassesItems,
  summarizeFamilyFinancials,
  summarizeInvoiceGlassesItems,
} from './familyOptics';
import { normalizeCustomerRecord, normalizeUsageType } from './optics';
import type { CustomerRecord, FamilyGroup } from '../types/optics';

test('usageType supports distance, reading, and distance_reading with independent Distance + Reading Rx', () => {
  assert.equal(normalizeUsageType('distance'), 'distance');
  assert.equal(normalizeUsageType('reading'), 'reading');
  assert.equal(normalizeUsageType('distance_reading'), 'distance_reading');
  assert.equal(normalizeUsageType('something_else'), '');

  const dualRx = normalizeDualEyeRxInput({
    usageType: 'distance_reading',
    r: ['-1.50', '-0.50', '90'],
    l: ['-1.75', '-0.25', '85'],
    readingR: ['+0.75', '-0.50', '90'],
    readingL: ['+0.50', '-0.25', '85'],
  });
  assert.deepEqual(dualRx.r, ['-1.50', '-0.50', '90']);
  assert.deepEqual(dualRx.l, ['-1.75', '-0.25', '85']);
  assert.deepEqual(dualRx.readingR, ['+0.75', '-0.50', '90']);
  assert.deepEqual(dualRx.readingL, ['+0.50', '-0.25', '85']);

  const saved = normalizeCustomerRecord({
    id: 'cust_dual_1',
    name: 'سامي عبد الله',
    phone: '01011223344',
    usageType: 'distance_reading',
    r: ['-2.00', '-0.50', '180'],
    l: ['-2.25', '-0.25', '175'],
    readingR: ['+0.50', '-0.50', '180'],
    readingL: ['+0.25', '-0.25', '175'],
  });
  assert.ok(saved);
  assert.equal(saved.usageType, 'distance_reading');
  assert.deepEqual(saved.readingR, ['+0.50', '-0.50', '180']);
  assert.deepEqual(saved.readingL, ['+0.25', '-0.25', '175']);
  assert.equal(hasReadingPrescription(saved), true);
});

test('multi-glasses invoice items support different usage types and calculate totals accurately', () => {
  const sanitized = sanitizeInvoiceGlassesItems([
    {
      id: 'item_1',
      frame: 'Ray-Ban Titanium',
      lens: 'Blue Cut 1.56',
      framePrice: 1200,
      lensPrice: 500,
      qty: 1,
      usageType: 'distance',
      barcode: 'MO00000012',
    },
    {
      id: 'item_2',
      frame: 'TR90 Flexible',
      lens: 'Anti-Reflective Reading',
      framePrice: 600,
      lensPrice: 400,
      qty: 2,
      usageType: 'reading',
    },
  ]);

  assert.equal(sanitized.length, 2);
  const summary = summarizeInvoiceGlassesItems(sanitized);
  assert.equal(summary.framePriceTotal, 1200 * 1 + 600 * 2); // 2400
  assert.equal(summary.lensPriceTotal, 500 * 1 + 400 * 2); // 1300
  assert.equal(summary.totalPrice, 3700);
  assert.equal(summary.totalUnits, 3);
  assert.equal(summary.derivedUsageType, 'distance_reading');
  assert.match(summary.frameSummary, /Ray-Ban Titanium/);
  assert.match(summary.frameSummary, /TR90 Flexible/);
  assert.match(summary.lensSummary, /Blue Cut 1\.56/);
});

test('family linking preserves completely distinct member identities, phones, prescriptions, and invoices', () => {
  const family = normalizeFamilyGroup({
    id: 'fam_mansour',
    name: 'عائلة منصور',
    primaryCustomerId: 'per_father',
    primaryCustomerName: 'منصور إبراهيم',
    createdAtMs: 1000,
    updatedAtMs: 1000,
  });
  assert.ok(family);
  assert.equal(formatFamilyRoleLabel(normalizeFamilyRole('father')), 'أب');
  assert.equal(formatFamilyRoleLabel(normalizeFamilyRole('son')), 'ابن');

  const records: CustomerRecord[] = [
    {
      id: 'inv_father_1',
      personId: 'per_father',
      familyId: 'fam_mansour',
      familyRole: 'father',
      date: '2026-12-01T10:00:00Z',
      name: 'منصور إبراهيم',
      phone: '01011110001',
      frame: 'Tom Ford Gold',
      lens: 'Multifocal',
      total: 3000,
      paid: 2000,
      photo: '',
      r: ['-1.50', '-0.50', '90'],
      l: ['-1.50', '-0.50', '90'],
      readingR: ['+0.50', '-0.50', '90'],
      readingL: ['+0.50', '-0.50', '90'],
      usageType: 'distance_reading',
      status: 2,
      hist: [1000],
      tok: 'tokfather01',
      pickupDate: '',
      delivered: false,
    },
    {
      id: 'inv_father_2',
      personId: 'per_father',
      familyId: 'fam_mansour',
      familyRole: 'father',
      date: '2026-12-05T10:00:00Z',
      name: 'منصور إبراهيم',
      phone: '01011110001',
      frame: 'Carrera Sun',
      lens: 'Polarized',
      total: 1500,
      paid: 1500,
      photo: '',
      r: ['-1.50', '-0.50', '90'],
      l: ['-1.50', '-0.50', '90'],
      usageType: 'distance',
      status: 4,
      hist: [2000],
      tok: 'tokfather02',
      pickupDate: '',
      delivered: true,
    },
    {
      id: 'inv_son_1',
      personId: 'per_son',
      familyId: 'fam_mansour',
      familyRole: 'son',
      date: '2026-12-06T12:00:00Z',
      name: 'يوسف منصور',
      phone: '01299990002',
      frame: 'TR90 Kids',
      lens: 'Blue Cut',
      total: 900,
      paid: 400,
      photo: '',
      r: ['-0.75', '-', '-'],
      l: ['-1.00', '-', '-'],
      usageType: 'distance',
      status: 1,
      hist: [3000],
      tok: 'tokson0001',
      pickupDate: '',
      delivered: false,
    },
  ];

  // Never merge distinct individuals
  const individuals = extractUniqueIndividuals(records);
  assert.equal(individuals.length, 2);

  const members = getFamilyMembersWithStats(family, records);
  assert.equal(members.length, 2);
  // Primary customer sorted first
  assert.equal(members[0].personId, 'per_father');
  assert.equal(members[0].isPrimary, true);
  assert.equal(members[0].invoiceCount, 2);
  assert.equal(members[0].totalAmount, 4500);
  assert.equal(members[0].paidAmount, 3500);
  assert.equal(members[0].remainingAmount, 1000);
  assert.equal(members[0].latestRecord.phone, '01011110001');

  assert.equal(members[1].personId, 'per_son');
  assert.equal(members[1].isPrimary, false);
  assert.equal(members[1].invoiceCount, 1);
  assert.equal(members[1].latestRecord.phone, '01299990002');
  assert.deepEqual(members[1].latestRecord.r, ['-0.75', '-', '-']);

  // Family Invoice History preserves individual customer name on every invoice
  const allHistory = getFamilyInvoiceHistory(family, records);
  assert.equal(allHistory.length, 3);
  assert.equal(allHistory[0].customerName, 'يوسف منصور');
  assert.equal(allHistory[0].familyRole, 'son');
  assert.equal(allHistory[1].customerName, 'منصور إبراهيم');
  assert.equal(allHistory[1].isPrimaryMember, true);

  // Per-member invoice filtering works accurately
  const sonHistory = getFamilyInvoiceHistory(family, records, 'per_son');
  assert.equal(sonHistory.length, 1);
  assert.equal(sonHistory[0].invoice.id, 'inv_son_1');

  // Family totals aggregate across members cleanly
  const financials = summarizeFamilyFinancials(family, records);
  assert.equal(financials.memberCount, 2);
  assert.equal(financials.invoiceCount, 3);
  assert.equal(financials.totalRevenue, 5400);
  assert.equal(financials.totalPaid, 3900);
  assert.equal(financials.totalRemaining, 1500);

  // Reassign primary customer cleanly
  const reassigned: FamilyGroup = assignFamilyPrimaryMember(family, records[2], 9999);
  assert.equal(reassigned.primaryCustomerId, 'per_son');
  assert.equal(reassigned.primaryCustomerName, 'يوسف منصور');
  assert.equal(getCustomerPersonId({ id: 'legacy_1' }), 'legacy_1');
});
