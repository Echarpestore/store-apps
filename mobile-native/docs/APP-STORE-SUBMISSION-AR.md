# بيانات App Store Connect — echarpe و Glow (جاهزة للنسخ)

كل الخانات دي بتتحط في App Store Connect → التطبيق → App Store → iOS App 1.0.
اللغة الأساسية: **Arabic**. الصور في `store-assets/ios-screenshots/` (مقاس 6.9" = 1320×2868، JPEG من غير شفافية).

## مشترك للتطبيقين

| الخانة | القيمة |
|---|---|
| Category (أساسي) | Shopping |
| Category (ثانوي) | Lifestyle |
| Price | Free |
| Availability | Egypt (أو كل الدول لو حابب) |
| Age Rating | 4+ — كل الأسئلة «None/No». الشات مع فريق المحل بس، مش بين العملاء، فمفيش User Generated Content. مفيش متصفح ويب مفتوح |
| Copyright | 2026 echarpe |
| Support URL | https://www.echarpe.store/atelier/ (فيها واتساب والفروع) |
| Marketing URL | https://www.echarpe.store/ |
| Sign-in required | Yes — حساب التجربة تحت |
| Content Rights | لا يحتوي محتوى طرف تالت بدون حقوق |
| Export compliance | اتجاوب في البيلد (`ITSAppUsesNonExemptEncryption = NO`) |

## echarpe

- **Bundle ID:** `store.echarpe.loyalty` — SKU: `echarpe-loyalty`
- **Name (30):** `echarpe — إيشارب`
- **Subtitle (30):** `طرح ونادي عملاء وتجربة بالصور`
- **Privacy Policy URL:** https://www.echarpe.store/loyalty/privacy.html
- **Keywords (100):** `طرح,طرحة,حجاب,ايشارب,إيشارب,شيفون,لينن,كينار,نقاط,عروض,تسوق,موضة,محجبات,ستايل,ألوان,مصر`
- **Promotional Text (170):** `جديد: اعرفي الألوان اللي بتليق عليكِ، واطلبي الطرحة من الفيديو مباشرة — والدفع عند الاستلام أو من الفرع.`
- **Description:**

```
تطبيق إيشارب بيجمع التسوق ونادي العملاء في مكان واحد.

• نقاطك وكودك للكاشير: اعرضي الكود في أي فرع واجمعي نقاط مع كل شراء.
• المجموعة كلها بألوانها: صور القماش نفسه والسعر على طول.
• ألوانك: أسئلة بسيطة (وصورة لو حبيتي — بتتحلل على موبايلك) تقولك الألوان اللي بتليق عليكِ.
• اطلبي من الفيديو: شوفي الطرحة في فيديو والمس عليها عشان تطلبيها بلونها.
• جرّبي الطرحة على صورتك بالذكاء الاصطناعي — بعد موافقتك بس، والنتيجة تقريبية.
• شات مع ستايلستك: بترشّحلك وتضيف الطرحة لسلتك.
• استلام من الفرع (الرحاب · مدينتي · سيتي سنتر) أو توصيل للبيت.
• إشعارات العروض وحالة طلبك (اختياري).
• تقدري تحذفي حسابك وبياناتك من جوه التطبيق في أي وقت.

التطبيق محتاج إنترنت. النقاط والعروض حسب شروط المحل.
```

- **What's New (1.0):** `أول نسخة لآيفون.`

## Glow

- **Bundle ID:** `store.echarpe.glow` — SKU: `echarpe-glow`
- **Name (30):** `Glow — نادي العملاء`
- **Subtitle (30):** `نقاطك وطلباتك وتجربة الطرح`
- **Privacy Policy URL:** https://www.echarpe.store/glow/privacy.html
- **Keywords (100):** `طرح,طرحة,حجاب,جلو,نقاط,مكافآت,عروض,تسوق,موضة,محجبات,ستايل,ألوان,كارت,فواتير,مصر`
- **Promotional Text (170):** `كارت Glow معاكِ دايمًا: نقاطك ورصيد مكافآتك وكودك للكاشير — وجرّبي الطرحة على صورتك قبل ما تطلبي.`
- **Description:**

```
Glow هو كارت نادي العملاء بتاعك على الموبايل.

• كارت العضوية وكودك للكاشير ونقاطك ورصيد مكافآتك.
• كل فواتيرك ومشترياتك في مكان واحد.
• تصفّحي المنتجات وجهّزي سلتك: استلام من الفرع أو توصيل للبيت.
• ألوانك: اعرفي الألوان اللي بتليق عليكِ.
• جرّبي الطرحة على صورتك بالذكاء الاصطناعي — بعد موافقتك بس، والنتيجة تقريبية.
• شات مع الفريق وتقييم زيارتك.
• إشعارات العروض (اختياري).
• حذف الحساب من جوه التطبيق في أي وقت.

التطبيق محتاج إنترنت. المكافآت والعروض حسب شروط المحل.
```

- **What's New (1.0):** `أول نسخة لآيفون.`

## App Privacy (نفس الإجابات للتطبيقين)

«Do you or your third-party partners collect data from this app?» → **Yes**.
لكل نوع تحت: Used for tracking = **No** · Linked to the user = **Yes** · Purpose = **App Functionality** بس.

| القسم | النوع | ليه |
|---|---|---|
| Contact Info | Name | اسم العميلة في الحساب والطلبات |
| Contact Info | Phone Number | الدخول والطلبات |
| Contact Info | Physical Address | عنوان التوصيل لما تختار توصيل |
| User Content | Photos or Videos | تجربة الطرحة (بعد الموافقة) وصور الشات |
| User Content | Customer Support | رسائل الشات مع الفريق |
| Purchases | Purchase History | الفواتير والنقاط |
| Identifiers | User ID | رقم الحساب |
| Identifiers | Device ID | توكن الإشعارات |

مفيش: Location، Contacts، Health، Financial Info (الدفع عند الاستلام/في الفرع)، Browsing، Search، Diagnostics، Advertising. نفس اللي في `PrivacyInfo.xcprivacy` جوه التطبيق.

## App Review Information

- **Contact:** الاسم ورقمك والإيميل `Ezisite.support@gmail.com`.
- **Demo account:** اعمل عميلة تجريبية من الكاشير (مثلاً «Apple Review») برقم موبايل مخصص للمراجعة ورقم سري ٤ أرقام، وحطلها شوية نقاط. **ما تستخدمش رقم عميلة حقيقية.**
  - User name: رقم الموبايل · Password: الرقم السري.
- **Notes (بالإنجليزي — انسخها):**

```
This is the customer club app of echarpe, a scarf store with branches in Egypt.
It sells physical goods only; payment is cash on delivery or at the branch (no in-app digital goods).

Sign in: enter the demo phone number, then the 4-digit PIN from the "Sign-in" fields above.

Features to review:
- Home: membership card, points and the barcode shown to the cashier.
- Shop: browse products, add to cart, choose branch pickup or home delivery.
- "ألوانك" (Your colours): a short quiz; an optional photo is analysed on the device only.
- Video: tap a product chip on a video to order it through the chat.
- Try-on: before any photo is sent, the app asks for explicit permission and names the
  AI provider (Google Gemini). Cancelling sends nothing. Consent can be revoked in Account.
- Chat with the store team (staff only, no user-to-user content).
- Push notifications are optional and asked for only after sign-in.
- Account deletion: Account tab → "حذف حسابي وبياناتي" → confirm with the PIN.
  Web: https://www.echarpe.store/loyalty/delete-account.html

Native features: push notifications (APNs), camera/photo picker, native share sheet,
haptics, and local storage of the try-on cache, which is cleared on logout.
```

لـ Glow نفس النص، وغيّر أول سطر لـ `This is Glow, the customer club app of echarpe…` ورابط الحذف لـ `https://www.echarpe.store/glow/delete-account.html`.

## صور الشاشة

| التطبيق | الملفات | الترتيب |
|---|---|---|
| echarpe | `store-assets/ios-screenshots/echarpe/echarpe-ios-69-1..6.jpg` | النادي · الألوان · التجربة · الشات · الاستلام · التسجيل |
| Glow | `store-assets/ios-screenshots/glow/glow-ios-69-1..4.jpg` | الكارت · التجربة · السلة · التقييم |

ارفعها في خانة **iPhone 6.9" Display**. Apple بتصغّرها للمقاسات الأصغر لوحدها. مفيش iPad لأن التطبيق آيفون بس.
