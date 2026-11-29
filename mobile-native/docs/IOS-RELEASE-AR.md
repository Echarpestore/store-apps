# رفع echarpe و Glow على App Store — اللي جاهز واللي فاضل

## جاهز (اتعمل)
- مشروعين iOS (Capacitor 8.5.2، iOS 15+): `store.echarpe.loyalty` و `store.echarpe.glow`.
- أيقونة 1024 + شاشة بداية (Splash) للتطبيقين بنفس شكل أندرويد.
- آيفون بس (مش آيباد) وعمودي بس — عشان Apple ما تطلبش صور آيباد.
- `ITSAppUsesNonExemptEncryption = false` — مفيش سؤال التشفير كل رفعة.
- Push (APS development في Debug و production في Release)، PrivacyInfo، نصوص إذن الكاميرا والصور.
- التطبيقين متسجلين في Firebase كـ Apple apps (Customer FEEDBACK).
- المشروع جوه repo الموقع نفسه: `Echarpestore/store-apps` → فولدر `mobile-native/`.
- Workflow **iOS → TestFlight** (`.github/workflows/ios-testflight.yml`): بياخد صفحات العميلات من الموقع نفسه (`loyalty`, `glow`, `pos`, `tryon`, `atelier`) وقت البناء، يبني على ماك GitHub ويرفع TestFlight بضغطة — من غير ماك. الـ repo عام فدقايق الماك ببلاش.
- Workflow **Native apps check** بيشتغل على أي PR يلمس التطبيق: يتأكد إن كل صفحة التطبيق بيفتحها موجودة جوه البيلد (زي «غرفة القياس»)، وإن الإعدادات اللي Apple بتراجعها سليمة.
- `PrivacyInfo.xcprivacy` كامل (البيانات اللي بتتجمع، ومفيش تتبع).
- صور شاشة 6.9" جاهزة: `store-assets/ios-screenshots/` (6 لإيشارب و4 لـ Glow).
- كل خانات App Store Connect (الاسم، الوصف، الكلمات، الخصوصية، ملاحظات المراجع): `docs/APP-STORE-SUBMISSION-AR.md`.

## المطلوب منك (مرة واحدة)
1. **حساب Apple Developer** ($99/سنة) — developer.apple.com/programs. فردي دلوقتي، أو Organization لما رقم D-U-N-S يوصل (الاسم اللي هيظهر في المتجر هيبقى اسم الحساب).
2. **Team ID**: developer.apple.com → Membership details → Team ID (10 حروف).
3. **App IDs**: Certificates, IDs & Profiles → Identifiers → + → App IDs:
   - `store.echarpe.loyalty` و `store.echarpe.glow` — فعّل **Push Notifications** للاتنين.
4. **مفتاح APNs** (للإشعارات): Keys → + → Apple Push Notifications service → نزّل الـ `.p8` (بينزل مرة واحدة بس).
   ارفعه في Firebase → Project settings → Cloud Messaging → Apple app configuration → APNs Authentication Key (لكل تطبيق من الاتنين، نفس المفتاح).
5. **App Store Connect**: appstoreconnect.apple.com → Apps → + → New App مرتين:
   - echarpe — Bundle ID `store.echarpe.loyalty` — اللغة الأساسية Arabic — SKU: `echarpe-loyalty`
   - Glow — Bundle ID `store.echarpe.glow` — SKU: `echarpe-glow`
6. **مفتاح API للرفع**: App Store Connect → Users and Access → Integrations → App Store Connect API → + (Access: **Admin**) → نزّل `AuthKey_XXXX.p8` واكتب Key ID و Issuer ID.
7. **ملفات Firebase**: Firebase → Project settings → Your apps → Apple apps → كل تطبيق → `GoogleService-Info.plist`.
8. **الـ Secrets** في `Echarpestore/store-apps` → Settings → Secrets and variables → Actions → New repository secret
   (الـ Secrets مخفية حتى لو الـ repo عام، ومحدش من بره يقدر يشغّل الـ workflow):
   | الاسم | القيمة |
   |---|---|
   | `APPLE_TEAM_ID` | الـ Team ID |
   | `ASC_KEY_ID` | Key ID |
   | `ASC_ISSUER_ID` | Issuer ID |
   | `ASC_KEY_P8_B64` | base64 لملف AuthKey .p8 |
   | `ECHARPE_GOOGLESERVICE_PLIST_B64` | base64 لـ plist بتاع echarpe |
   | `GLOW_GOOGLESERVICE_PLIST_B64` | base64 لـ plist بتاع Glow |

   base64 على ويندوز (PowerShell):
   `[Convert]::ToBase64String([IO.File]::ReadAllBytes("C:\path\AuthKey_XXXX.p8")) | Set-Clipboard`

## الرفع
GitHub → Actions → **iOS → TestFlight** → Run workflow → اختار echarpe أو glow → Run.
بعد ~20 دقيقة النسخة تظهر في TestFlight. رقم البيلد بيزيد لوحده كل مرة.

## قبل ما تبعت للمراجعة (App Review)
- **حساب تجربة للمراجع**: رقم موبايل عميل تجريبي + الكود (Apple لازم تقدر تدخل). حطه في App Review Information.
- **صور الشاشة**: جاهزة في `store-assets/ios-screenshots/` — ارفعها في خانة iPhone 6.9".
- **رابط الخصوصية**: `https://www.echarpe.store/loyalty/privacy.html` و `https://www.echarpe.store/glow/privacy.html`.
- **حذف الحساب**: موجود جوه التطبيق + `delete-account.html` (Apple بتطلبه).
- **App Privacy** في App Store Connect: الاسم، الموبايل، المشتريات، معرّف الجهاز للإشعارات — مربوطة بالمستخدم، مش للتتبع.
- كل النصوص وإجابات App Privacy وملاحظات المراجع: `docs/APP-STORE-SUBMISSION-AR.md`.
