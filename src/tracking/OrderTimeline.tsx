import React from 'react';
import {
  Check,
  ClipboardCheck,
  Clock3,
  Glasses,
  Layers,
  PackageCheck,
  Sparkles,
} from 'lucide-react';
import { formatTimelineTimestamp, TRACKING_COPY } from './i18n';
import type { OrderStepKey, TrackingLanguage, TrackingTimelineStep } from './types';

interface OrderTimelineProps {
  timeline: TrackingTimelineStep[];
  currentIndex: number;
  delivered: boolean;
  lang: TrackingLanguage;
}

function getStepIcon(step: Exclude<OrderStepKey, 'delivered'>) {
  switch (step) {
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
  }
}

export const OrderTimeline: React.FC<OrderTimelineProps> = ({
  timeline,
  currentIndex,
  delivered,
  lang,
}) => {
  const copy = TRACKING_COPY[lang];
  const effectiveIndex = delivered ? timeline.length : currentIndex;
  const progressPercent = delivered
    ? 100
    : Math.round(((Math.min(currentIndex, timeline.length - 1) + 1) / timeline.length) * 100);

  return (
    <section
      aria-label={copy.progressTitle}
      className="mido-track-card rounded-3xl p-5 sm:p-7 flex flex-col gap-5"
    >
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 className="text-lg sm:text-xl font-extrabold text-[#0F2740]">
            {copy.progressTitle}
          </h2>
          <p className="text-xs sm:text-sm text-[#4C647D] mt-0.5">
            {copy.progressSubtitle}
          </p>
        </div>
        <span className="mido-track-mono text-sm font-bold text-[#9A721F] bg-[#FBF6E8] border border-[#E7D39C] rounded-xl px-3 py-1.5 tabular-nums shrink-0">
          {progressPercent}%
        </span>
      </div>

      {/* Connected progress rail summary */}
      <div
        className="flex justify-start h-2 w-full rounded-full bg-[#EAF4FC] overflow-hidden border border-[#D5E6F5]"
        role="progressbar"
        aria-valuenow={progressPercent}
        aria-valuemin={0}
        aria-valuemax={100}
      >
        <div
          className="mido-progress-fill h-full rounded-full bg-gradient-to-r from-[#2574B5] via-[#66AEE6] to-[#C9A24B]"
          style={{ width: `${progressPercent}%` }}
        />
      </div>

      {/* Connected vertical milestones */}
      <ol className="relative space-y-0" data-testid="order-timeline">
        {timeline.map((item, idx) => {
          const isCompleted = delivered ? true : idx < effectiveIndex;
          const isCurrent = !delivered && idx === effectiveIndex;
          const isLast = idx === timeline.length - 1;
          const StepIcon = getStepIcon(item.step);
          const stepMeta = copy.steps[item.step];
          const formattedTime = formatTimelineTimestamp(item.completedAt, lang);

          return (
            <li
              key={item.step}
              style={{ animationDelay: `${idx * 55}ms` }}
              data-step-state={isCompleted ? 'completed' : isCurrent ? 'current' : 'upcoming'}
              className="mido-animate-in relative flex gap-3.5 sm:gap-4 pb-6 last:pb-0"
            >
              {/* Node + Connector Rail */}
              <div className="flex flex-col items-center shrink-0">
                <div
                  className={`w-10 h-10 sm:w-11 sm:h-11 rounded-2xl flex items-center justify-center border transition-colors ${
                    isCompleted
                      ? 'bg-[#0F2740] border-[#0F2740] text-[#F5E1A4] shadow-sm'
                      : isCurrent
                      ? 'bg-gradient-to-br from-[#FBF6E8] to-[#EAF4FC] border-[#C9A24B] text-[#9A721F] ring-4 ring-[#C9A24B]/15'
                      : 'bg-[#F6FAFE] border-[#D5E6F5] text-[#8FA5BA]'
                  }`}
                >
                  {isCompleted ? (
                    <Check className="w-5 h-5" strokeWidth={2.4} />
                  ) : (
                    <StepIcon className="w-5 h-5" strokeWidth={2} />
                  )}
                </div>
                {!isLast && (
                  <div
                    aria-hidden="true"
                    className={`w-0.5 flex-1 my-1.5 rounded-full transition-colors ${
                      isCompleted
                        ? 'bg-gradient-to-b from-[#0F2740] to-[#C9A24B]'
                        : isCurrent
                        ? 'bg-gradient-to-b from-[#C9A24B] to-[#D5E6F5]'
                        : 'bg-[#DCEAF7]'
                    }`}
                  />
                )}
              </div>

              {/* Milestone Copy */}
              <div
                className={`flex-1 min-w-0 rounded-2xl px-4 py-3 border transition-colors ${
                  isCurrent
                    ? 'bg-[#FBF6E8]/70 border-[#E7D39C]'
                    : isCompleted
                    ? 'bg-[#F6FAFE] border-[#DCEAF7]'
                    : 'bg-white border-slate-100'
                }`}
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3
                    className={`text-sm sm:text-base font-bold leading-snug ${
                      isCompleted || isCurrent ? 'text-[#0F2740]' : 'text-[#6A8299]'
                    }`}
                  >
                    {stepMeta.title}
                  </h3>
                  <span
                    className={`text-[11px] font-bold tracking-wide whitespace-nowrap ${
                      isCompleted
                        ? 'text-[#0F2740]'
                        : isCurrent
                        ? 'text-[#9A721F]'
                        : 'text-[#8FA5BA]'
                    }`}
                  >
                    {isCompleted
                      ? copy.stepCompleted
                      : isCurrent
                      ? copy.stepCurrent
                      : copy.stepUpcoming}
                  </span>
                </div>

                <p
                  className={`text-xs sm:text-[13px] mt-1 leading-relaxed ${
                    isCompleted || isCurrent ? 'text-[#3F566D]' : 'text-[#8FA5BA]'
                  }`}
                >
                  {stepMeta.description}
                </p>

                <div className="mt-2 flex items-center gap-1.5 text-[11px] text-[#5B748C] mido-track-mono">
                  <Clock3 className="w-3.5 h-3.5 shrink-0 text-[#B88B2E]" />
                  <span>{formattedTime || copy.pendingTimestamp}</span>
                </div>
              </div>
            </li>
          );
        })}
      </ol>
    </section>
  );
};
