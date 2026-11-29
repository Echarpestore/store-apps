# Privacy implementation inputs — not a published privacy policy

The source shows the following data paths. Final declarations must be checked against the deployed backend, Firebase configuration, Gemini service terms and the business's actual retention/deletion process. This file does not invent retention periods or promise deletion which is not implemented.

| Data | Observed purpose/location | Required owner/engineering confirmation |
|---|---|---|
| Customer name and phone | Customer records, login, order/chat/customer association | Legal controller/contact, lawful use, verification, retention and deletion policy |
| Login PIN / device credential | Current client reads `loyaltyPin`; credit spending additionally enrolls a device key | Replace client-only PIN comparison with server identity verification, rate limits and per-customer authorization without breaking existing POS/web flows |
| Points, credit, invoices, orders | Firestore/customer/store operations | Retained accounting records versus deletable personal profile data; access boundaries |
| Messages and attached images | Customer/staff chat, Firestore-backed data | Actual expiry jobs/retention, recipient access and request handling |
| Chosen face/product images | Sent to a callable function, which calls Google Gemini image generation | Provider disclosure, explicit permission before transfer, actual provider/backend retention, regional processing and deletion commitments |
| Generated previews and face cache | Existing TryOn localStorage/IndexedDB; native share uses app cache | Adapter clears local TryOn keys/database and share cache on logout; exported copies belong to the destination selected by the user |
| FCM registration token / installation identifiers | Notification delivery with Firebase/APNs and branded customer token arrays | Data safety/App Privacy SDK disclosures, permission choices, rotation, logout, server cleanup and account deletion |
| Diagnostics | Existing client/server logs and installed SDK behavior | Verify redaction, collection settings and actual retention before declaring diagnostics practices |

The adapter does not add advertising, tracking, location collection or contact access. That observation about this change is not a statement that the entire deployed service collects no other data. Native Firebase auto-init is configured off until registration is requested; the actual released SDK behavior and dependencies must be reviewed as part of device QA.

The in-app AI dialog names **Google Gemini**, describes the image transfer and offers accept/cancel before the callable invocation. Consent is session-only and reset on logout; account settings can revoke consent for future transfers. This is implemented in mobile copies only. Revocation does not retract an already-sent request or delete server records.

## Required privacy policy content

Provide the real legal business identity and contact, data categories/purposes, service providers, image handling and retention, user rights, deletion request verification and processing, legally retained data, notification choices and the effective date. Do not promise that images never leave the phone: the AI generation route sends images to the server and Google Gemini.

Account deletion must remove or appropriately anonymize the customer's personal data and revoke active sessions/notifications. A Firebase anonymous-auth UID is not by itself the customer account. Never implement deletion by trusting a phone number supplied by a caller. Require a verified identity and protect another customer's data, active balances and required financial records.

Apple requires an in-app account deletion path for apps supporting account creation. Google Play requires an in-app path and a public web resource for deletion requests. Apple also requires disclosure and explicit permission when personal data is shared with third-party AI. Final acceptance is determined by the stores.

Official references checked 2026-09-23:

- https://developer.apple.com/support/offering-account-deletion-in-your-app/
- https://support.google.com/googleplay/android-developer/answer/13327111?hl=en
- https://developer.apple.com/app-store/review/guidelines/ (sections 5.1.1 and 5.1.2)
- https://developer.apple.com/news/?id=ey6d8onl
