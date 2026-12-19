# Sera Business Hub — Android APK Build Guide

This Android Gradle project wraps **Sera Business Hub** in a hardware-accelerated Android WebView with:
- Service Worker instant offline & Stale-While-Revalidate speed caching (`sera-business-hub-v80`)
- Camera (Barcode Scanner & Jarvis Vision), Microphone (Jarvis Voice), and File Upload support
- Native intent routing for `bKash` (`bkash://`), `Nagad` (`nagad://`), `tel:`, and `mailto:`
- Pull-to-refresh and hardware Back button navigation

## Option 1: Free Automatic Build on GitHub Actions (No Android Studio Needed)
1. Push this project to a GitHub repository (make sure `.github/workflows/build-android-apk.yml` is included).
2. Open the **Actions** tab on GitHub -> select **Build Android APK** -> click **Run workflow**.
3. Wait ~2 minutes and download `SeraBusinessHub-debug-apk` from the workflow Artifacts.

## Option 2: Build APK Locally with Android Studio or Gradle
1. Open the `android-apk` folder in **Android Studio** (or install JDK 17 + Android SDK Platform 35).
2. Run:
   ```bash
   cd android-apk
   gradle assembleDebug
   ```
   Debug APK output: `android-apk/app/build/outputs/apk/debug/app-debug.apk`
3. For Google Play Store / Release APK, configure signing in `app/build.gradle` and run `gradle assembleRelease`.

## Option 3: Instant Trusted Web Activity (TWA) APK via PWABuilder
1. Deploy your live website on HTTPS (e.g. Cloudflare Pages `https://businesshisab.pages.dev/`).
2. Visit **https://www.pwabuilder.com/** and enter your live HTTPS URL.
3. Click **Package for stores -> Android -> Generate Package** to download a signed `.apk` and `.aab` immediately.
