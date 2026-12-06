import React from 'react';

interface MidoLogoProps {
  subtitle: string;
}

export const MidoLogo: React.FC<MidoLogoProps> = ({ subtitle }) => {
  return (
    <div className="flex items-center gap-3 min-w-0">
      <div
        className="w-11 h-11 rounded-2xl bg-[#0F2740] border border-[#C9A24B]/60 shadow-sm flex items-center justify-center shrink-0"
        aria-hidden="true"
      >
        <svg viewBox="0 0 64 64" className="w-7 h-7" fill="none">
          <defs>
            <linearGradient id="midoGoldStroke" x1="8" y1="16" x2="56" y2="48" gradientUnits="userSpaceOnUse">
              <stop offset="0%" stopColor="#F5E1A4" />
              <stop offset="50%" stopColor="#C9A24B" />
              <stop offset="100%" stopColor="#9E7824" />
            </linearGradient>
          </defs>
          <circle cx="20.5" cy="34" r="9.5" stroke="url(#midoGoldStroke)" strokeWidth="2.8" />
          <circle cx="43.5" cy="34" r="9.5" stroke="url(#midoGoldStroke)" strokeWidth="2.8" />
          <path
            d="M30 33c1.2-2.2 2.8-2.2 4 0"
            stroke="url(#midoGoldStroke)"
            strokeWidth="2.6"
            strokeLinecap="round"
          />
          <path
            d="M11 33 16.5 18h6"
            stroke="#9BD0F5"
            strokeWidth="2.4"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <path
            d="M53 33 47.5 18h-6"
            stroke="#9BD0F5"
            strokeWidth="2.4"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      </div>
      <div className="min-w-0">
        <div
          className="text-base sm:text-lg font-extrabold tracking-[0.14em] text-[#0F2740] leading-tight whitespace-nowrap"
          dir="ltr"
        >
          MIDO <span className="text-[#B88B2E]">OPTICS</span>
        </div>
        <div className="text-[11px] sm:text-xs font-medium text-[#4C647D] truncate">
          {subtitle}
        </div>
      </div>
    </div>
  );
};
