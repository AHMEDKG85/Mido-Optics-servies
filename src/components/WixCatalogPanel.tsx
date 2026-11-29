import React, { useCallback, useEffect, useState } from 'react';
import type { User } from 'firebase/auth';
import {
  AlertCircle,
  CheckCircle2,
  Eye,
  EyeOff,
  ImagePlus,
  LoaderCircle,
  Pencil,
  Plus,
  RefreshCw,
  X,
} from 'lucide-react';
import { callStorefrontAdmin, uploadWixCatalogImage } from '../lib/storefrontFirebase';

type WixCatalogProduct = {
  id: string;
  name: string;
  description: string;
  price: number;
  currency: string;
  visible: boolean;
  sku: string;
  imageUrl: string;
  stockQuantity: number | null;
  trackInventory: boolean;
};

type WixProductDraft = {
  name: string;
  description: string;
  price: string;
  sku: string;
  imageUrl: string;
  visible: boolean;
};

type WixActionResponse = {
  products?: WixCatalogProduct[];
  product?: WixCatalogProduct;
  imageWarning?: boolean;
};

const emptyDraft: WixProductDraft = {
  name: '',
  description: '',
  price: '',
  sku: '',
  imageUrl: '',
  visible: true,
};

function formatPrice(price: number, currency: string) {
  try {
    return new Intl.NumberFormat('ar-EG', {
      style: 'currency',
      currency: currency || 'EGP',
      maximumFractionDigits: 2,
    }).format(price);
  } catch {
    return `${price.toLocaleString('ar-EG')} ${currency || 'EGP'}`;
  }
}

function errorMessage(error: unknown) {
  if (!(error instanceof Error)) return 'تعذر الاتصال بكتالوج Wix.';
  const code = (error as Error & { code?: string }).code || '';
  if (code.endsWith('failed-precondition') && /WIX_API_KEY غير مضبوط/i.test(error.message)) {
    return 'إعداد ربط Wix غير مكتمل. أضيفي WIX_API_KEY إلى Firebase Functions ثم أعيدي النشر.';
  }
  if (/rejected the server key or its scopes/i.test(error.message)) {
    return 'مفتاح Wix غير صالح أو ينقصه نطاق إدارة المنتجات وقراءة الطلبات.';
  }
  if (code.endsWith('permission-denied')) {
    return 'حساب المتجر الحالي لا يملك صلاحية إدارة الكتالوج أو الطلبات.';
  }
  return error.message || 'تعذر الاتصال بكتالوج Wix.';
}

interface WixCatalogPanelProps {
  storefrontUser: User | null;
  onSignInStorefront?: () => Promise<void> | void;
  onToast: (message: string) => void;
}

export const WixCatalogPanel: React.FC<WixCatalogPanelProps> = ({
  storefrontUser,
  onSignInStorefront,
  onToast,
}) => {
  const [products, setProducts] = useState<WixCatalogProduct[]>([]);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [imageUploadProgress, setImageUploadProgress] = useState<number | null>(null);
  const [error, setError] = useState('');
  const [editorOpen, setEditorOpen] = useState(false);
  const [editingId, setEditingId] = useState('');
  const [draft, setDraft] = useState<WixProductDraft>(emptyDraft);

  const loadProducts = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const result = await callStorefrontAdmin<
        { action: 'listProducts' },
        WixActionResponse
      >({ action: 'listProducts' });
      setProducts(result.products || []);
    } catch (loadError) {
      setError(errorMessage(loadError));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!storefrontUser) {
      setProducts([]);
      setError('');
      return;
    }
    void loadProducts();
  }, [storefrontUser, loadProducts]);

  const openAdd = () => {
    setEditingId('');
    setDraft(emptyDraft);
    setEditorOpen(true);
  };

  const openEdit = (product: WixCatalogProduct) => {
    setEditingId(product.id);
    setDraft({
      name: product.name,
      description: product.description,
      price: String(product.price),
      sku: product.sku,
      imageUrl: '',
      visible: product.visible,
    });
    setEditorOpen(true);
  };

  const handleImageUpload = (event: React.ChangeEvent<HTMLInputElement>) => {
    const input = event.currentTarget;
    const file = input.files?.[0];
    input.value = '';
    if (!file) return;
    setImageUploadProgress(0);
    setError('');
    void uploadWixCatalogImage(file, setImageUploadProgress)
      .then((imageUrl) => setDraft((current) => ({ ...current, imageUrl })))
      .catch((uploadError) => setError(errorMessage(uploadError)))
      .finally(() => setImageUploadProgress(null));
  };

  const handleSave = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const price = Number(draft.price);
    if (!draft.name.trim() || !Number.isFinite(price) || price <= 0) {
      setError('اكتبي اسم المنتج وسعراً أكبر من صفر.');
      return;
    }
    setSaving(true);
    setError('');
    try {
      const result = await callStorefrontAdmin<
        {
          action: 'saveProduct';
          productId?: string;
          product: Omit<WixProductDraft, 'price'> & { price: number };
        },
        WixActionResponse
      >({
        action: 'saveProduct',
        ...(editingId ? { productId: editingId } : {}),
        product: {
          ...draft,
          name: draft.name.trim(),
          description: draft.description.trim(),
          price,
          sku: draft.sku.trim(),
          imageUrl: editingId ? '' : draft.imageUrl.trim(),
        },
      });
      if (!result.product) throw new Error('لم يرجع Wix بيانات المنتج بعد الحفظ.');
      setProducts((current) => {
        const next = current.filter((item) => item.id !== result.product!.id);
        return [result.product!, ...next].sort((a, b) => a.name.localeCompare(b.name));
      });
      setEditorOpen(false);
      setEditingId('');
      setDraft(emptyDraft);
      onToast(
        result.imageWarning
          ? 'تم حفظ المنتج، لكن Wix لم يستطع إضافة الصورة. راجعي رابط الصورة.'
          : editingId
            ? 'تم تحديث المنتج في متجر Wix.'
            : 'تمت إضافة المنتج إلى متجر Wix.'
      );
    } catch (saveError) {
      setError(errorMessage(saveError));
    } finally {
      setSaving(false);
    }
  };

  const toggleVisibility = async (product: WixCatalogProduct) => {
    setSaving(true);
    setError('');
    try {
      const result = await callStorefrontAdmin<
        { action: 'setProductVisibility'; productId: string; visible: boolean },
        WixActionResponse
      >({
        action: 'setProductVisibility',
        productId: product.id,
        visible: !product.visible,
      });
      if (result.product) {
        setProducts((current) => current.map((item) => item.id === product.id ? result.product! : item));
      }
      onToast(product.visible ? 'تم إخفاء المنتج من المتجر.' : 'تم نشر المنتج على المتجر.');
    } catch (saveError) {
      setError(errorMessage(saveError));
    } finally {
      setSaving(false);
    }
  };

  return (
    <section
      aria-label="كتالوج متجر Wix"
      className="rounded-2xl border border-[#c9a24b]/50 bg-white dark:bg-[#15232f] p-4 sm:p-5 space-y-4 shadow-sm"
    >
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div className="space-y-1.5">
          <div className="flex items-center gap-2">
            <h2 className="text-base sm:text-lg font-extrabold text-slate-900 dark:text-white">
              منتجات متجر Wix
            </h2>
            <span className="rounded-full border border-[#c9a24b]/40 bg-[#fbf5e6] dark:bg-[#352d1c] px-2.5 py-1 text-[10px] font-bold text-[#805d14] dark:text-[#e9d497]">
              مصدر واجهة Floot
            </span>
          </div>
          <p className="max-w-2xl text-xs sm:text-sm leading-relaxed text-slate-500 dark:text-slate-400">
            المنتجات التي تُضاف هنا تُحفظ مباشرة في كتالوج Wix وتظهر في واجهة المتجر السينمائية.
          </p>
        </div>
        <div className="flex gap-2">
          <button
            type="button"
            onClick={() => void loadProducts()}
            disabled={!storefrontUser || loading || saving}
            className="min-h-[40px] rounded-xl border border-slate-200 dark:border-slate-700 px-3 text-xs font-bold text-slate-700 dark:text-slate-200 hover:border-[#c9a24b] disabled:opacity-50 inline-flex items-center gap-1.5"
          >
            <RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} />
            تحديث
          </button>
          <button
            type="button"
            onClick={openAdd}
            disabled={!storefrontUser || saving}
            className="min-h-[40px] rounded-xl bg-gradient-to-br from-[#d9b65c] to-[#a8832f] px-3.5 text-xs font-bold text-white shadow-sm inline-flex items-center gap-1.5 disabled:opacity-50"
          >
            <Plus className="h-4 w-4" />
            منتج جديد
          </button>
        </div>
      </header>

      {!storefrontUser && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-200 bg-amber-50 p-3 dark:border-amber-900/60 dark:bg-amber-950/25">
          <p className="text-xs leading-relaxed text-amber-900 dark:text-amber-200">
            سجّلي الدخول بحساب إدارة المتجر لقراءة منتجات Wix وتعديلها.
          </p>
          {onSignInStorefront && (
            <button
              type="button"
              onClick={() => void onSignInStorefront()}
              className="min-h-[38px] rounded-lg border border-amber-300 px-3 text-xs font-bold text-amber-900 dark:border-amber-700 dark:text-amber-200"
            >
              ربط حساب المتجر
            </button>
          )}
        </div>
      )}

      {error && (
        <div className="flex items-start gap-2 rounded-xl border border-rose-200 bg-rose-50 p-3 text-xs leading-relaxed text-rose-800 dark:border-rose-900/60 dark:bg-rose-950/25 dark:text-rose-200" role="alert">
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {editorOpen && (
        <form onSubmit={handleSave} className="rounded-xl border border-slate-200 dark:border-slate-700 p-4 space-y-3.5">
          <div className="flex items-center justify-between gap-3">
            <h3 className="font-bold text-sm text-slate-900 dark:text-white">
              {editingId ? 'تعديل منتج Wix' : 'إضافة منتج إلى Wix'}
            </h3>
            <button type="button" onClick={() => setEditorOpen(false)} aria-label="إغلاق" className="rounded-lg p-2 text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800">
              <X className="h-4 w-4" />
            </button>
          </div>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <label className="text-xs font-semibold text-slate-600 dark:text-slate-300">
              اسم المنتج *
              <input required maxLength={80} value={draft.name} onChange={(event) => setDraft((current) => ({ ...current, name: event.target.value }))} className="mt-1.5 min-h-[42px] w-full rounded-lg border border-slate-200 bg-white px-3 text-sm text-slate-900 outline-none focus:border-[#c9a24b] dark:border-slate-700 dark:bg-[#101c28] dark:text-white" />
            </label>
            <label className="text-xs font-semibold text-slate-600 dark:text-slate-300">
              السعر بالجنيه المصري *
              <input required type="number" min="0.01" step="0.01" value={draft.price} onChange={(event) => setDraft((current) => ({ ...current, price: event.target.value }))} dir="ltr" className="mt-1.5 min-h-[42px] w-full rounded-lg border border-slate-200 bg-white px-3 text-sm text-slate-900 outline-none focus:border-[#c9a24b] dark:border-slate-700 dark:bg-[#101c28] dark:text-white" />
            </label>
            <label className="text-xs font-semibold text-slate-600 dark:text-slate-300">
              SKU (اختياري)
              <input maxLength={40} value={draft.sku} onChange={(event) => setDraft((current) => ({ ...current, sku: event.target.value }))} dir="ltr" className="mt-1.5 min-h-[42px] w-full rounded-lg border border-slate-200 bg-white px-3 text-sm text-slate-900 outline-none focus:border-[#c9a24b] dark:border-slate-700 dark:bg-[#101c28] dark:text-white" />
            </label>
            {!editingId && (
              <div className="space-y-2">
                <label className="text-xs font-semibold text-slate-600 dark:text-slate-300">
                  رابط صورة عام (اختياري)
                  <input type="url" inputMode="url" value={draft.imageUrl} onChange={(event) => setDraft((current) => ({ ...current, imageUrl: event.target.value }))} placeholder="https://…" dir="ltr" className="mt-1.5 min-h-[42px] w-full rounded-lg border border-slate-200 bg-white px-3 text-sm text-slate-900 outline-none focus:border-[#c9a24b] dark:border-slate-700 dark:bg-[#101c28] dark:text-white" />
                </label>
                <label className={`inline-flex min-h-[36px] cursor-pointer items-center gap-1.5 rounded-lg border border-slate-200 px-3 text-[11px] font-bold text-slate-700 hover:border-[#c9a24b] dark:border-slate-700 dark:text-slate-200 ${imageUploadProgress !== null || saving ? 'pointer-events-none opacity-50' : ''}`}>
                  <ImagePlus className="h-3.5 w-3.5" /> رفع صورة من الجهاز
                  <input type="file" accept="image/jpeg,image/png,image/webp,image/avif" onChange={handleImageUpload} disabled={imageUploadProgress !== null || saving} className="sr-only" />
                </label>
                {imageUploadProgress !== null && <p className="text-[11px] text-slate-500 dark:text-slate-400">جاري رفع الصورة {imageUploadProgress}%</p>}
                {draft.imageUrl && <img src={draft.imageUrl} alt="معاينة صورة المنتج" className="h-20 w-20 rounded-lg border border-slate-200 object-cover dark:border-slate-700" />}
              </div>
            )}
            <label className="text-xs font-semibold text-slate-600 dark:text-slate-300 sm:col-span-2">
              وصف المنتج
              <textarea rows={3} maxLength={8000} value={draft.description} onChange={(event) => setDraft((current) => ({ ...current, description: event.target.value }))} className="mt-1.5 w-full rounded-lg border border-slate-200 bg-white p-3 text-sm text-slate-900 outline-none focus:border-[#c9a24b] dark:border-slate-700 dark:bg-[#101c28] dark:text-white" />
            </label>
          </div>
          {editingId && <p className="text-[11px] text-slate-500 dark:text-slate-400">لتغيير صورة منتج موجود، استخدمي Media في لوحة Wix.</p>}
          <label className="inline-flex items-center gap-2 text-xs font-semibold text-slate-700 dark:text-slate-200">
            <input type="checkbox" checked={draft.visible} onChange={(event) => setDraft((current) => ({ ...current, visible: event.target.checked }))} className="h-4 w-4 accent-[#b38b35]" />
            إظهار المنتج في المتجر
          </label>
          <div className="flex flex-wrap gap-2">
            <button type="submit" disabled={saving || imageUploadProgress !== null} className="min-h-[40px] rounded-lg bg-[#b48b32] px-4 text-xs font-bold text-white disabled:opacity-60 inline-flex items-center gap-2">
              {saving ? <LoaderCircle className="h-4 w-4 animate-spin" /> : <CheckCircle2 className="h-4 w-4" />}
              {editingId ? 'حفظ التعديل' : 'إضافة المنتج'}
            </button>
            <button type="button" onClick={() => setEditorOpen(false)} disabled={saving} className="min-h-[40px] rounded-lg border border-slate-200 px-4 text-xs font-bold text-slate-600 dark:border-slate-700 dark:text-slate-300">
              إلغاء
            </button>
          </div>
        </form>
      )}

      {loading ? (
        <div className="flex min-h-24 items-center justify-center gap-2 text-sm text-slate-500 dark:text-slate-400">
          <LoaderCircle className="h-4 w-4 animate-spin" /> جاري تحميل منتجات Wix…
        </div>
      ) : storefrontUser && products.length === 0 ? (
        <div className="rounded-xl border border-dashed border-slate-300 p-7 text-center text-sm text-slate-500 dark:border-slate-700 dark:text-slate-400">
          لا توجد منتجات في كتالوج Wix بعد.
        </div>
      ) : products.length > 0 ? (
        <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3">
          {products.map((product) => (
            <article key={product.id} className="flex min-w-0 gap-3 rounded-xl border border-slate-200 bg-slate-50/70 p-3 dark:border-slate-700 dark:bg-[#101c28]">
              {product.imageUrl ? (
                <img src={product.imageUrl} alt={`صورة ${product.name}`} loading="lazy" className="h-20 w-20 shrink-0 rounded-lg border border-slate-200 bg-white object-cover dark:border-slate-700" />
              ) : (
                <div className="grid h-20 w-20 shrink-0 place-items-center rounded-lg border border-dashed border-slate-300 text-[10px] text-slate-400 dark:border-slate-700">بدون صورة</div>
              )}
              <div className="min-w-0 flex-1">
                <div className="flex items-start justify-between gap-2">
                  <h3 className="line-clamp-2 text-sm font-bold text-slate-900 dark:text-white">{product.name}</h3>
                  <span className={`shrink-0 rounded-full px-2 py-1 text-[10px] font-bold ${product.visible ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-300' : 'bg-slate-200 text-slate-600 dark:bg-slate-800 dark:text-slate-300'}`}>
                    {product.visible ? 'ظاهر' : 'مخفي'}
                  </span>
                </div>
                <p className="mt-1 text-sm font-extrabold text-[#8f6c1e] dark:text-[#e8cf8b]">{formatPrice(product.price, product.currency)}</p>
                <p className="mt-1 truncate text-[11px] text-slate-500 dark:text-slate-400" dir="ltr">{product.sku || `Wix · ${product.id}`}</p>
                <div className="mt-2 flex flex-wrap gap-1.5">
                  <button type="button" onClick={() => openEdit(product)} disabled={saving} className="min-h-[32px] rounded-lg border border-slate-200 bg-white px-2.5 text-[11px] font-bold text-slate-700 hover:border-[#c9a24b] dark:border-slate-700 dark:bg-[#192b3b] dark:text-slate-200 inline-flex items-center gap-1">
                    <Pencil className="h-3 w-3" /> تعديل
                  </button>
                  <button type="button" onClick={() => void toggleVisibility(product)} disabled={saving} className="min-h-[32px] rounded-lg border border-slate-200 bg-white px-2.5 text-[11px] font-bold text-slate-700 hover:border-[#c9a24b] dark:border-slate-700 dark:bg-[#192b3b] dark:text-slate-200 inline-flex items-center gap-1">
                    {product.visible ? <EyeOff className="h-3 w-3" /> : <Eye className="h-3 w-3" />}
                    {product.visible ? 'إخفاء' : 'نشر'}
                  </button>
                  {product.stockQuantity !== null && <span className="inline-flex items-center px-1.5 text-[10px] text-slate-500 dark:text-slate-400">المخزون: {product.stockQuantity}</span>}
                </div>
              </div>
            </article>
          ))}
        </div>
      ) : null}

    </section>
  );
};
