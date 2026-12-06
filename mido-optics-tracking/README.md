# MIDO OPTICS — Standalone Order Tracking Portal

موقع تتبع طلبات **MIDO OPTICS** المستقل للعملاء (مبني بـ **React + Tailwind CSS + Vercel Serverless Functions + Firebase Realtime Database**)، ومربوط أوتوماتيكياً مع نظام إدارة المحل الرئيسي بدون كشف أي بيانات حساسة للعملاء أو شاشات الإدارة.

Independent, free-tier customer order-tracking portal built with **React**, **Tailwind CSS**, **Vercel Serverless Functions**, and **Firebase Realtime Database**, securely synchronized with the main store dashboard.

---

## المميزات / Features

- واجهة فاخرة بألوان **الأبيض والذهبي والأزرق الفاتح** مع شعار MIDO OPTICS.
- دعم كامل للغة **العربية (RTL)** و**الإنجليزية (LTR)** مع زر تبديل فوري.
- التحقق عبر **كود التتبع (`MDO-XXXXXXXX`) + رمز التحقق السري (`PIN`)**.
- عرض رقم الطلب، تاريخه، موعد الاستلام المتوقع، تفاصيل النظارة والعدسات، وخط زمني تفاعلي لمراحل التجهيز.
- **مزامنة لحظية مع نظام المحل**: يستقبل نقطة `POST /api/track/sync` تلقائياً تحديثات الطلبات والمراحل الجديدة من نظام المحل بعد تجزئة الـ PIN بالمتصفح وحذف أي بيانات شخصية (مثل رقم الهاتف أو السعر أو مقاس النظر).

---

## متغيرات البيئة المطلوبة على Vercel / Vercel Environment Variables

أضف هذه المتغيرات داخل **Vercel Project Settings -> Environment Variables** (انظر `.env.example`):

1. `FIREBASE_DATABASE_URL`
   رابط قاعدة بيانات Firebase Realtime Database (مثال: `https://your-project-default-rtdb.firebaseio.com`).
2. `FIREBASE_SERVICE_ACCOUNT_JSON` (أو `FIREBASE_DATABASE_SECRET`)
   مفتاح حساب الخدمة (Service Account JSON) أو مفتاح قاعدة البيانات للكتابة والقراءة الآمنة من الخادم فقط.
3. `DISABLE_TRACKING_SANDBOX`
   اضبطه على `true` في الإنتاج بعد ربط Firebase Realtime Database.
4. إعدادات التحقق من مزامنة المحل:
   - `STORE_FIREBASE_PROJECT_ID` (الافتراضي: `gen-lang-client-0555694047` للتحقق من توكن إدارة المحل)
   - `MIDO_SYNC_SECRET` (اختياري — سر مشترك إضافي إذا كنت تستخدمه في خادم المحل)
   - `TRACKING_SYNC_ADMIN_EMAILS` (اختياري — قائمة إيميلات الإدارة المفصولة بفاصلة)

---

## طريقة الرفع على GitHub والربط مع المحل / GitHub Upload & Store Sync

1. ارفع جميع ملفات هذا المجلد إلى المستودع:
   `https://github.com/AHMEDKG85/mido-optics-tracking`
2. انشر المشروع على **Vercel** (يعمل تلقائياً عبر `vercel.json`) وتأكد من إضافة متغيرات البيئة أعلاه ونشر قواعد `database.rules.json` في Firebase Realtime Database (`".read": false, ".write": false`).
3. افتح **برنامج المحل الرئيسي ← الإعدادات ← ربط موقع تتبع الطلبات المستقل (MIDO OPTICS Tracking)**:
   - أدخل رابط موقع التتبع على Vercel (مثال: `https://mido-optics-tracking.vercel.app`).
   - اضغط **حفظ جميع الإعدادات** ثم **مزامنة جميع الطلبات مع موقع التتبع الآن**.
   - بعدها سيُحدَّث موقع التتبع تلقائياً مع كل طلب جديد أو ترقية مرحلة، وسيُرسَل كود التتبع والـ PIN ورابط الموقع المستقل تلقائياً في رسائل الواتساب والفواتير.
