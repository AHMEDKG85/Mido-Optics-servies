# MIDO OPTICS — Standalone Order Tracking Portal

موقع تتبع طلبات **MIDO OPTICS** المستقل للعملاء (مبني بـ **React + Tailwind CSS + Vercel Serverless Functions + Firebase Realtime Database**)، ومربوط أوتوماتيكياً مع نظام إدارة المحل الرئيسي بدون كشف أي بيانات حساسة للعملاء أو شاشات الإدارة.

Independent, free-tier customer order-tracking portal built with **React**, **Tailwind CSS**, **Vercel Serverless Functions**, and **Firebase Realtime Database**, securely synchronized with the main store dashboard.

---

## المميزات / Features

- واجهة فاخرة بألوان **الأبيض والذهبي والأزرق الفاتح** مع شعار MIDO OPTICS.
- دعم كامل للغة **العربية (RTL)** و**الإنجليزية (LTR)** مع زر تبديل فوري.
- التحقق عبر **رمز التتبع القصير (`MDO-XXXX`) + كلمة المرور السرية (`PIN`)**.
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

1. تأكد من استبدال الملفات القديمة في المستودع وحذف أي ملفات متبقية من نظام المحل (مثل `server.ts` و `OperationsApp.tsx` و `dist-tracker` و `pnpm-lock.yaml`) ثم ارفع محتويات هذا المجلد بالكامل (بما فيها `api/track` و `server/` و `src/` و `public/` و `vercel.json`) إلى المستودع:
   `https://github.com/AHMEDKG85/mido-optics-tracking`
2. انشر المشروع على **Vercel** (يعمل تلقائياً عبر `vercel.json`) وتأكد من إضافة متغيرات البيئة أعلاه ونشر قواعد `database.rules.json` في Firebase Realtime Database (`".read": false, ".write": false`).
3. رابط موقع التتبع مربوط افتراضياً داخل نظام المحل الرئيسي على:
   `https://mido-optics-servies-czf492mtx-ahmed-b7cd.vercel.app` (أو عدّله من الإعدادات داخل برنامج المحل إلى رابط Vercel الجديد لموقع التتبع)
   وعند إضافة أي عميل في نظام المحل، يتم توليد رمز تتبع قصير `MDO-XXXX` وكلمة مرور `PIN` وإرسالهما تلقائياً في رسالة الواتساب وفاتورة الكاشير.
