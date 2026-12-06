import type {
  OpticalUsageCategory,
  OrderStepKey,
  TrackingLanguage,
} from './types';

export interface TrackingCopy {
  dir: 'rtl' | 'ltr';
  brandSubtitle: string;
  switchLangLabel: string;
  switchLangAria: string;
  heroEyebrow: string;
  heroTitle: string;
  heroSubtitle: string;
  trustItems: Array<{ title: string; detail: string }>;
  formHeading: string;
  formSubheading: string;
  trackingCodeLabel: string;
  trackingCodePlaceholder: string;
  pinLabel: string;
  pinPlaceholder: string;
  showPinAria: string;
  hidePinAria: string;
  submitIdle: string;
  submitLoading: string;
  emptyCodeError: string;
  invalidCodeError: string;
  invalidPinError: string;
  networkError: string;
  sandboxNotice: string;
  sandboxTryInProgress: string;
  sandboxTryReady: string;
  dashboardKicker: string;
  orderNumberLabel: string;
  orderDateLabel: string;
  expectedPickupLabel: string;
  branchLabel: string;
  trackAnotherOrder: string;
  currentStatusLabel: string;
  progressTitle: string;
  progressSubtitle: string;
  stepCompleted: string;
  stepCurrent: string;
  stepUpcoming: string;
  pendingTimestamp: string;
  detailsTitle: string;
  detailsSubtitle: string;
  categoryLabel: string;
  frameModelLabel: string;
  frameColorLabel: string;
  lensSpecLabel: string;
  usageLabel: string;
  quantityLabel: string;
  craftNoteLabel: string;
  privacyNote: string;
  footerCopyright: string;
  footerSecurity: string;
  categories: Record<OpticalUsageCategory, string>;
  usageLabels: Record<'distance' | 'reading', string>;
  steps: Record<
    OrderStepKey,
    {
      title: string;
      shortLabel: string;
      description: string;
    }
  >;
}

export const TRACKING_COPY: Record<TrackingLanguage, TrackingCopy> = {
  ar: {
    dir: 'rtl',
    brandSubtitle: 'بوابة متابعة الطلبات الخاصة',
    switchLangLabel: 'English',
    switchLangAria: 'Switch interface to English (LTR)',
    heroEyebrow: 'خدمة كونسيرج البصريات',
    heroTitle: 'أهلاً بك في متابعة طلبات MIDO OPTICS',
    heroSubtitle:
      'تحقق من حالة تجهيز نظارتك لحظة بلحظة باستخدام رمز التتبع ورمز التحقق الشخصي المدونين في إيصال طلبك.',
    trustItems: [
      {
        title: 'تحقق خاص ومشفّر',
        detail: 'وصول محصور لطلبك فقط عبر رمز التتبع وكود PIN دون عرض أي بيانات شخصية.',
      },
      {
        title: 'تحديثات معمل العدسات',
        detail: 'متابعة دقيقة لكل مرحلة من استلام الطلب وحتى المعايرة النهائية.',
      },
      {
        title: 'موعد استلام واضح',
        detail: 'معرفة التاريخ المتوقع للاستلام وجاهزية نظارتك في الفرع فور اكتمالها.',
      },
    ],
    formHeading: 'تتبع حالة طلبك',
    formSubheading: 'أدخل رمز التتبع ورمز التحقق PIN للاطلاع على التفاصيل',
    trackingCodeLabel: 'رمز تتبع الطلب',
    trackingCodePlaceholder: 'MDO-2048',
    pinLabel: 'رمز التحقق (PIN)',
    pinPlaceholder: '•••• (4-8)',
    showPinAria: 'إظهار رمز التحقق',
    hidePinAria: 'إخفاء رمز التحقق',
    submitIdle: 'عرض حالة الطلب',
    submitLoading: 'جاري التحقق بأمان...',
    emptyCodeError: 'يرجى إدخال رمز تتبع الطلب أولاً.',
    invalidCodeError: 'رمز التتبع يجب أن يتكون من 4 إلى 24 حرفاً أو رقماً باللغة الإنجليزية.',
    invalidPinError: 'رمز التحقق PIN يجب أن يكون من 4 إلى 12 خانة بدون مسافات.',
    networkError: 'تعذر الاتصال بخدمة المتابعة حالياً. تأكد من الاتصال بالإنترنت وأعد المحاولة.',
    sandboxNotice: 'وضع المعاينة التجريبي — جرب أحد الطلبين التاليين:',
    sandboxTryInProgress: 'تحت التجهيز (MDO-2048)',
    sandboxTryReady: 'جاهز للاستلام (MDO-3190)',
    dashboardKicker: 'تم التحقق من الطلب بأمان',
    orderNumberLabel: 'رقم الطلب',
    orderDateLabel: 'تاريخ الطلب',
    expectedPickupLabel: 'الموعد المتوقع للاستلام',
    branchLabel: 'فرع الاستلام',
    trackAnotherOrder: 'متابعة طلب آخر',
    currentStatusLabel: 'الحالة الحالية للطلب',
    progressTitle: 'مراحل تجهيز النظارة',
    progressSubtitle: 'خط زمني مباشر لمراحل الفحص والعدسات والتركيب في المعمل',
    stepCompleted: 'مكتملة',
    stepCurrent: 'المرحلة الحالية',
    stepUpcoming: 'قادمة',
    pendingTimestamp: 'بانتظار الانتقال لهذه المرحلة',
    detailsTitle: 'تفاصيل الطلب والمنتج',
    detailsSubtitle: 'المواصفات الفنية المسجلة لإطارك وعدساتك',
    categoryLabel: 'الفئة',
    frameModelLabel: 'موديل الإطار',
    frameColorLabel: 'اللون والتشطيب',
    lensSpecLabel: 'مواصفات العدسات',
    usageLabel: 'نوع الاستخدام',
    quantityLabel: 'الكمية',
    craftNoteLabel: 'ملاحظات التجهيز',
    privacyNote:
      'لخصوصيتك، تعرض هذه البوابة حالة الطلب ومواصفات المنتج فقط دون كشف أرقام الهواتف أو العناوين أو السجلات الخاصة.',
    footerCopyright: 'MIDO OPTICS — بوابة متابعة الطلبات المستقلة',
    footerSecurity: 'اتصال محمي بالتحقق الثنائي لرمز التتبع وPIN',
    categories: {
      distance: 'نظارة طبية',
      reading: 'نظارة قراءة',
      sunglasses: 'نظارة شمسية',
      accessory: 'إكسسوارات بصرية',
      other: 'منتج بصري',
    },
    usageLabels: {
      distance: 'مسافات / استخدام يومي',
      reading: 'قراءة ومسافات قريبة',
    },
    steps: {
      received: {
        title: 'تم استلام الطلب',
        shortLabel: 'استلام الطلب',
        description: 'تم تأكيد طلبك ومراجعة مواصفات الإطار والعدسات في جدول التجهيز.',
      },
      lenses_ordered: {
        title: 'تم طلب العدسات من المعمل',
        shortLabel: 'طلب العدسات',
        description: 'يجري الآن تحضير العدسات وفق القياسات والمواصفات البصرية المطلوبة.',
      },
      lenses_arrived: {
        title: 'وصول وفحص العدسات',
        shortLabel: 'وصول العدسات',
        description: 'وصلت العدسات إلى المعمل وتمت مطابقتها لمعايير النقاء والحماية.',
      },
      fitting: {
        title: 'جاري قص وتركيب النظارة',
        shortLabel: 'التركيب والمعايرة',
        description: 'يقوم فني البصريات بقص العدسات بدقة وتثبيتها ومعايرة استقامة الإطار.',
      },
      ready: {
        title: 'النظارة جاهزة للاستلام',
        shortLabel: 'جاهزة للاستلام',
        description: 'تم اجتياز فحص الجودة النهائي! نظارتك بانتظارك في البوتيك للاستلام.',
      },
      delivered: {
        title: 'تم تسليم الطلب بنجاح',
        shortLabel: 'تم التسليم',
        description: 'تم تسليم نظارتك بنجاح. نتمنى لك رؤية واضحة ومريحة دائماً مع MIDO OPTICS.',
      },
    },
  },
  en: {
    dir: 'ltr',
    brandSubtitle: 'Private Order Concierge',
    switchLangLabel: 'العربية',
    switchLangAria: 'التبديل إلى اللغة العربية (RTL)',
    heroEyebrow: 'ATELIER OPTICAL TRACKING',
    heroTitle: 'Welcome to MIDO OPTICS Order Tracking',
    heroSubtitle:
      'Follow every precision step of your eyewear crafting journey using the tracking code and personal PIN on your order receipt.',
    trustItems: [
      {
        title: 'PIN-Protected Private Access',
        detail: 'Orders open strictly after verified code + PIN matching with zero private PII exposed.',
      },
      {
        title: 'Live Optical Lab Milestones',
        detail: 'Real-time visibility from frame intake and lens crafting to final fitting.',
      },
      {
        title: 'Clear Pickup Readiness',
        detail: 'Know your expected pickup date and when your eyewear passes final inspection.',
      },
    ],
    formHeading: 'Verify Your Order',
    formSubheading: 'Enter your receipt tracking code and PIN to view live progress',
    trackingCodeLabel: 'Order Tracking Code',
    trackingCodePlaceholder: 'e.g. MDO-2048',
    pinLabel: 'Verification PIN',
    pinPlaceholder: '4–8 digit receipt PIN',
    showPinAria: 'Show verification PIN',
    hidePinAria: 'Hide verification PIN',
    submitIdle: 'Track My Order',
    submitLoading: 'Verifying securely...',
    emptyCodeError: 'Please enter your order tracking code first.',
    invalidCodeError: 'Tracking code must be 4–24 alphanumeric characters or hyphens.',
    invalidPinError: 'Verification PIN must be 4–12 characters without spaces.',
    networkError: 'Unable to reach tracking verification right now. Please check your connection and retry.',
    sandboxNotice: 'Preview Sandbox Mode — test a verified order:',
    sandboxTryInProgress: 'In Progress (MDO-2048)',
    sandboxTryReady: 'Ready for Pickup (MDO-3190)',
    dashboardKicker: 'VERIFIED PRIVATE ORDER VIEW',
    orderNumberLabel: 'Order Number',
    orderDateLabel: 'Order Date',
    expectedPickupLabel: 'Expected Pickup Date',
    branchLabel: 'Pickup Boutique',
    trackAnotherOrder: 'Track Another Order',
    currentStatusLabel: 'Current Order Status',
    progressTitle: 'Crafting & Fitting Timeline',
    progressSubtitle: 'Step-by-step progress through our optical laboratory',
    stepCompleted: 'Completed',
    stepCurrent: 'In Progress',
    stepUpcoming: 'Upcoming',
    pendingTimestamp: 'Awaiting milestone completion',
    detailsTitle: 'Order & Product Details',
    detailsSubtitle: 'Recorded frame and optical lens specifications',
    categoryLabel: 'Category',
    frameModelLabel: 'Frame Model',
    frameColorLabel: 'Finish & Color',
    lensSpecLabel: 'Lens Specification',
    usageLabel: 'Optical Usage',
    quantityLabel: 'Quantity',
    craftNoteLabel: 'Atelier Note',
    privacyNote:
      'For your privacy, only order milestones and eyewear specifications are shown here—never personal phone numbers, addresses, or internal records.',
    footerCopyright: 'MIDO OPTICS — Standalone Order Tracking Portal',
    footerSecurity: 'Secured with server-side PIN verification',
    categories: {
      distance: 'Optical Eyeglasses',
      reading: 'Reading Eyewear',
      sunglasses: 'Luxury Sunglasses',
      accessory: 'Optical Accessory',
      other: 'Eyewear Order',
    },
    usageLabels: {
      distance: 'Distance / Everyday Wear',
      reading: 'Reading / Close Focus',
    },
    steps: {
      received: {
        title: 'Order Received & Confirmed',
        shortLabel: 'Order Received',
        description: 'Your eyewear specification has been registered and scheduled with our optical atelier.',
      },
      lenses_ordered: {
        title: 'Lenses Ordered from Lab',
        shortLabel: 'Lenses Ordered',
        description: 'Your custom optical lenses are being prepared to exact prescription tolerances.',
      },
      lenses_arrived: {
        title: 'Lenses Arrived & Verified',
        shortLabel: 'Lab Inspection',
        description: 'Lenses have arrived at our workshop and passed optical clarity inspection.',
      },
      fitting: {
        title: 'Precision Edging & Fitting',
        shortLabel: 'Frame Fitting',
        description: 'Our master optician is mounting, balancing, and calibrating your lenses.',
      },
      ready: {
        title: 'Ready for Boutique Pickup',
        shortLabel: 'Ready for Pickup',
        description: 'Final inspection complete! Your eyewear is polished, packaged, and ready at the boutique.',
      },
      delivered: {
        title: 'Order Delivered',
        shortLabel: 'Delivered',
        description: 'Your eyewear has been handed over. Thank you for choosing MIDO OPTICS.',
      },
    },
  },
};

export function formatLocalizedIsoDate(isoDate: string, lang: TrackingLanguage): string {
  if (!isoDate || !/^\d{4}-\d{2}-\d{2}/.test(isoDate)) {
    return lang === 'ar' ? 'يُحدد لاحقاً' : 'To be confirmed';
  }
  const [yearStr, monthStr, dayStr] = isoDate.slice(0, 10).split('-');
  const year = Number(yearStr);
  const month = Number(monthStr);
  const day = Number(dayStr);
  const dateObj = new Date(Date.UTC(year, month - 1, day, 12, 0, 0));
  if (Number.isNaN(dateObj.getTime())) return isoDate;

  try {
    return new Intl.DateTimeFormat(lang === 'ar' ? 'ar-EG' : 'en-US', {
      weekday: 'short',
      year: 'numeric',
      month: 'short',
      day: 'numeric',
      timeZone: 'UTC',
    }).format(dateObj);
  } catch {
    return isoDate;
  }
}

export function formatTimelineTimestamp(ms: number | null, lang: TrackingLanguage): string {
  if (!ms || !Number.isFinite(ms)) return '';
  try {
    return new Intl.DateTimeFormat(lang === 'ar' ? 'ar-EG' : 'en-US', {
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    }).format(new Date(ms));
  } catch {
    return '';
  }
}

export function getPickupStatusBanner(
  expectedPickupDate: string,
  statusIndex: number,
  delivered: boolean,
  lang: TrackingLanguage
): string {
  if (delivered) {
    return lang === 'ar' ? 'تم الاستلام' : 'Picked Up';
  }
  if (statusIndex >= 4) {
    return lang === 'ar' ? 'جاهزة للاستلام الآن' : 'Ready for Pickup Today';
  }
  if (!expectedPickupDate) {
    return lang === 'ar' ? 'قيد التحديث' : 'Schedule Updating';
  }
  return lang === 'ar' ? 'قيد التجهيز في الموعد' : 'On Schedule';
}

export function sanitizeTrackingCodeInput(raw: string): string {
  return raw.toUpperCase().replace(/[^A-Z0-9-]/g, '').slice(0, 24);
}
