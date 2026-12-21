# সেরা বিজনেস হাব — নতুন APK ফোল্ডার (`sera-business-hub-apk`)

এই নতুন ফোল্ডারে **সেরা বিজনেস হাব** এর সম্পূর্ণ রেডি Android APK প্রজেক্ট, বিল্ড স্ক্রিপ্ট ও GitHub Actions অটো-বিল্ড ফাইল রাখা হয়েছে।

> **গুরুত্বপূর্ণ নোট:** এই AI Studio সার্ভারের ভেতরে Java (JDK), Gradle ও Android SDK না থাকায় সরাসরি এখানে কম্পাইল করা `.apk` বাইনারি তৈরি করা সম্ভব নয়। নিচের যেকোনো একটি সহজ পদ্ধতিতে **২ মিনিটেই আসল ইনস্টলযোগ্য `.apk` ফাইল** তৈরি করতে পারবেন।

---

## পদ্ধতি ১: GitHub Actions (সবচেয়ে সহজ — কোনো কম্পিউটার বা VS Code লাগবে না)

1. আপনার প্রজেক্টটি একটি **GitHub Repository**-তে পুশ করুন (`.github/workflows/build-android-apk.yml` ও `sera-business-hub-apk/` ফোল্ডারসহ)।
2. GitHub-এ **Actions** ট্যাবে যান → **Build Android APK** সিলেক্ট করুন → **Run workflow** বাটনে ক্লিক করুন।
3. চাইলে `app_home_url` ঘরে আপনার লাইভ ওয়েবসাইটের `https://...` লিংক দিন।
4. ~২ মিনিট পর নিচে **Artifacts** থেকে **`SeraBusinessHub-debug-apk`** ডাউনলোড করুন — এর ভেতরেই আসল ইনস্টলযোগ্য `app-debug.apk` থাকবে।

---

## পদ্ধতি ২: PWABuilder (কোড ছাড়াই সরাসরি সাইন করা `.apk`)

1. আপনার লাইভ HTTPS লিংক (যেমন `https://businesshisab.pages.dev/`) কপি করুন।
2. ব্রাউজারে **https://www.pwabuilder.com/** খুলুন এবং আপনার লিংক দিয়ে Start করুন।
3. **Package for stores → Android → Generate Package** ক্লিক করলে সরাসরি সাইন করা `.apk` ও `.aab` ডাউনলোড হবে।

---

## পদ্ধতি ৩: কম্পিউটারে Android Studio বা Gradle দিয়ে বিল্ড

1. JDK 17 ও Android SDK Platform 35 ইনস্টল করুন (অথবা এই `sera-business-hub-apk` ফোল্ডারটি **Android Studio**-তে Open করুন)।
2. **Windows:** `build-apk.bat` ডাবল-ক্লিক করুন।
3. **Linux / macOS:** টার্মিনালে চালান:
   ```bash
   chmod +x build-apk.sh
   ./build-apk.sh
   ```
   (চাইলে নির্দিষ্ট লাইভ লিংক দিতে পারেন: `./build-apk.sh https://your-site.pages.dev/`)
4. বিল্ড শেষ হলে আসল APK পাওয়া যাবে এখানে:
   ```
   sera-business-hub-apk/output/SeraBusinessHub-debug.apk
   ```

---

## ফোল্ডারে যা যা আছে

- `app/` — `MainActivity.java`, `AndroidManifest.xml`, `build.gradle`, আইকন ও রিসোর্স ফাইল
- `build.gradle`, `settings.gradle`, `gradle.properties` — Gradle 8.9 ও SDK 35 রেডি কনফিগারেশন
- `build-apk.bat` / `build-apk.sh` — এক-ক্লিক APK বিল্ড স্ক্রিপ্ট
- `github-workflow/build-android-apk.yml` — অটোমেটিক ক্লাউড বিল্ড ওয়ার্কফ্লোর কপি
