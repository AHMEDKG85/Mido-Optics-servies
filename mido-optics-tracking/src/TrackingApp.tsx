import React, { useEffect, useState } from 'react';
import {
  AlertCircle,
  CalendarClock,
  Eye,
  EyeOff,
  Globe,
  KeyRound,
  Layers,
  Loader2,
  LockKeyhole,
  SearchCheck,
  ShieldCheck,
} from 'lucide-react';
import './tracking-theme.css';
import { MidoLogo } from './MidoLogo';
import { OrderDashboard } from './OrderDashboard';
import { sanitizeTrackingCodeInput, TRACKING_COPY } from './i18n';
import type {
  PublicTrackedOrder,
  TrackingHealthResponse,
  TrackingLanguage,
  TrackingVerifyResponse,
} from './types';

const LANG_STORAGE_KEY = 'mido_tracking_lang';

function resolveInitialLanguage(): TrackingLanguage {
  if (typeof window === 'undefined') return 'ar';
  try {
    const queryLang = new URLSearchParams(window.location.search).get('lang');
    if (queryLang === 'en' || queryLang === 'ar') return queryLang;
    const saved = window.localStorage.getItem(LANG_STORAGE_KEY);
    if (saved === 'en' || saved === 'ar') return saved;
  } catch {
    // Ignore storage read failures
  }
  return 'ar';
}

function resolveInitialCodeFromQuery(): string {
  if (typeof window === 'undefined') return '';
  try {
    const raw =
      new URLSearchParams(window.location.search).get('code') ||
      new URLSearchParams(window.location.search).get('order') ||
      '';
    return sanitizeTrackingCodeInput(raw);
  } catch {
    return '';
  }
}

export const TrackingApp: React.FC = () => {
  const [lang, setLang] = useState<TrackingLanguage>(resolveInitialLanguage);
  const [trackingCode, setTrackingCode] = useState<string>(resolveInitialCodeFromQuery);
  const [pin, setPin] = useState<string>('');
  const [showPin, setShowPin] = useState<boolean>(false);
  const [submitting, setSubmitting] = useState<boolean>(false);
  const [errorBanner, setErrorBanner] = useState<{ ar: string; en: string } | null>(null);
  const [verifiedOrder, setVerifiedOrder] = useState<PublicTrackedOrder | null>(null);
  const [sandboxEnabled, setSandboxEnabled] = useState<boolean>(false);

  const copy = TRACKING_COPY[lang];

  useEffect(() => {
    try {
      window.localStorage.setItem(LANG_STORAGE_KEY, lang);
    } catch {
      // Ignore storage write failures
    }
    if (typeof document !== 'undefined') {
      document.documentElement.lang = lang;
      document.documentElement.dir = lang === 'ar' ? 'rtl' : 'ltr';
    }
  }, [lang]);

  useEffect(() => {
    let active = true;
    fetch('/api/track/health', { method: 'GET', cache: 'no-store' })
      .then((res) => (res.ok ? (res.json() as Promise<TrackingHealthResponse>) : null))
      .then((data) => {
        if (!active || !data) return;
        setSandboxEnabled(Boolean(data.sandboxEnabled));
      })
      .catch(() => {
        // Ignore health probe failure until user submits verification form
      });
    return () => {
      active = false;
    };
  }, []);

  const toggleLanguage = () => {
    setLang((prev) => (prev === 'ar' ? 'en' : 'ar'));
  };

  const handleReset = () => {
    setVerifiedOrder(null);
    setPin('');
    setShowPin(false);
    setErrorBanner(null);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanedCode = sanitizeTrackingCodeInput(trackingCode);
    const cleanedPin = pin.trim();

    if (!cleanedCode) {
      setErrorBanner({
        ar: TRACKING_COPY.ar.emptyCodeError,
        en: TRACKING_COPY.en.emptyCodeError,
      });
      return;
    }

    if (!/^[A-Z0-9-]{4,24}$/.test(cleanedCode)) {
      setErrorBanner({
        ar: TRACKING_COPY.ar.invalidCodeError,
        en: TRACKING_COPY.en.invalidCodeError,
      });
      return;
    }

    if (!/^[A-Za-z0-9]{4,12}$/.test(cleanedPin)) {
      setErrorBanner({
        ar: TRACKING_COPY.ar.invalidPinError,
        en: TRACKING_COPY.en.invalidPinError,
      });
      return;
    }

    setErrorBanner(null);
    setSubmitting(true);

    try {
      const response = await fetch('/api/track/verify', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json',
        },
        body: JSON.stringify({
          trackingCode: cleanedCode,
          pin: cleanedPin,
        }),
      });

      const payload = (await response.json()) as TrackingVerifyResponse;
      if (!response.ok || !payload.ok) {
        const msg =
          !payload.ok && payload.error
            ? payload.error
            : {
                ar: TRACKING_COPY.ar.networkError,
                en: TRACKING_COPY.en.networkError,
              };
        setErrorBanner(msg);
        return;
      }

      setVerifiedOrder(payload.order);
      setPin('');
      setShowPin(false);
    } catch {
      setErrorBanner({
        ar: TRACKING_COPY.ar.networkError,
        en: TRACKING_COPY.en.networkError,
      });
    } finally {
      setSubmitting(false);
    }
  };

  const fillSandboxOrder = (sampleCode: string, samplePin: string) => {
    setTrackingCode(sampleCode);
    setPin(samplePin);
    setErrorBanner(null);
  };

  return (
    <div
      dir={copy.dir}
      lang={lang}
      className="mido-track-shell flex flex-col justify-between"
    >
      {/* Top Navigation Bar */}
      <header className="sticky top-0 z-30 bg-white/90 backdrop-blur-md border-b border-[#DCEAF7]">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-3">
          <MidoLogo subtitle={copy.brandSubtitle} />

          <button
            type="button"
            onClick={toggleLanguage}
            aria-label={copy.switchLangAria}
            className="min-h-[44px] px-3.5 sm:px-4 rounded-2xl border border-[#D5E6F5] bg-[#F6FAFE] hover:bg-[#EAF4FC] hover:border-[#C9A24B] text-[#0F2740] text-xs sm:text-sm font-bold inline-flex items-center gap-2 transition-colors cursor-pointer whitespace-nowrap shrink-0"
          >
            <Globe className="w-4 h-4 text-[#2574B5]" />
            <span>{copy.switchLangLabel}</span>
          </button>
        </div>
      </header>

      {/* Main Content Canvas */}
      <main className="flex-1 w-full max-w-6xl mx-auto px-4 sm:px-6 py-8 sm:py-12">
        {verifiedOrder ? (
          <OrderDashboard
            order={verifiedOrder}
            lang={lang}
            onReset={handleReset}
          />
        ) : (
          <div className="grid grid-cols-1 lg:grid-cols-[1.08fr_0.92fr] gap-8 lg:gap-12 items-center">
            {/* Welcoming Editorial Column */}
            <section
              className="mido-animate-in space-y-6"
            >
              <div className="space-y-3">
                <div className="text-xs font-extrabold tracking-[0.18em] uppercase text-[#9A721F]">
                  {copy.heroEyebrow}
                </div>
                <h1 className="mido-display-heading text-3xl sm:text-4xl lg:text-[2.65rem] font-extrabold text-[#0F2740] leading-[1.2] text-balance">
                  {copy.heroTitle}
                </h1>
                <p className="text-sm sm:text-base text-[#4C647D] leading-relaxed max-w-xl">
                  {copy.heroSubtitle}
                </p>
              </div>

              <div className="mido-gold-rule max-w-xs" aria-hidden="true" />

              {/* Three Concise Atelier Assurances */}
              <ul className="space-y-4">
                {copy.trustItems.map((item, index) => {
                  const Icon = index === 0 ? ShieldCheck : index === 1 ? Layers : CalendarClock;
                  return (
                    <li key={item.title} className="flex items-start gap-3.5">
                      <div className="w-10 h-10 rounded-2xl bg-white border border-[#DCEAF7] shadow-xs flex items-center justify-center shrink-0 text-[#2574B5]">
                        <Icon className="w-5 h-5" />
                      </div>
                      <div className="min-w-0">
                        <h2 className="text-sm sm:text-base font-bold text-[#0F2740]">
                          {item.title}
                        </h2>
                        <p className="text-xs sm:text-sm text-[#4C647D] leading-relaxed mt-0.5">
                          {item.detail}
                        </p>
                      </div>
                    </li>
                  );
                })}
              </ul>
            </section>

            {/* Verification Form Card */}
            <section
              style={{ animationDelay: '70ms' }}
              aria-label={copy.formHeading}
              className="mido-animate-in mido-track-card rounded-3xl overflow-hidden"
            >
              <div className="h-1.5 w-full bg-gradient-to-r from-[#0F2740] via-[#2574B5] to-[#C9A24B]" />
              <div className="p-6 sm:p-8 space-y-6">
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <h2 className="text-xl sm:text-2xl font-extrabold text-[#0F2740]">
                      {copy.formHeading}
                    </h2>
                    <p className="text-xs sm:text-sm text-[#4C647D] mt-1">
                      {copy.formSubheading}
                    </p>
                  </div>
                  <div className="w-11 h-11 rounded-2xl bg-[#FBF6E8] border border-[#E7D39C] text-[#9A721F] flex items-center justify-center shrink-0">
                    <LockKeyhole className="w-5 h-5" />
                  </div>
                </div>

                <form onSubmit={(e) => void handleSubmit(e)} className="space-y-4" noValidate>
                  <div className="space-y-1.5">
                    <label
                      htmlFor="tracking-code"
                      className="block text-xs sm:text-sm font-bold text-[#0F2740]"
                    >
                      {copy.trackingCodeLabel}
                    </label>
                    <input
                      id="tracking-code"
                      name="trackingCode"
                      type="text"
                      dir="ltr"
                      autoComplete="off"
                      spellCheck={false}
                      value={trackingCode}
                      onChange={(e) => {
                        setTrackingCode(sanitizeTrackingCodeInput(e.target.value));
                        if (errorBanner) setErrorBanner(null);
                      }}
                      placeholder={copy.trackingCodePlaceholder}
                      className="w-full min-h-[48px] px-4 rounded-2xl border border-[#D5E6F5] bg-[#F6FAFE] focus:bg-white focus:border-[#2574B5] focus:ring-3 focus:ring-[#2574B5]/15 focus:outline-none text-sm sm:text-base font-bold mido-track-mono text-[#0F2740] placeholder:text-[#8FA5BA] transition-colors"
                    />
                  </div>

                  <div className="space-y-1.5">
                    <label
                      htmlFor="tracking-pin"
                      className="block text-xs sm:text-sm font-bold text-[#0F2740]"
                    >
                      {copy.pinLabel}
                    </label>
                    <div className="relative flex items-center">
                      <input
                        id="tracking-pin"
                        name="pin"
                        type={showPin ? 'text' : 'password'}
                        dir="ltr"
                        inputMode="numeric"
                        autoComplete="one-time-code"
                        maxLength={12}
                        value={pin}
                        onChange={(e) => {
                          setPin(e.target.value.replace(/\s+/g, '').slice(0, 12));
                          if (errorBanner) setErrorBanner(null);
                        }}
                        placeholder={copy.pinPlaceholder}
                        className="w-full min-h-[48px] pl-12 pr-12 rounded-2xl border border-[#D5E6F5] bg-[#F6FAFE] focus:bg-white focus:border-[#2574B5] focus:ring-3 focus:ring-[#2574B5]/15 focus:outline-none text-sm sm:text-base font-bold mido-track-mono text-[#0F2740] placeholder:text-[#8FA5BA] transition-colors"
                      />
                      <KeyRound
                        className="w-4 h-4 text-[#B88B2E] absolute left-4 pointer-events-none"
                        aria-hidden="true"
                      />
                      <button
                        type="button"
                        onClick={() => setShowPin((prev) => !prev)}
                        aria-label={showPin ? copy.hidePinAria : copy.showPinAria}
                        className="absolute right-1 min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl text-[#4C647D] hover:text-[#0F2740] cursor-pointer"
                      >
                        {showPin ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                      </button>
                    </div>
                  </div>

                  {errorBanner && (
                    <div
                      role="alert"
                      className="rounded-2xl border border-rose-200 bg-rose-50 px-4 py-3 text-xs sm:text-sm font-semibold text-rose-800 flex items-start gap-2.5"
                    >
                      <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-rose-600" />
                      <span>{errorBanner[lang]}</span>
                    </div>
                  )}

                  <button
                    type="submit"
                    disabled={submitting}
                    className="w-full min-h-[50px] px-5 rounded-2xl bg-[#0F2740] hover:bg-[#163657] active:scale-[0.99] text-white text-sm sm:text-base font-bold inline-flex items-center justify-center gap-2.5 shadow-md shadow-[#0F2740]/15 border border-[#C9A24B]/50 transition-all cursor-pointer disabled:opacity-65 disabled:cursor-not-allowed"
                  >
                    {submitting ? (
                      <>
                        <Loader2 className="w-4 h-4 animate-spin text-[#F5E1A4]" />
                        <span>{copy.submitLoading}</span>
                      </>
                    ) : (
                      <>
                        <SearchCheck className="w-4 h-4 text-[#F5E1A4]" />
                        <span>{copy.submitIdle}</span>
                      </>
                    )}
                  </button>
                </form>

                {sandboxEnabled && (
                  <div className="pt-4 border-t border-[#E7F0F9] space-y-2.5">
                    <p className="text-[11px] font-semibold text-[#4C647D]">
                      {copy.sandboxNotice}
                    </p>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                      <button
                        type="button"
                        onClick={() => fillSandboxOrder('MDO-2048', '4829')}
                        className="min-h-[40px] px-3 py-2 rounded-xl border border-[#D5E6F5] bg-[#F6FAFE] hover:border-[#C9A24B] text-[11px] font-bold text-[#0F2740] text-start transition-colors cursor-pointer"
                      >
                        <div>{copy.sandboxTryInProgress}</div>
                        <div className="mido-track-mono text-[10px] text-[#4C647D]" dir="ltr">
                          PIN: 4829
                        </div>
                      </button>
                      <button
                        type="button"
                        onClick={() => fillSandboxOrder('MDO-3190', '7315')}
                        className="min-h-[40px] px-3 py-2 rounded-xl border border-[#E7D39C] bg-[#FBF6E8]/70 hover:border-[#C9A24B] text-[11px] font-bold text-[#0F2740] text-start transition-colors cursor-pointer"
                      >
                        <div>{copy.sandboxTryReady}</div>
                        <div className="mido-track-mono text-[10px] text-[#9A721F]" dir="ltr">
                          PIN: 7315
                        </div>
                      </button>
                    </div>
                  </div>
                )}
              </div>
            </section>
          </div>
        )}
      </main>

      {/* Minimal Boutique Footer */}
      <footer className="border-t border-[#DCEAF7] bg-white/75">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 py-4 flex flex-wrap items-center justify-between gap-2 text-[11px] sm:text-xs text-[#4C647D]">
          <span>{copy.footerCopyright}</span>
          <span className="inline-flex items-center gap-1.5 font-semibold text-[#0F2740]">
            <ShieldCheck className="w-3.5 h-3.5 text-[#B88B2E]" />
            <span>{copy.footerSecurity}</span>
          </span>
        </div>
      </footer>
    </div>
  );
};
