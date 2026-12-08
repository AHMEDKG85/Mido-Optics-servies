import React, { useEffect, useMemo, useState } from 'react';
import { Calendar, Camera, Check, Glasses, KeyRound, Minus, Package, Phone, Plus, RefreshCw, Tag, Trash2, User, X } from 'lucide-react';
import { CustomerRecord, LensInventorySnapshot, PriceItem, UsageType } from '../types/optics';
import { CustomerInput } from '../hooks/useOpticsStore';
import { InvSaleLine, InvSaleLink, InvVariant } from '../inventory/types';
import { buildSaleLinesFromVariantSelection } from '../inventory/lib/saleIntegration';
import { BarcodeScannerModal } from '../inventory/components/BarcodeScannerModal';
import { compressFramePhotoFile } from '../utils/image';
import {
  deriveTrackingCode,
  generateTrackingPin,
  sanitizeTrackingPin,
} from '../utils/trackingSync';
import {
  calculateAutoTotal,
  calculateRemaining,
  formatArabicDateTime,
} from '../utils/optics';
import { EyeLensStatusBadge } from './EyeLensStatusBadge';

interface CustomerFormModalProps {
  isOpen: boolean;
  editingCustomer: CustomerRecord | null;
  lensInventory: LensInventorySnapshot | null;
  priceItems: PriceItem[];
  inventoryVariants?: InvVariant[];
  inventoryImages?: Map<string, string>;
  existingSaleLink?: InvSaleLink;
  initialInventoryVariant?: InvVariant | null;
  onOpenPriceList?: () => void;
  onClose: () => void;
  onSave: (input: CustomerInput, inventoryLines?: InvSaleLine[]) => void;
  onToast: (msg: string) => void;
}

export const CustomerFormModal: React.FC<CustomerFormModalProps> = ({
  isOpen,
  editingCustomer,
  lensInventory,
  priceItems,
  inventoryVariants = [],
  inventoryImages,
  existingSaleLink,
  initialInventoryVariant,
  onOpenPriceList,
  onClose,
  onSave,
  onToast,
}) => {
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [frame, setFrame] = useState('');
  const [lens, setLens] = useState('');
  const [framePrice, setFramePrice] = useState('');
  const [lensPrice, setLensPrice] = useState('');
  const [total, setTotal] = useState('');
  const [paid, setPaid] = useState('');
  const [photo, setPhoto] = useState('');
  const [rs, setRs] = useState('');
  const [rc, setRc] = useState('');
  const [ra, setRa] = useState('');
  const [ls, setLs] = useState('');
  const [lc, setLc] = useState('');
  const [la, setLa] = useState('');
  const [addPower, setAddPower] = useState('');
  const [ipd, setIpd] = useState('');
  const [birthday, setBirthday] = useState('');
  const [usageType, setUsageType] = useState<UsageType>('');
  const [clockText, setClockText] = useState('');
  const [photoFromPriceList, setPhotoFromPriceList] = useState(false);
  const [trackingPin, setTrackingPin] = useState('');
  const [selectedInvLines, setSelectedInvLines] = useState<Array<{ variant: InvVariant; qty: number }>>([]);
  const [invScannerOpen, setInvScannerOpen] = useState(false);

  useEffect(() => {
    if (!isOpen) return;
    setPhotoFromPriceList(false);
    setInvScannerOpen(false);
    if (existingSaleLink && existingSaleLink.lines.length > 0) {
      const restored = existingSaleLink.lines
        .map((line) => {
          const found = inventoryVariants.find((v) => v.id === line.variantId);
          return found ? { variant: found, qty: line.qty } : null;
        })
        .filter((x): x is { variant: InvVariant; qty: number } => x !== null);
      setSelectedInvLines(restored);
    } else {
      setSelectedInvLines([]);
    }
    if (editingCustomer) {
      setName(editingCustomer.name);
      setPhone(editingCustomer.phone);
      setFrame(editingCustomer.frame);
      setLens(editingCustomer.lens);
      setFramePrice(
        editingCustomer.framePrice && editingCustomer.framePrice > 0
          ? String(editingCustomer.framePrice)
          : ''
      );
      setLensPrice(
        editingCustomer.lensPrice && editingCustomer.lensPrice > 0
          ? String(editingCustomer.lensPrice)
          : ''
      );
      setTotal(String(editingCustomer.total));
      setPaid(String(editingCustomer.paid));
      setPhoto(editingCustomer.photo || '');
      setRs(editingCustomer.r[0] === '-' ? '' : editingCustomer.r[0]);
      setRc(editingCustomer.r[1] === '-' ? '' : editingCustomer.r[1]);
      setRa(editingCustomer.r[2] === '-' ? '' : editingCustomer.r[2]);
      setLs(editingCustomer.l[0] === '-' ? '' : editingCustomer.l[0]);
      setLc(editingCustomer.l[1] === '-' ? '' : editingCustomer.l[1]);
      setLa(editingCustomer.l[2] === '-' ? '' : editingCustomer.l[2]);
      setAddPower(editingCustomer.add || '');
      setIpd(editingCustomer.ipd || '');
      setBirthday(editingCustomer.birthday || '');
      setUsageType(editingCustomer.usageType || '');
      setTrackingPin(sanitizeTrackingPin(editingCustomer.trackingPin) || generateTrackingPin());
      setClockText(formatArabicDateTime(editingCustomer.date));
      return;
    }

    setName('');
    setPhone('');
    if (initialInventoryVariant) {
      const preLabel = `${initialInventoryVariant.modelName} (${initialInventoryVariant.colorName})`.slice(0, 120);
      const prePrice = Number(initialInventoryVariant.price) || 0;
      const prePriceStr = prePrice > 0 ? String(Math.round(prePrice * 100) / 100) : '';
      const preImgUrl =
        initialInventoryVariant.imageId && inventoryImages
          ? inventoryImages.get(initialInventoryVariant.imageId) || ''
          : '';
      setFrame(preLabel);
      setFramePrice(prePriceStr);
      setTotal(prePriceStr);
      setPhoto(preImgUrl);
      setPhotoFromPriceList(Boolean(preImgUrl));
      setSelectedInvLines([{ variant: initialInventoryVariant, qty: 1 }]);
    } else {
      setFrame('');
      setFramePrice('');
      setTotal('');
      setPhoto('');
    }
    setLens('');
    setLensPrice('');
    setPaid('');
    setRs('');
    setRc('');
    setRa('');
    setLs('');
    setLc('');
    setLa('');
    setAddPower('');
    setIpd('');
    setBirthday('');
    setUsageType('');
    setTrackingPin(generateTrackingPin());

    const updateClock = () =>
      setClockText(
        new Date().toLocaleString('ar-EG', { dateStyle: 'full', timeStyle: 'medium' })
      );
    updateClock();
    const timer = window.setInterval(updateClock, 1000);
    return () => window.clearInterval(timer);
  }, [isOpen, editingCustomer, initialInventoryVariant]);

  const framePriceItems = useMemo(
    () => priceItems.filter((item) => item.category === 'frame'),
    [priceItems]
  );
  const lensPriceItems = useMemo(
    () => priceItems.filter((item) => item.category === 'lens'),
    [priceItems]
  );
  const servicePriceItems = useMemo(
    () => priceItems.filter((item) => item.category === 'service'),
    [priceItems]
  );

  if (!isOpen) return null;

  const rest = calculateRemaining(Number(total) || 0, Number(paid) || 0);

  const handlePhotoChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const compressed = await compressFramePhotoFile(file);
      setPhoto(compressed);
      setPhotoFromPriceList(false);
    } catch {
      onToast('تعذر تحميل الصورة');
    } finally {
      e.target.value = '';
    }
  };

  const handleFramePriceChange = (nextFramePrice: string) => {
    setFramePrice(nextFramePrice);
    if (nextFramePrice.trim() === '' && lensPrice.trim() === '') {
      setTotal('');
    } else {
      setTotal(String(calculateAutoTotal(nextFramePrice, lensPrice)));
    }
  };

  const handleLensPriceChange = (nextLensPrice: string) => {
    setLensPrice(nextLensPrice);
    if (framePrice.trim() === '' && nextLensPrice.trim() === '') {
      setTotal('');
    } else {
      setTotal(String(calculateAutoTotal(framePrice, nextLensPrice)));
    }
  };

  const applySavedFrameItem = (picked: PriceItem, showFeedback = true) => {
    const nextPriceStr = String(picked.price);
    setFrame(picked.name);
    setFramePrice(nextPriceStr);
    setTotal(String(calculateAutoTotal(nextPriceStr, lensPrice)));
    if (picked.photo) {
      if (!photo || photoFromPriceList) {
        setPhoto(picked.photo);
        setPhotoFromPriceList(true);
        if (showFeedback) {
          onToast('تم تحديد سعر الشمبر وصورته تلقائياً من قائمة الأسعار');
        }
      } else if (showFeedback) {
        onToast('تم تحديد سعر الشمبر من قائمة الأسعار');
      }
    } else if (photoFromPriceList) {
      setPhoto('');
      setPhotoFromPriceList(false);
    }
  };

  const handlePickFrameFromPriceList = (priceId: string) => {
    const picked = framePriceItems.find((item) => item.id === priceId);
    if (!picked) return;
    applySavedFrameItem(picked, true);
  };

  const handleFrameNameChange = (nextName: string) => {
    setFrame(nextName);
    const normalized = nextName.trim().toLowerCase();
    if (!normalized) return;
    const matched = framePriceItems.find(
      (item) => item.name.trim().toLowerCase() === normalized
    );
    if (matched) {
      if (!framePrice.trim()) {
        setFramePrice(String(matched.price));
        setTotal(String(calculateAutoTotal(String(matched.price), lensPrice)));
      }
      if (matched.photo && (!photo || photoFromPriceList)) {
        setPhoto(matched.photo);
        setPhotoFromPriceList(true);
      }
    }
  };

  const handlePickLensFromPriceList = (priceId: string) => {
    const picked = lensPriceItems.find((item) => item.id === priceId);
    if (!picked) return;
    const nextPriceStr = String(picked.price);
    setLens(picked.name);
    setLensPrice(nextPriceStr);
    setTotal(String(calculateAutoTotal(framePrice, nextPriceStr)));
  };

  const handlePickServiceFromPriceList = (priceId: string) => {
    const picked = servicePriceItems.find((item) => item.id === priceId);
    if (!picked) return;
    const currentLensText = lens.trim();
    const nextLensText = currentLensText
      ? currentLensText.includes(picked.name)
        ? currentLensText
        : `${currentLensText} + ${picked.name}`.slice(0, 120)
      : picked.name;
    const currentLensPriceNum = Math.max(0, Number(lensPrice) || 0);
    const nextLensPriceStr = String(
      Math.round((currentLensPriceNum + picked.price) * 100) / 100
    );
    setLens(nextLensText);
    setLensPrice(nextLensPriceStr);
    setTotal(String(calculateAutoTotal(framePrice, nextLensPriceStr)));
    onToast(`تمت إضافة «${picked.name}» (${picked.price} ج.م)`);
  };

    const applyInventorySelection = (nextLines: Array<{ variant: InvVariant; qty: number }>) => {
    setSelectedInvLines(nextLines);
    if (nextLines.length === 0) return;
    const summaryLabel = nextLines
      .map((s) => `${s.variant.modelName} (${s.variant.colorName})${s.qty > 1 ? ` ×${s.qty}` : ''}`)
      .join(' + ')
      .slice(0, 120);
    const sumPrice = nextLines.reduce((acc, s) => acc + (Number(s.variant.price) || 0) * s.qty, 0);
    setFrame(summaryLabel);
    if (sumPrice > 0) {
      const priceStr = String(Math.round(sumPrice * 100) / 100);
      setFramePrice(priceStr);
      setTotal(String(calculateAutoTotal(priceStr, lensPrice)));
    }
    const firstImgId = nextLines[0]?.variant.imageId;
    const firstImgUrl = firstImgId && inventoryImages ? inventoryImages.get(firstImgId) : undefined;
    if (firstImgUrl && (!photo || photoFromPriceList)) {
      setPhoto(firstImgUrl);
      setPhotoFromPriceList(true);
    }
  };

  const handleAddInventoryVariant = (variantId: string) => {
    if (!variantId) return;
    const v = inventoryVariants.find((item) => item.id === variantId);
    if (!v) return;
    const existing = selectedInvLines.find((s) => s.variant.id === v.id);
    const next = existing
      ? selectedInvLines.map((s) => (s.variant.id === v.id ? { ...s, qty: s.qty + 1 } : s))
      : [...selectedInvLines, { variant: v, qty: 1 }];
    applyInventorySelection(next);
    onToast(`تم ربط الشمبر من المخزون: ${v.modelName} (${v.colorName})`);
  };

  const handleInventoryBarcodeDetected = (code: string) => {
    setInvScannerOpen(false);
    const clean = code.trim().toUpperCase();
    const matched = inventoryVariants.find(
      (v) => v.barcode.toUpperCase() === clean || v.sku.toUpperCase() === clean
    );
    if (!matched) {
      onToast(`لا يوجد شمبر نشط في المخزون بهذا الباركود: ${clean}`);
      return;
    }
    handleAddInventoryVariant(matched.id);
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmedName = name.trim();
    if (!trimmedName) {
      onToast('اكتب اسم العميل أولاً');
      return;
    }

    const saleLines =
      selectedInvLines.length > 0 || existingSaleLink?.state === 'pending'
        ? buildSaleLinesFromVariantSelection(selectedInvLines)
        : undefined;

    onSave(
      {
        id: editingCustomer?.id,
        name: trimmedName,
        phone: phone.trim(),
        frame: frame.trim(),
        lens: lens.trim(),
        framePrice: Math.max(0, Number(framePrice) || 0),
        lensPrice: Math.max(0, Number(lensPrice) || 0),
        total: Math.max(0, Number(total) || 0),
        paid: Math.max(0, Number(paid) || 0),
        photo,
        r: [rs.trim() || '-', rc.trim() || '-', ra.trim() || '-'],
        l: [ls.trim() || '-', lc.trim() || '-', la.trim() || '-'],
        add: addPower.trim(),
        ipd: ipd.trim(),
        birthday: birthday.trim(),
        usageType,
        trackingPin: sanitizeTrackingPin(trackingPin) || generateTrackingPin(),
        pickupDate: editingCustomer?.pickupDate || '',
      },
      saleLines
    );
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="customer-modal-title"
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 backdrop-blur-sm p-3 sm:p-4"
      onClick={onClose}
    >
      <div
        className="w-full max-w-xl max-h-[92vh] overflow-y-auto rounded-3xl bg-white dark:bg-[#15232f] border border-slate-200 dark:border-slate-800 shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Modal Header */}
        <div className="bg-gradient-to-br from-[#e8cf8b] via-[#c9a24b] to-[#a8832f] text-white px-5 py-4 flex items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <Glasses className="w-7 h-7 shrink-0" />
            <div className="min-w-0">
              <h2 id="customer-modal-title" className="text-lg font-extrabold truncate">
                {editingCustomer ? 'تعديل بيانات العميل' : 'إضافة عميل جديد'}
              </h2>
              <p className="text-xs opacity-90 flex items-center gap-1.5 mt-0.5 truncate">
                <Calendar className="w-3.5 h-3.5 shrink-0" />
                <span>{clockText}</span>
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="إغلاق النافذة"
            className="min-h-[38px] min-w-[38px] rounded-xl bg-white/20 hover:bg-white/30 text-white grid place-items-center cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Form Body */}
        <form onSubmit={handleSubmit} className="p-5 space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
            <div className="sm:col-span-2">
              <label
                htmlFor="cust-name"
                className="text-xs font-semibold text-slate-600 dark:text-slate-300 flex items-center gap-1.5 mb-1"
              >
                <User className="w-3.5 h-3.5 text-[#c9a24b]" />
                <span>اسم العميل *</span>
              </label>
              <input
                id="cust-name"
                required
                value={name}
                onChange={(e) => setName(e.target.value)}
                className="w-full min-h-[42px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#0d1722] text-sm focus:outline-none focus:border-[#c9a24b]"
              />
            </div>

            <div className="sm:col-span-2">
              <label
                htmlFor="cust-phone"
                className="text-xs font-semibold text-slate-600 dark:text-slate-300 flex items-center gap-1.5 mb-1"
              >
                <Phone className="w-3.5 h-3.5 text-[#c9a24b]" />
                <span>رقم الهاتف (لواتساب المتابعة)</span>
              </label>
              <input
                id="cust-phone"
                type="tel"
                inputMode="tel"
                dir="ltr"
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                className="w-full min-h-[42px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#0d1722] text-sm text-right font-mono-num focus:outline-none focus:border-[#c9a24b]"
              />
            </div>

            <div className="sm:col-span-2 rounded-2xl border border-[#c9a24b]/45 bg-[#fbf6ea] dark:bg-[#1a2936] p-3 flex flex-wrap items-center justify-between gap-3">
              <div className="space-y-0.5 min-w-0">
                <span className="text-xs font-extrabold text-[#8f6c1e] dark:text-[#e8cf8b] flex items-center gap-1.5">
                  <KeyRound className="w-3.5 h-3.5 shrink-0" />
                  <span>بيانات التتبع وكلمة المرور (PIN)</span>
                </span>
                <p className="text-[11px] text-slate-600 dark:text-slate-300">
                  {editingCustomer ? (
                    <>
                      <span>رمز التتبع: </span>
                      <span dir="ltr" className="font-mono-num font-bold text-[#8f6c1e] dark:text-[#e8cf8b]">
                        {deriveTrackingCode(editingCustomer)}
                      </span>
                    </>
                  ) : (
                    <span>رمز التتبع (MDO-XXXX) وكلمة المرور يُرسلان تلقائياً في الواتساب والفاتورة</span>
                  )}
                </p>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <label htmlFor="cust-tracking-pin" className="text-xs font-bold text-slate-600 dark:text-slate-300">
                  PIN:
                </label>
                <input
                  id="cust-tracking-pin"
                  type="text"
                  dir="ltr"
                  maxLength={12}
                  value={trackingPin}
                  onChange={(e) => setTrackingPin(e.target.value.replace(/[^A-Za-z0-9]/g, '').slice(0, 12))}
                  placeholder="4 أرقام"
                  className="w-24 min-h-[38px] px-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#0d1722] text-center font-mono-num text-sm font-extrabold tracking-widest focus:outline-none focus:border-[#c9a24b]"
                />
                <button
                  type="button"
                  onClick={() => setTrackingPin(generateTrackingPin())}
                  aria-label="توليد كلمة مرور جديدة"
                  title="توليد كلمة مرور جديدة"
                  className="min-h-[38px] px-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#0d1722] hover:border-[#c9a24b] text-xs font-bold text-[#8f6c1e] dark:text-[#e8cf8b] inline-flex items-center gap-1 cursor-pointer"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                  <span>توليد</span>
                </button>
              </div>
            </div>

            <div className="space-y-3">
              <div>
                <label
                  htmlFor="cust-frame"
                  className="text-xs font-semibold text-slate-600 dark:text-slate-300 block mb-1"
                >
                  نوع الشمبر
                </label>
                <input
                  id="cust-frame"
                  list={framePriceItems.length > 0 ? 'saved-frames-datalist' : undefined}
                  value={frame}
                  onChange={(e) => handleFrameNameChange(e.target.value)}
                  className="w-full min-h-[42px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#0d1722] text-sm focus:outline-none focus:border-[#c9a24b]"
                />
                {framePriceItems.length > 0 && (
                  <>
                    <datalist id="saved-frames-datalist">
                      {framePriceItems.map((item) => (
                        <option key={item.id} value={item.name} />
                      ))}
                    </datalist>
                    <select
                      aria-label="اختيار شمبر من قائمة الأسعار"
                      value=""
                      onChange={(e) => handlePickFrameFromPriceList(e.target.value)}
                      className="mt-1.5 w-full min-h-[36px] px-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-[#f3f9fd] dark:bg-[#1b3042] text-xs font-semibold text-[#8f6c1e] dark:text-[#e8cf8b] focus:outline-none focus:border-[#c9a24b]"
                    >
                      <option value="">— اختر شمبر من قائمة الأسعار —</option>
                      {framePriceItems.map((item) => (
                        <option key={item.id} value={item.id}>
                          {item.name} ({item.price} ج.م){item.photo ? ' · بصورة' : ''}
                        </option>
                      ))}
                    </select>
                  </>
                )}
                {inventoryVariants.length > 0 && (
                  <div className="mt-2 rounded-xl border border-[#c9a24b]/50 bg-[#fbf6ea] dark:bg-[#1a2936] p-2.5 space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[11px] font-bold text-[#8f6c1e] dark:text-[#e8cf8b] inline-flex items-center gap-1">
                        <Package className="w-3.5 h-3.5" />
                        <span>ربط شمبر من المخزون (اختياري)</span>
                      </span>
                      {existingSaleLink?.state !== 'deducted' && (
                        <button
                          type="button"
                          onClick={() => setInvScannerOpen(true)}
                          className="text-[11px] font-bold text-[#8f6c1e] dark:text-[#e8cf8b] inline-flex items-center gap-1 cursor-pointer hover:underline"
                        >
                          <Camera className="w-3 h-3" />
                          <span>مسح باركود</span>
                        </button>
                      )}
                    </div>
                    {existingSaleLink?.state === 'deducted' ? (
                      <p className="text-[11px] font-semibold text-emerald-700 dark:text-emerald-400">
                        تم خصم الشمبر المرتبط من المخزون عند التسليم ({existingSaleLink.lines.map((l) => `${l.modelName} ${l.colorName} ×${l.qty}`).join(' · ')})
                      </p>
                    ) : existingSaleLink?.state === 'cancelled' ? (
                      <p className="text-[11px] font-semibold text-slate-500">
                        تم إلغاء ربط المخزون لهذه الفاتورة واسترجاع الكمية.
                      </p>
                    ) : (
                      <>
                        <select
                          aria-label="اختيار شمبر من المخزون"
                          value=""
                          onChange={(e) => handleAddInventoryVariant(e.target.value)}
                          className="w-full min-h-[36px] px-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#0d1722] text-xs font-semibold"
                        >
                          <option value="">— اختر شمبر/لون من المخزون للخصم عند التسليم —</option>
                          {inventoryVariants.map((v) => (
                            <option key={v.id} value={v.id}>
                              {v.modelName} · {v.colorName} ({v.sku} · متوفر {v.qty} · {v.price} ج.م)
                            </option>
                          ))}
                        </select>
                        {selectedInvLines.length > 0 && (
                          <div className="space-y-1">
                            {selectedInvLines.map((sel) => (
                              <div
                                key={sel.variant.id}
                                className="flex items-center justify-between gap-2 text-[11px] bg-white dark:bg-[#0d1722] rounded-lg px-2 py-1 border border-slate-200 dark:border-slate-700"
                              >
                                <span className="font-bold truncate">
                                  {sel.variant.modelName} · {sel.variant.colorName}
                                </span>
                                <div className="flex items-center gap-1 shrink-0">
                                  <button
                                    type="button"
                                    aria-label={`إنقاص كمية ${sel.variant.modelName} ${sel.variant.colorName}`}
                                    onClick={() =>
                                      applyInventorySelection(
                                        selectedInvLines
                                          .map((s) =>
                                            s.variant.id === sel.variant.id
                                              ? { ...s, qty: s.qty - 1 }
                                              : s
                                          )
                                          .filter((s) => s.qty > 0)
                                      )
                                    }
                                    className="w-5 h-5 rounded border border-slate-200 dark:border-slate-700 grid place-items-center cursor-pointer"
                                  >
                                    <Minus className="w-3 h-3" />
                                  </button>
                                  <span className="font-bold tabular-nums px-1">{sel.qty}</span>
                                  <button
                                    type="button"
                                    aria-label={`زيادة كمية ${sel.variant.modelName} ${sel.variant.colorName}`}
                                    onClick={() =>
                                      applyInventorySelection(
                                        selectedInvLines.map((s) =>
                                          s.variant.id === sel.variant.id
                                            ? { ...s, qty: s.qty + 1 }
                                            : s
                                        )
                                      )
                                    }
                                    className="w-5 h-5 rounded border border-slate-200 dark:border-slate-700 grid place-items-center cursor-pointer"
                                  >
                                    <Plus className="w-3 h-3" />
                                  </button>
                                  <button
                                    type="button"
                                    aria-label={`إزالة ${sel.variant.modelName} ${sel.variant.colorName}`}
                                    onClick={() =>
                                      applyInventorySelection(
                                        selectedInvLines.filter(
                                          (s) => s.variant.id !== sel.variant.id
                                        )
                                      )
                                    }
                                    className="w-5 h-5 rounded text-rose-600 grid place-items-center cursor-pointer"
                                  >
                                    <Trash2 className="w-3 h-3" />
                                  </button>
                                </div>
                              </div>
                            ))}
                          </div>
                        )}
                      </>
                    )}
                  </div>
                )}
              </div>

              <div>
                <label
                  htmlFor="cust-frame-price"
                  className="text-xs font-semibold text-slate-600 dark:text-slate-300 block mb-1"
                >
                  سعر الشمبر (جنيه)
                </label>
                <input
                  id="cust-frame-price"
                  type="number"
                  min="0"
                  step="any"
                  value={framePrice}
                  onChange={(e) => handleFramePriceChange(e.target.value)}
                  className="w-full min-h-[42px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#0d1722] text-sm tabular-nums focus:outline-none focus:border-[#c9a24b]"
                />
              </div>
            </div>

            <div className="space-y-3">
              <div>
                <label
                  htmlFor="cust-lens"
                  className="text-xs font-semibold text-slate-600 dark:text-slate-300 block mb-1"
                >
                  نوع العدسات
                </label>
                <input
                  id="cust-lens"
                  value={lens}
                  onChange={(e) => setLens(e.target.value)}
                  className="w-full min-h-[42px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#0d1722] text-sm focus:outline-none focus:border-[#c9a24b]"
                />
                {lensPriceItems.length > 0 && (
                  <select
                    aria-label="اختيار عدسات من قائمة الأسعار"
                    value=""
                    onChange={(e) => handlePickLensFromPriceList(e.target.value)}
                    className="mt-1.5 w-full min-h-[36px] px-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-[#f3f9fd] dark:bg-[#1b3042] text-xs font-semibold text-[#8f6c1e] dark:text-[#e8cf8b] focus:outline-none focus:border-[#c9a24b]"
                  >
                    <option value="">— اختر عدسات من قائمة الأسعار —</option>
                    {lensPriceItems.map((item) => (
                      <option key={item.id} value={item.id}>
                        {item.name} ({item.price} ج.م)
                      </option>
                    ))}
                  </select>
                )}
              </div>

              <div>
                <label
                  htmlFor="cust-lens-price"
                  className="text-xs font-semibold text-slate-600 dark:text-slate-300 block mb-1"
                >
                  سعر العدسات (جنيه)
                </label>
                <input
                  id="cust-lens-price"
                  type="number"
                  min="0"
                  step="any"
                  value={lensPrice}
                  onChange={(e) => handleLensPriceChange(e.target.value)}
                  className="w-full min-h-[42px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#0d1722] text-sm tabular-nums focus:outline-none focus:border-[#c9a24b]"
                />
              </div>
            </div>

            {servicePriceItems.length > 0 && (
              <div className="sm:col-span-2">
                <label
                  htmlFor="cust-service-ref"
                  className="text-xs font-semibold text-slate-600 dark:text-slate-300 flex items-center gap-1.5 mb-1"
                >
                  <Tag className="w-3.5 h-3.5 text-[#c9a24b]" />
                  <span>إضافة خدمة أو صيانة من قائمة الأسعار (اختياري)</span>
                </label>
                <select
                  id="cust-service-ref"
                  aria-label="إضافة خدمة من قائمة الأسعار"
                  value=""
                  onChange={(e) => handlePickServiceFromPriceList(e.target.value)}
                  className="w-full min-h-[40px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-[#f3f9fd] dark:bg-[#1b3042] text-xs font-semibold text-[#8f6c1e] dark:text-[#e8cf8b] focus:outline-none focus:border-[#c9a24b]"
                >
                  <option value="">— اختر خدمة لإضافتها تلقائياً إلى السعر —</option>
                  {servicePriceItems.map((item) => (
                    <option key={item.id} value={item.id}>
                      {item.name} (+{item.price} ج.م)
                    </option>
                  ))}
                </select>
              </div>
            )}

            {priceItems.length === 0 && onOpenPriceList && (
              <div className="sm:col-span-2 flex items-center justify-between gap-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-[#f3f9fd] dark:bg-[#1b3042]/60 px-3 py-2 text-xs text-slate-600 dark:text-slate-300">
                <span>أضف أسعار الشمبرات والعدسات في «قائمة الأسعار» لاستخدامها كمرجع سريع هنا.</span>
                <button
                  type="button"
                  onClick={onOpenPriceList}
                  className="font-bold text-[#8f6c1e] dark:text-[#e8cf8b] underline whitespace-nowrap shrink-0 cursor-pointer"
                >
                  فتح قائمة الأسعار
                </button>
              </div>
            )}

            <div className="sm:col-span-2 grid grid-cols-1 sm:grid-cols-3 gap-3.5">
              <div>
                <label
                  htmlFor="cust-total"
                  className="text-xs font-semibold text-slate-600 dark:text-slate-300 block mb-1"
                >
                  المبلغ الكلي (جنيه)
                </label>
                <input
                  id="cust-total"
                  type="number"
                  min="0"
                  step="any"
                  value={total}
                  onChange={(e) => setTotal(e.target.value)}
                  className="w-full min-h-[42px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#0d1722] text-sm font-bold tabular-nums focus:outline-none focus:border-[#c9a24b]"
                />
                {(framePrice.trim() !== '' || lensPrice.trim() !== '') && (
                  <p className="text-[11px] text-[#8f6c1e] dark:text-[#e8cf8b] mt-1 tabular-nums">
                    يحسب تلقائياً: سعر الشمبر + سعر العدسات
                  </p>
                )}
              </div>

              <div>
                <label
                  htmlFor="cust-paid"
                  className="text-xs font-semibold text-slate-600 dark:text-slate-300 block mb-1"
                >
                  المبلغ المدفوع (جنيه)
                </label>
                <input
                  id="cust-paid"
                  type="number"
                  min="0"
                  step="any"
                  value={paid}
                  onChange={(e) => setPaid(e.target.value)}
                  className="w-full min-h-[42px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#0d1722] text-sm tabular-nums focus:outline-none focus:border-[#c9a24b]"
                />
              </div>

              <div>
                <label
                  htmlFor="cust-rest"
                  className="text-xs font-semibold text-slate-600 dark:text-slate-300 block mb-1"
                >
                  الباقي
                </label>
                <input
                  id="cust-rest"
                  readOnly
                  value={rest}
                  className="w-full min-h-[42px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-[#e3f2fb] dark:bg-[#1b3042] text-sm font-bold tabular-nums"
                />
              </div>
            </div>

            <div className="sm:col-span-2">
              <label
                htmlFor="cust-photo"
                className="text-xs font-semibold text-slate-600 dark:text-slate-300 block mb-1"
              >
                صورة الشمبر (اختياري)
              </label>
              <input
                id="cust-photo"
                type="file"
                accept="image/*"
                onChange={(e) => void handlePhotoChange(e)}
                className="w-full text-xs file:ml-3 file:py-2 file:px-3.5 file:rounded-lg file:border-0 file:bg-[#e3f2fb] dark:file:bg-[#1b3042] file:text-[#8f6c1e] dark:file:text-[#e8cf8b] file:font-semibold file:cursor-pointer"
              />
              {photo && (
                <div className="mt-2 relative inline-block">
                  <img
                    src={photo}
                    alt="معاينة الشمبر"
                    referrerPolicy="no-referrer"
                    className="max-h-36 rounded-xl border border-slate-200 dark:border-slate-700 object-contain"
                  />
                  {photoFromPriceList && (
                    <p className="mt-1 text-[11px] font-semibold text-[#8f6c1e] dark:text-[#e8cf8b]">
                      صورة تلقائية من قائمة الأسعار
                    </p>
                  )}
                  <button
                    type="button"
                    onClick={() => {
                      setPhoto('');
                      setPhotoFromPriceList(false);
                    }}
                    className="mt-1 block text-xs text-rose-600 dark:text-rose-400 underline cursor-pointer"
                  >
                    إزالة الصورة
                  </button>
                </div>
              )}
            </div>
          </div>

          {/* Usage Type: Distance vs Reading */}
          <div className="rounded-2xl bg-[#f3f9fd] dark:bg-[#1b3042]/65 border border-slate-200 dark:border-slate-700 p-3.5">
            <span className="text-xs font-bold text-[#8f6c1e] dark:text-[#e8cf8b] block mb-2">
              نوع النظارة / الاستخدام
            </span>
            <div
              role="group"
              aria-label="نوع الاستخدام مسافات أو قراءة"
              className="grid grid-cols-2 gap-2"
            >
              {(
                [
                  { id: 'distance', label: 'مسافات' },
                  { id: 'reading', label: 'قراءة' },
                ] as const
              ).map((option) => {
                const active = usageType === option.id;
                return (
                  <button
                    key={option.id}
                    type="button"
                    aria-pressed={active}
                    onClick={() =>
                      setUsageType((prev) => (prev === option.id ? '' : option.id))
                    }
                    className={`min-h-[42px] px-4 rounded-xl border text-sm font-bold inline-flex items-center justify-center gap-2 transition-all cursor-pointer ${
                      active
                        ? 'bg-gradient-to-br from-[#d9b65c] to-[#a8832f] border-[#a8832f] text-white shadow-sm'
                        : 'bg-white dark:bg-[#0d1722] border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:border-[#c9a24b]'
                    }`}
                  >
                    {active && <Check className="w-4 h-4 shrink-0" />}
                    <span>{option.label}</span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Right Eye */}
          <div className="rounded-2xl bg-[#f3f9fd] dark:bg-[#1b3042]/65 border border-slate-200 dark:border-slate-700 p-3.5">
            <div className="flex items-center gap-2 mb-2.5 font-bold text-sm text-[#8f6c1e] dark:text-[#e8cf8b]">
              <span className="w-6 h-6 rounded-full bg-[#c9a24b] text-white text-xs grid place-items-center">
                R
              </span>
              <span>العين اليمين</span>
            </div>
            <div className="grid grid-cols-3 gap-2" dir="ltr">
              {[
                ['r-sph', 'SPH', rs, setRs],
                ['r-cyl', 'CYL', rc, setRc],
                ['r-axis', 'AXIS', ra, setRa],
              ].map(([id, lbl, val, setter]) => (
                <div key={String(id)}>
                  <label
                    htmlFor={String(id)}
                    className="block text-center text-[11px] font-bold text-[#8f6c1e] dark:text-[#e8cf8b] mb-1"
                  >
                    {String(lbl)}
                  </label>
                  <input
                    id={String(id)}
                    value={String(val)}
                    onChange={(e) => (setter as React.Dispatch<React.SetStateAction<string>>)(e.target.value)}
                    className="w-full min-h-[40px] px-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#0d1722] text-center font-mono-num text-sm focus:outline-none focus:border-[#c9a24b]"
                  />
                </div>
              ))}
            </div>
            <div className="mt-2.5">
              <EyeLensStatusBadge
                eye="R"
                tuple={[rs.trim() || '-', rc.trim() || '-', ra.trim() || '-']}
                inventory={lensInventory}
              />
            </div>
          </div>

          {/* Left Eye */}
          <div className="rounded-2xl bg-[#f3f9fd] dark:bg-[#1b3042]/65 border border-slate-200 dark:border-slate-700 p-3.5">
            <div className="flex items-center gap-2 mb-2.5 font-bold text-sm text-[#8f6c1e] dark:text-[#e8cf8b]">
              <span className="w-6 h-6 rounded-full bg-[#c9a24b] text-white text-xs grid place-items-center">
                L
              </span>
              <span>العين الشمال</span>
            </div>
            <div className="grid grid-cols-3 gap-2" dir="ltr">
              {[
                ['l-sph', 'SPH', ls, setLs],
                ['l-cyl', 'CYL', lc, setLc],
                ['l-axis', 'AXIS', la, setLa],
              ].map(([id, lbl, val, setter]) => (
                <div key={String(id)}>
                  <label
                    htmlFor={String(id)}
                    className="block text-center text-[11px] font-bold text-[#8f6c1e] dark:text-[#e8cf8b] mb-1"
                  >
                    {String(lbl)}
                  </label>
                  <input
                    id={String(id)}
                    value={String(val)}
                    onChange={(e) => (setter as React.Dispatch<React.SetStateAction<string>>)(e.target.value)}
                    className="w-full min-h-[40px] px-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#0d1722] text-center font-mono-num text-sm focus:outline-none focus:border-[#c9a24b]"
                  />
                </div>
              ))}
            </div>

            {/* ADD, IPD & Customer Birthday fields directly under Left Eye */}
            <div className="mt-2.5 flex flex-wrap items-center justify-end gap-2.5" dir="ltr">
              <div className="w-24 sm:w-28">
                <label
                  htmlFor="l-add"
                  className="block text-center text-[11px] font-bold text-[#8f6c1e] dark:text-[#e8cf8b] mb-1"
                >
                  ADD
                </label>
                <input
                  id="l-add"
                  maxLength={16}
                  placeholder="+0.00"
                  value={addPower}
                  onChange={(e) => setAddPower(e.target.value)}
                  className="w-full min-h-[38px] px-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#0d1722] text-center font-mono-num text-xs focus:outline-none focus:border-[#c9a24b]"
                />
              </div>
              <div className="w-24 sm:w-28">
                <label
                  htmlFor="l-ipd"
                  className="block text-center text-[11px] font-bold text-[#8f6c1e] dark:text-[#e8cf8b] mb-1"
                >
                  IPD
                </label>
                <input
                  id="l-ipd"
                  maxLength={16}
                  placeholder="62"
                  value={ipd}
                  onChange={(e) => setIpd(e.target.value)}
                  className="w-full min-h-[38px] px-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#0d1722] text-center font-mono-num text-xs focus:outline-none focus:border-[#c9a24b]"
                />
              </div>
              <div className="w-40 sm:w-44">
                <label
                  htmlFor="l-birthday"
                  className="block text-center text-[11px] font-bold text-[#8f6c1e] dark:text-[#e8cf8b] mb-1"
                >
                  عيد الميلاد
                </label>
                <input
                  id="l-birthday"
                  type="date"
                  value={birthday}
                  onChange={(e) => setBirthday(e.target.value)}
                  className="w-full min-h-[38px] px-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#0d1722] text-center font-mono-num text-xs focus:outline-none focus:border-[#c9a24b]"
                />
              </div>
            </div>

            <div className="mt-2.5">
              <EyeLensStatusBadge
                eye="L"
                tuple={[ls.trim() || '-', lc.trim() || '-', la.trim() || '-']}
                inventory={lensInventory}
              />
            </div>
          </div>

          <div className="flex items-center gap-3 pt-2">
            <button
              type="submit"
              className="flex-1 min-h-[46px] px-5 rounded-xl bg-gradient-to-br from-[#d9b65c] to-[#a8832f] hover:from-[#e3c26e] hover:to-[#977427] text-white text-sm font-bold inline-flex items-center justify-center gap-2 shadow-sm transition-all active:scale-[0.99] cursor-pointer"
            >
              <Check className="w-4 h-4" />
              <span>{editingCustomer ? 'حفظ التعديلات' : 'حفظ العميل'}</span>
            </button>
            <button
              type="button"
              onClick={onClose}
              className="min-h-[46px] px-5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#192b3b] hover:border-slate-300 dark:hover:border-slate-600 text-slate-700 dark:text-slate-200 text-sm font-semibold transition-colors cursor-pointer"
            >
              إلغاء
            </button>
          </div>
        </form>
      </div>
      <BarcodeScannerModal
        isOpen={invScannerOpen}
        lang="ar"
        onDetected={handleInventoryBarcodeDetected}
        onClose={() => setInvScannerOpen(false)}
      />
    </div>
  );
};
