import React from 'react';
import {
  ArrowLeft,
  ArrowRight,
  Building2,
  Calendar,
  CheckCircle2,
  ClipboardCheck,
  Eye,
  Glasses,
  Layers,
  PackageCheck,
  ShieldCheck,
  Sparkles,
} from 'lucide-react';
import {
  formatLocalizedIsoDate,
  getPickupStatusBanner,
  TRACKING_COPY,
} from './i18n';
import { OrderTimeline } from './OrderTimeline';
import type { OrderStepKey, PublicTrackedOrder, TrackingLanguage } from './types';

interface OrderDashboardProps {
  order: PublicTrackedOrder;
  lang: TrackingLanguage;
  onReset: () => void;
}

function getHeroStatusIcon(status: OrderStepKey) {
  switch (status) {
    case 'received':
      return ClipboardCheck;
    case 'lenses_ordered':
      return Layers;
    case 'lenses_arrived':
      return PackageCheck;
    case 'fitting':
      return Glasses;
    case 'ready':
      return Sparkles;
    case 'delivered':
      return CheckCircle2;
  }
}

export const OrderDashboard: React.FC<OrderDashboardProps> = ({
  order,
  lang,
  onReset,
}) => {
  const copy = TRACKING_COPY[lang];
  const statusMeta = copy.steps[order.status] ?? copy.steps.received;
  const StatusIcon = getHeroStatusIcon(order.status);
  const isReadyOrDelivered = order.delivered || order.status === 'ready';
  const BackIcon = lang === 'ar' ? ArrowRight : ArrowLeft;

  const formattedOrderDate = formatLocalizedIsoDate(order.orderDate, lang);
  const formattedPickupDate = formatLocalizedIsoDate(order.expectedPickupDate, lang);
  const pickupCue = getPickupStatusBanner(
    order.expectedPickupDate,
    order.statusIndex,
    order.delivered,
    lang
  );

  const specRows: Array<{ label: string; value: string; mono?: boolean }> = [
    {
      label: copy.categoryLabel,
      value: copy.categories[order.product.category] ?? copy.categories.other,
    },
    {
      label: copy.frameModelLabel,
      value: order.product.frameName,
    },
    {
      label: copy.frameColorLabel,
      value: order.product.frameColor[lang],
    },
    {
      label: copy.lensSpecLabel,
      value: order.product.lensType[lang],
    },
    ...(order.product.usageType
      ? [
          {
            label: copy.usageLabel,
            value: copy.usageLabels[order.product.usageType],
          },
        ]
      : []),
    {
      label: copy.quantityLabel,
      value: String(order.product.quantity),
      mono: true,
    },
    {
      label: copy.branchLabel,
      value: order.branchName[lang],
    },
    ...(order.product.orderNote[lang]
      ? [
          {
            label: copy.craftNoteLabel,
            value: order.product.orderNote[lang],
          },
        ]
      : []),
  ];

  return (
    <div
      className="mido-animate-in space-y-6"
      data-testid="order-dashboard"
    >
      {/* Top Order Meta & Reset Row */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="space-y-1">
          <div className="text-[11px] font-extrabold tracking-[0.16em] uppercase text-[#9A721F]">
            {copy.dashboardKicker}
          </div>
          <div className="flex flex-wrap items-baseline gap-x-5 gap-y-1.5">
            <h1 className="text-2xl sm:text-3xl font-extrabold text-[#0F2740] flex items-baseline gap-2">
              <span className="text-sm sm:text-base font-semibold text-[#4C647D]">
                {copy.orderNumberLabel}:
              </span>
              <span className="mido-track-mono tracking-tight text-[#0F2740]" dir="ltr">
                #{order.orderNumber}
              </span>
            </h1>
            <div className="inline-flex items-center gap-1.5 text-xs sm:text-sm font-semibold text-[#4C647D]">
              <Calendar className="w-4 h-4 text-[#2574B5]" />
              <span>{copy.orderDateLabel}:</span>
              <span className="text-[#0F2740] tabular-nums">{formattedOrderDate}</span>
            </div>
          </div>
        </div>

        <button
          type="button"
          onClick={onReset}
          className="min-h-[44px] px-4 py-2 rounded-2xl border border-[#D5E6F5] bg-white hover:border-[#C9A24B] text-[#0F2740] text-xs sm:text-sm font-bold inline-flex items-center gap-2 transition-colors cursor-pointer whitespace-nowrap shadow-xs"
        >
          <BackIcon className="w-4 h-4 text-[#B88B2E]" />
          <span>{copy.trackAnotherOrder}</span>
        </button>
      </div>

      {/* Hero Current Status + Expected Pickup Callout */}
      <section
        aria-label={copy.currentStatusLabel}
        className="mido-track-card rounded-3xl overflow-hidden"
      >
        <div className="h-1 w-full bg-gradient-to-r from-[#2574B5] via-[#9BD0F5] to-[#C9A24B]" />
        <div className="p-5 sm:p-7 grid grid-cols-1 lg:grid-cols-[1.35fr_0.65fr] gap-6 items-center">
          <div className="flex items-start gap-4 sm:gap-5">
            <div
              className={`mido-animate-scale w-14 h-14 sm:w-16 sm:h-16 rounded-2xl flex items-center justify-center shrink-0 border ${
                isReadyOrDelivered
                  ? 'bg-[#0F2740] border-[#C9A24B] text-[#F5E1A4] shadow-md'
                  : 'bg-gradient-to-br from-[#EAF4FC] to-[#FBF6E8] border-[#C9A24B]/60 text-[#0F2740]'
              }`}
            >
              <StatusIcon className="w-7 h-7 sm:w-8 sm:h-8" strokeWidth={1.9} />
            </div>

            <div className="min-w-0 space-y-1.5">
              <div className="text-xs font-bold uppercase tracking-[0.12em] text-[#2574B5]">
                {copy.currentStatusLabel}
              </div>
              <h2 className="mido-display-heading text-xl sm:text-2xl font-extrabold text-[#0F2740] leading-snug">
                {statusMeta.title}
              </h2>
              <p className="text-xs sm:text-sm text-[#4C647D] leading-relaxed max-w-2xl">
                {statusMeta.description}
              </p>
            </div>
          </div>

          {/* Expected Pickup Date Panel */}
          <div className="rounded-2xl bg-gradient-to-br from-[#FBF6E8] via-white to-[#EAF4FC]/70 border border-[#E7D39C] p-4 sm:p-5 space-y-2">
            <div className="flex items-center justify-between gap-2 text-xs font-bold text-[#9A721F]">
              <span className="inline-flex items-center gap-1.5">
                <Calendar className="w-4 h-4 shrink-0" />
                <span>{copy.expectedPickupLabel}</span>
              </span>
              <span className="text-[11px] font-extrabold text-[#0F2740] whitespace-nowrap">
                {pickupCue}
              </span>
            </div>
            <div
              className="text-lg sm:text-xl font-extrabold text-[#0F2740] tabular-nums"
              data-testid="expected-pickup-date"
            >
              {formattedPickupDate}
            </div>
            <div className="flex items-center gap-1.5 text-xs text-[#4C647D]">
              <Building2 className="w-3.5 h-3.5 text-[#2574B5] shrink-0" />
              <span className="truncate">{order.branchName[lang]}</span>
            </div>
          </div>
        </div>
      </section>

      {/* Main 2-Column Content: Connected Timeline + Product Information */}
      <div className="grid grid-cols-1 lg:grid-cols-[1.15fr_0.85fr] gap-6 items-start">
        <OrderTimeline
          timeline={order.timeline}
          currentIndex={order.statusIndex}
          delivered={order.delivered}
          lang={lang}
        />

        {/* Order Details & Product Specifications */}
        <section
          aria-label={copy.detailsTitle}
          className="mido-track-card rounded-3xl p-5 sm:p-7 space-y-5"
        >
          <div className="flex items-start justify-between gap-3">
            <div>
              <h2 className="text-lg sm:text-xl font-extrabold text-[#0F2740]">
                {copy.detailsTitle}
              </h2>
              <p className="text-xs sm:text-sm text-[#4C647D] mt-0.5">
                {copy.detailsSubtitle}
              </p>
            </div>
            <div className="w-10 h-10 rounded-2xl bg-[#EAF4FC] border border-[#D5E6F5] text-[#2574B5] flex items-center justify-center shrink-0">
              <Eye className="w-5 h-5" />
            </div>
          </div>

          <dl className="divide-y divide-[#E7F0F9]">
            {specRows.map((row) => (
              <div
                key={row.label}
                className="py-3 first:pt-1 last:pb-1 flex items-baseline justify-between gap-4"
              >
                <dt className="text-xs sm:text-sm font-semibold text-[#4C647D] shrink-0">
                  {row.label}
                </dt>
                <dd
                  className={`text-xs sm:text-sm font-bold text-[#0F2740] text-end break-words ${
                    row.mono ? 'mido-track-mono' : ''
                  }`}
                >
                  {row.value}
                </dd>
              </div>
            ))}
          </dl>

          <div className="rounded-2xl bg-[#F6FAFE] border border-[#DCEAF7] p-3.5 flex items-start gap-2.5 text-xs text-[#4C647D] leading-relaxed">
            <ShieldCheck className="w-4 h-4 text-[#2574B5] shrink-0 mt-0.5" />
            <span>{copy.privacyNote}</span>
          </div>
        </section>
      </div>
    </div>
  );
};
