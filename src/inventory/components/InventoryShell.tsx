import React, { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  Archive,
  BarChart3,
  Camera,
  ClipboardCheck,
  Copy,
  ExternalLink,
  FileSpreadsheet,
  FolderCog,
  Glasses,
  History,
  Languages,
  LayoutDashboard,
  Printer,
  Search,
  Settings,
  ShieldCheck,
  Wifi,
  WifiOff,
} from 'lucide-react';
import { buildAppUrl, navigateAppInPlace } from '../../lib/appNavigation';
import { InventoryStore } from '../hooks/useInventoryStore';
import { getInvDict } from '../i18n';
import { InvModel, InvSectionTab, InvVariant } from '../types';
import { BarcodeScannerModal } from './BarcodeScannerModal';
import { CategoriesView } from './CategoriesView';
import { CountingView } from './CountingView';
import { DashboardView } from './DashboardView';
import { ExcelView } from './ExcelView';
import { LabelsView } from './LabelsView';
import { MovementsView } from './MovementsView';
import { ProductFormModal } from './ProductFormModal';
import { ProductsView } from './ProductsView';
import { ReportsView } from './ReportsView';
import { BackupView, SettingsView, TrashView } from './TrashBackupSettingsViews';

interface InventoryShellProps {
  store: InventoryStore;
  mode: 'standalone' | 'embedded';
  onToast: (msg: string) => void;
}

export const InventoryShell: React.FC<InventoryShellProps> = ({ store, mode, onToast }) => {
  const lang = store.settings.language;
  const dict = getInvDict(lang);

  const [activeTab, setActiveTab] = useState<InvSectionTab>('dashboard');
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedCategoryId, setSelectedCategoryId] = useState<string>('all');
  const [productModalOpen, setProductModalOpen] = useState(false);
  const [editingModel, setEditingModel] = useState<InvModel | null>(null);
  const [scannerOpen, setScannerOpen] = useState(false);
  const [recentlyCreatedVariants, setRecentlyCreatedVariants] = useState<InvVariant[]>([]);

  const searchInputRef = useRef<HTMLInputElement | null>(null);

  const totalQty = store.activeVariants.reduce((sum, v) => sum + v.qty, 0);
  const outOfStockCount = store.activeVariants.filter((v) => v.qty <= 0).length;

  // Global USB barcode scanner wedge listener when focus isn't inside an input/textarea/select
  useEffect(() => {
    let buffer = '';
    let lastKeyAt = 0;

    const handleKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const tag = target?.tagName?.toLowerCase();
      if (tag === 'input' || tag === 'textarea' || tag === 'select') return;

      const now = Date.now();
      if (now - lastKeyAt > 90) {
        buffer = '';
      }
      lastKeyAt = now;

      if (e.key === 'Enter' && buffer.length >= 4) {
        const scanned = buffer.trim().toUpperCase();
        buffer = '';
        setSearchQuery(scanned);
        setActiveTab('products');
        onToast(`${lang === 'en' ? 'Scanned' : 'تم مسح الباركود'}: ${scanned}`);
        return;
      }

      if (e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey) {
        buffer += e.key;
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [lang, onToast]);

  const navTabs: Array<{
    id: InvSectionTab;
    label: string;
    icon: React.ComponentType<{ className?: string }>;
    badge?: number;
  }> = [
    { id: 'dashboard', label: dict.nav.dashboard, icon: LayoutDashboard },
    {
      id: 'products',
      label: dict.nav.products,
      icon: Glasses,
      badge: store.lowStockAlerts.length > 0 ? store.lowStockAlerts.length : undefined,
    },
    { id: 'categories', label: dict.nav.categories, icon: FolderCog },
    { id: 'movements', label: dict.nav.movements, icon: History },
    { id: 'counting', label: dict.nav.counting, icon: ClipboardCheck },
    { id: 'labels', label: dict.nav.labels, icon: Printer },
    { id: 'excel', label: dict.nav.excel, icon: FileSpreadsheet },
    { id: 'reports', label: dict.nav.reports, icon: BarChart3 },
    { id: 'trash', label: dict.nav.trash, icon: Archive },
    { id: 'backup', label: dict.nav.backup, icon: ShieldCheck },
    { id: 'settings', label: dict.nav.settings, icon: Settings },
  ];

  const handleOpenAddProduct = () => {
    setEditingModel(null);
    setProductModalOpen(true);
  };

  const handleBarcodeDetected = (code: string) => {
    setScannerOpen(false);
    setSearchQuery(code);
    setActiveTab('products');
    onToast(`${lang === 'en' ? 'Barcode' : 'باركود'}: ${code}`);
  };

  return (
    <div dir={lang === 'ar' ? 'rtl' : 'ltr'} className="space-y-4">
      {/* Top Status & Search Strip */}
      <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#15232f] p-3.5 sm:p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2.5">
          <div>
            <h1 className="text-base sm:text-lg font-extrabold text-slate-900 dark:text-white flex items-center gap-2">
              <Glasses className="w-5 h-5 text-[#c9a24b] shrink-0" />
              <span>{dict.portalTitle}</span>
            </h1>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              {dict.portalSubtitle}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {/* Sync Status */}
            <div
              className={`min-h-[34px] px-3 rounded-xl border text-xs font-bold inline-flex items-center gap-1.5 ${
                !store.isOnline && store.isCloudActive
                  ? 'border-rose-300 dark:border-rose-800 bg-rose-50 dark:bg-rose-950/40 text-rose-700 dark:text-rose-300'
                  : store.isCloudActive
                  ? 'border-emerald-200 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/30 text-emerald-700 dark:text-emerald-300'
                  : 'border-amber-200 dark:border-amber-800 bg-[#fbf6ea] dark:bg-[#1f2c39] text-[#8f6c1e] dark:text-[#e8cf8b]'
              }`}
            >
              {store.isOnline ? (
                <Wifi className="w-3.5 h-3.5 shrink-0" />
              ) : (
                <WifiOff className="w-3.5 h-3.5 shrink-0" />
              )}
              <span>
                {!store.isOnline && store.isCloudActive
                  ? lang === 'en'
                    ? 'Offline'
                    : 'غير متصل'
                  : store.isCloudActive
                  ? dict.onlineSynced
                  : dict.localMode}
              </span>
              <span className="opacity-75 font-mono-num text-[10px]">
                · {new Date(store.lastSyncedAtMs).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
              </span>
            </div>

            {/* Language Toggle */}
            <button
              type="button"
              onClick={() =>
                void store.updateSettings({ language: lang === 'ar' ? 'en' : 'ar' })
              }
              className="min-h-[34px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#0d1722] text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer hover:border-[#c9a24b]"
            >
              <Languages className="w-3.5 h-3.5 text-[#c9a24b]" />
              <span>{lang === 'ar' ? 'EN' : 'عربي'}</span>
            </button>

            {mode === 'embedded' && (
              <>
                <a
                  href={buildAppUrl('/inventory')}
                  onClick={(e) => {
                    if (!e.metaKey && !e.ctrlKey && !e.shiftKey && !e.altKey && e.button === 0) {
                      e.preventDefault();
                      navigateAppInPlace('/inventory');
                    }
                  }}
                  className="min-h-[34px] px-3 rounded-xl border border-[#c9a24b] bg-[#fbf6ea] dark:bg-[#1f2c39] text-[#8f6c1e] dark:text-[#e8cf8b] text-xs font-bold inline-flex items-center gap-1.5 hover:border-[#a8832f]"
                >
                  <ExternalLink className="w-3.5 h-3.5" />
                  <span>{dict.openStandalone}</span>
                </a>
                <button
                  type="button"
                  title={dict.copyStandaloneUrl}
                  aria-label={dict.copyStandaloneUrl}
                  onClick={async () => {
                    const url = `${window.location.origin}${buildAppUrl('/inventory')}`;
                    try {
                      await navigator.clipboard.writeText(url);
                      onToast(dict.standaloneLinkCopied);
                    } catch {
                      onToast(url);
                    }
                  }}
                  className="min-h-[34px] w-[34px] rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#0d1722] text-slate-600 dark:text-slate-300 grid place-items-center cursor-pointer hover:border-[#c9a24b]"
                >
                  <Copy className="w-3.5 h-3.5" />
                </button>
              </>
            )}
          </div>
        </div>

        {/* Local Preview Notice, Sync Warning, or Offline Warning */}
        {!store.isCloudActive && (
          <p className="text-xs rounded-xl border border-amber-200 dark:border-amber-800/70 bg-[#fbf6ea] dark:bg-[#1a2936] text-[#8f6c1e] dark:text-[#e8cf8b] px-3 py-2">
            {dict.localPreviewNotice}
          </p>
        )}

        {store.isCloudActive && store.syncError && (
          <p className="text-xs rounded-xl border border-amber-300 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/30 text-amber-800 dark:text-amber-200 px-3 py-2 flex items-center gap-2 font-semibold">
            <AlertTriangle className="w-4 h-4 shrink-0" />
            <span>{store.syncError}</span>
          </p>
        )}

        {store.isCloudActive && !store.isOnline && (
          <p className="text-xs rounded-xl border border-rose-300 dark:border-rose-800 bg-rose-50 dark:bg-rose-950/40 text-rose-700 dark:text-rose-300 px-3 py-2 flex items-center gap-2 font-semibold">
            <AlertTriangle className="w-4 h-4 shrink-0" />
            <span>{dict.offlineMutationBlocked}</span>
          </p>
        )}

        {/* Unified Instant Search + Camera Scan */}
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative flex-1 min-w-[220px]">
            <Search className="w-4 h-4 text-[#c9a24b] absolute right-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              ref={searchInputRef}
              type="search"
              value={searchQuery}
              onChange={(e) => {
                setSearchQuery(e.target.value);
                if (e.target.value.trim() && activeTab === 'dashboard') {
                  setActiveTab('products');
                }
              }}
              placeholder={dict.searchPlaceholder}
              aria-label={dict.searchPlaceholder}
              className="w-full min-h-[42px] pr-10 pl-4 rounded-xl border border-slate-200 dark:border-slate-700 bg-[#f3f9fd]/60 dark:bg-[#0d1722] text-xs sm:text-sm focus:outline-none focus:border-[#c9a24b]"
            />
          </div>

          <button
            type="button"
            onClick={() => setScannerOpen(true)}
            className="min-h-[42px] px-3.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-[#f3f9fd] dark:bg-[#1b3042] text-[#8f6c1e] dark:text-[#e8cf8b] text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer hover:border-[#c9a24b]"
          >
            <Camera className="w-4 h-4" />
            <span>{dict.scanBarcode}</span>
          </button>
        </div>

        {/* Navigation Tabs */}
        <nav
          aria-label={lang === 'en' ? 'Inventory Navigation' : 'أقسام المخزون'}
          className="flex items-center gap-1.5 overflow-x-auto sm:overflow-visible sm:flex-wrap pt-1 pb-0.5"
        >
          {navTabs.map((tab) => {
            const Icon = tab.icon;
            const active = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveTab(tab.id)}
                className={`min-h-[38px] px-3 py-1.5 rounded-xl text-xs font-bold inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer border transition-colors ${
                  active
                    ? 'bg-gradient-to-br from-[#d9b65c] to-[#a8832f] text-white border-[#a8832f] shadow-xs'
                    : 'bg-white dark:bg-[#0d1722]/70 text-slate-700 dark:text-slate-200 border-slate-200 dark:border-slate-700 hover:border-[#c9a24b]'
                }`}
              >
                <Icon className="w-3.5 h-3.5 shrink-0" />
                <span>{tab.label}</span>
                {tab.badge !== undefined && (
                  <span
                    className={`min-w-[18px] h-[18px] px-1 rounded-md text-[10px] font-extrabold inline-flex items-center justify-center tabular-nums ${
                      active ? 'bg-white/25 text-white' : 'bg-amber-600 text-white'
                    }`}
                  >
                    {tab.badge}
                  </span>
                )}
              </button>
            );
          })}
        </nav>
      </div>

      {/* Active View */}
      {activeTab === 'dashboard' && (
        <DashboardView
          lang={lang}
          totalModelsCount={store.activeModels.length}
          totalVariantsCount={store.activeVariants.length}
          totalQty={totalQty}
          outOfStockCount={outOfStockCount}
          lowStockAlerts={store.lowStockAlerts}
          recentMovements={store.movements}
          onNavigateTab={setActiveTab}
          onOpenAddProduct={handleOpenAddProduct}
          onFocusSearch={() => {
            setActiveTab('products');
            setTimeout(() => searchInputRef.current?.focus(), 50);
          }}
          onSelectVariantForOp={(variant) => {
            setSearchQuery(variant.barcode);
            setActiveTab('products');
          }}
        />
      )}

      {activeTab === 'products' && (
        <ProductsView
          lang={lang}
          categories={store.categories}
          models={store.models}
          variants={store.variants}
          imageMap={store.imageMap}
          settings={store.settings}
          searchQuery={searchQuery}
          selectedCategoryId={selectedCategoryId}
          onSelectCategory={setSelectedCategoryId}
          onOpenAddModel={handleOpenAddProduct}
          onOpenEditModel={(m) => {
            setEditingModel(m);
            setProductModalOpen(true);
          }}
          onSoftDeleteModel={store.softDeleteModel}
          onSoftDeleteVariant={store.softDeleteVariant}
          onAddVariantToModel={store.addVariantToModel}
          onUpdateVariant={store.updateVariant}
          onAdjustStock={store.adjustStock}
          onTransferStock={store.transferStock}
          onToast={onToast}
          recentlyCreatedVariants={recentlyCreatedVariants}
          onClearRecentlyCreated={() => setRecentlyCreatedVariants([])}
        />
      )}

      {activeTab === 'categories' && (
        <CategoriesView
          lang={lang}
          categories={store.categories}
          models={store.models}
          variants={store.variants}
          onAddCategory={async (name, nameAr) => {
            await store.addCategory(name, nameAr);
          }}
          onRenameCategory={store.renameCategory}
          onSoftDeleteCategory={store.softDeleteCategory}
          onMoveModelsToCategory={store.moveModelsToCategory}
          onOpenCategoryProducts={(catId) => {
            setSelectedCategoryId(catId);
            setActiveTab('products');
          }}
          onToast={onToast}
        />
      )}

      {activeTab === 'movements' && (
        <MovementsView
          lang={lang}
          movements={store.movements}
          purchases={store.purchases}
          variants={store.variants}
          onRecordPurchase={store.recordPurchase}
          onToast={onToast}
        />
      )}

      {activeTab === 'counting' && (
        <CountingView
          lang={lang}
          counts={store.counts}
          countItemsBySession={store.countItemsBySession}
          activeCountSessionId={store.activeCountSessionId}
          onSelectSession={store.setActiveCountSessionId}
          variants={store.variants}
          onStartSession={store.startCountSession}
          onScanOrUpdateItem={store.scanOrUpdateCountItem}
          onApproveSession={store.approveCountSession}
          onCancelSession={store.cancelCountSession}
          onToast={onToast}
        />
      )}

      {activeTab === 'labels' && (
        <LabelsView
          lang={lang}
          variants={store.variants}
          settings={store.settings}
          onUpdateSettings={store.updateSettings}
          onToast={onToast}
        />
      )}

      {activeTab === 'excel' && (
        <ExcelView
          lang={lang}
          categories={store.categories}
          models={store.models}
          variants={store.variants}
          movements={store.movements}
          defaultThreshold={store.settings.defaultLowStockThreshold}
          onImportValidRows={store.importValidatedExcelRows}
          onToast={onToast}
        />
      )}

      {activeTab === 'reports' && (
        <ReportsView
          lang={lang}
          categories={store.categories}
          models={store.models}
          variants={store.variants}
          movements={store.movements}
          purchases={store.purchases}
          counts={store.counts}
          onToast={onToast}
        />
      )}

      {activeTab === 'trash' && (
        <TrashView
          lang={lang}
          categories={store.categories}
          models={store.models}
          variants={store.variants}
          onRestoreCategory={store.restoreCategory}
          onPermanentDeleteCategory={store.permanentDeleteCategory}
          onRestoreModel={store.restoreModel}
          onPermanentDeleteModel={store.permanentDeleteModel}
          onRestoreVariant={store.restoreVariant}
          onPermanentDeleteVariant={store.permanentDeleteVariant}
          onToast={onToast}
        />
      )}

      {activeTab === 'backup' && (
        <BackupView
          lang={lang}
          backups={store.backups}
          onCreateBackup={store.createBackup}
          onRestoreBackupPayload={store.restoreFromBackupPayload}
          onToast={onToast}
        />
      )}

      {activeTab === 'settings' && (
        <SettingsView
          lang={lang}
          settings={store.settings}
          onUpdateSettings={store.updateSettings}
          onToast={onToast}
        />
      )}

      <ProductFormModal
        isOpen={productModalOpen}
        lang={lang}
        categories={store.categories}
        defaultThreshold={store.settings.defaultLowStockThreshold}
        editingModel={editingModel}
        editingModelImageUrl={editingModel?.imageId ? store.imageMap.get(editingModel.imageId) : undefined}
        preselectedCategoryId={selectedCategoryId}
        onClose={() => {
          setProductModalOpen(false);
          setEditingModel(null);
        }}
        onCreate={async (input) => {
          const created = await store.createModelWithVariants(input);
          setRecentlyCreatedVariants(created.variants);
          setActiveTab('products');
          onToast(
            lang === 'en'
              ? `Created ${created.model.name} with ${created.variants.length} barcode(s)`
              : `تمت إضافة ${created.model.name} وتوليد ${created.variants.length} باركود`
          );
          return created;
        }}
        onUpdate={store.updateModel}
        onToast={onToast}
      />

      <BarcodeScannerModal
        isOpen={scannerOpen}
        lang={lang}
        onDetected={handleBarcodeDetected}
        onClose={() => setScannerOpen(false)}
      />
    </div>
  );
};
