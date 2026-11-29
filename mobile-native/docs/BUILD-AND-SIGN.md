# Build and sign

## Toolchain

Use Node 22+, Python 3, JDK 21, Android SDK platform/build tools 36 and Android Studio Otter 2025.2.1+ for Android. Use macOS and Xcode 26+ for iOS (deployment target 15.0). Android minSdk is 24; targetSdk and compileSdk are 36. Dependencies are pinned in `package-lock.json`. Commit native projects when placing this deliverable in your own repository.

Run from the package root:

```bash
npm ci
npm run verify
npm run native:configure
npm run sync
```

`build` verifies the source snapshot, vendors existing customer assets into both apps, applies narrowly checked native hooks, and bundles the adapter. `sync` copies those files to the native platforms and resolves plugin declarations. Do not edit generated `www`, `public`, or generated Capacitor Gradle/SPM files. Edit `src`, `apps.config.json`, or the reviewed native project as appropriate.

The iOS project uses Swift Package Manager. Xcode must resolve packages online; this Linux environment did not resolve or compile the Swift packages. `npm ci` restores npm dependencies; it does not replace Xcode package resolution. Retain the resulting `Package.resolved` after the first successful native build.

## Firebase: four separate app registrations

Confirm the final bundle/package identifiers before registration. In Firebase project `customer-feedback-8ac1d`, create an Android and iOS registration for ECHARPE and another pair for Glow. Download the matching public client configuration files. Do not use a service-account JSON file.

```bash
node scripts/install-firebase.mjs echarpe android /absolute/path/echarpe-google-services.json
node scripts/install-firebase.mjs echarpe ios /absolute/path/echarpe-GoogleService-Info.plist
node scripts/install-firebase.mjs glow android /absolute/path/glow-google-services.json
node scripts/install-firebase.mjs glow ios /absolute/path/glow-GoogleService-Info.plist
npm run sync
```

The installer verifies project and app identifiers and adds the iOS plist to the Xcode resource phase. It does not publish anything. Enable Push Notifications for both Apple App IDs, configure the correct signing team/profiles, and upload the APNs authentication key in Firebase's Cloud Messaging settings. Keep the private APNs key and signing certificates in the owner's secure credential system.

Use staging/test customers to verify callable functions and Firestore access from native origins. If App Check or backend origin restrictions are enabled in the live project, configure native support deliberately; do not turn off production protections to make a test pass.

The public website Firebase runtime remains at 10.12.2. The native messaging plugin depends separately on current native Firebase SDKs and the npm Firebase peer dependency. Upgrading the website Firebase SDK requires a separate regression review; the runtime npm audit does not audit the vendored 10.12.2 bundle or backend rules.

## Android

Open `apps/echarpe/android` or `apps/glow/android` in Android Studio. Install SDK 36, choose JDK 21, sync Gradle, and run a debug build on a physical device. Camera access is requested when used; no broad storage permission is added. The FileProvider exposes only camera images and this adapter's share cache.

From the chosen app's Android directory:

```bash
./gradlew assembleDebug
```

For release, supply `ECHARPE_KEYSTORE_PATH`, `ECHARPE_KEYSTORE_PASSWORD`, `ECHARPE_KEY_ALIAS`, and `ECHARPE_KEY_PASSWORD` through a secure local environment/CI secret store. The same variable names apply when building each app; select that app's correct upload key. Do not commit passwords or a keystore. Enable Play App Signing in the owner's Play Console.

```bash
./gradlew bundleRelease
```

Expected output: `app/build/outputs/bundle/release/app-release.aab`. Confirm release signing with the platform tools and upload first to an internal testing track after the release requirements have passed. A generated file alone is not release approval.

## iOS

Open the selected `ios/App/App.xcodeproj`. Set the owner's Development Team, verify the bundle ID and signing profile, and resolve Swift packages. Push entitlements, notification callbacks, camera/photo usage strings, and the Filesystem required-reason manifest are included. Debug uses the development APNs environment; Release uses production. Confirm the signed entitlements after archiving.

Build to a physical iPhone and test camera, native share, initial/foreground/background push, and account switch. Choose Product → Archive for a Generic iOS Device, then validate and distribute through App Store Connect/TestFlight. Do not invent signing identities or export options in CI. There is no signed IPA in this handoff.

## Privacy, links and versioning

Set `privacyUrl` and `accountDeletionUrl` in `apps.config.json` only after their real HTTPS pages and account deletion flow work. These URLs become account-screen actions. `linkHosts` is intentionally empty: add only verified owned public hosts. Relative notification routes work without a public domain. Universal Links/App Links require domain association files, final signing identifiers and native entitlement/intent-filter setup; those cannot be completed for an unknown domain. Do not add arbitrary `allowNavigation` hosts or a remote `server.url`.

Increase Android `versionCode`/`versionName` and Xcode `CURRENT_PROJECT_VERSION`/`MARKETING_VERSION` for every release. Run `npm run verify`, `npm run sync`, browser smoke tests and the physical-device acceptance checklist after a reviewed update. Keep website/backend deployments separate and backward compatible with older installed app versions.

## Browser smoke tests

```bash
npx playwright install chromium
npm run test:browser
```

If Chromium is already installed, set `CHROMIUM_EXECUTABLE` to its absolute executable path. Tests abort all external network requests and mock Capacitor plugin responses. They do not prove native permissions, FCM delivery or server authorization.

## Official references checked 2026-09-23

- https://capacitorjs.com/docs/updating/8-0
- https://capacitorjs.com/docs/config
- https://capacitorjs.com/docs/apis/filesystem
- https://capawesome.io/docs/sdks/capacitor/firebase/cloud-messaging/
- https://firebase.google.com/docs/cloud-messaging/ios/get-started
- https://support.google.com/googleplay/android-developer/answer/11926878?hl=en
