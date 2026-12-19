# সেরা বিজনেস হাব | Sera Business Hub

বাংলা ও ইংরেজি (Bilingual) সমর্থিত আধুনিক ব্যবসা ব্যবস্থাপনা ওয়েব অ্যাপ্লিকেশন। এটি ডেস্কটপ ও মোবাইল ব্রাউজারে ব্যবহার করা যায় এবং PWA হিসেবে সরাসরি অ্যাপের মতো ইনস্টল করা যায়।

## মূল ফিচারসমূহ (Features)

- **ড্যাশবোর্ড ও ইনভেন্টরি (Dashboard & Inventory):** পণ্যের স্টক, ক্রয়মূল্য, বিক্রয়মূল্য, মাসিক বিক্রি, লাভ ও বাকি হিসাবের লাইভ ওভারভিউ।
- **পেমেন্ট মেথড সাপোর্ট (Cash, bKash, Nagad & Due):**
  - পণ্য বিক্রির সময় পরিমাণ নির্বাচন ও পেমেন্ট মেথড (**Cash**, **bKash**, **Nagad**, **Due**) বাছাই।
  - বিকাশ/নগদ পেমেন্টে দোকানের নির্ধারিত নম্বর প্রদর্শন, কপি বাটন, TrxID সংরক্ষণ এবং স্বয়ংক্রিয়ভাবে **বিকাশ/নগদ এজেন্ট** ও **ড্যাশবোর্ড পেমেন্ট কার্ডে** হিসাব যুক্ত হওয়া।
  - কম্পিউটার সার্ভিস, কার্ড/ফটো প্রিন্ট এবং বাকি খাতা পরিশোধে পেমেন্ট মেথড ট্র্যাকিং।
  - **Settings** থেকে দোকানের বিকাশ ও নগদ নম্বর (`Personal` / `Merchant` / `Agent`) সংরক্ষণের সুবিধা।
- **মাসিক বিক্রয় রিপোর্ট (Bengali PDF Report):** `jsPDF` ও `html2canvas` ব্যবহার করে পরিষ্কার বাংলা ও ইংরেজি ফন্টে পেমেন্ট মেথডসহ মাসিক বিক্রয় ও লাভের PDF ডাউনলোড।
- **কম্পিউটার সার্ভিস, স্কুল-কলেজ ও প্রিন্ট মডিউল:** কম্পিউটার সার্ভিস, প্রিন্ট অর্ডার, কাস্টম প্রশ্নসহ শিক্ষার্থী তথ্য এবং Word (`.doc`/`.docx`) ফাইল প্রিন্টিং হিসাব।
- **বিকাশ ও নগদ এজেন্ট + বাকি খাতা:** কাস্টমারের লেনদেন (Cash In, Cash Out, Payment, Send Money) এবং বাকি/পরিশোধ ব্যবস্থাপনা।
- **বারকোড থেকে দাম ও ছবি খোঁজা:** ক্যামেরা, ইমেজ ফাইল বা কোড লিখে নিজের ইনভেন্টরি এবং অনলাইন ডাটাবেস/Google-এ পণ্যের দাম ও ছবি খোঁজা।
- **জেলাভিত্তিক অনলাইন পণ্য তালিকা:** Settings থেকে **আমার পণ্য অনলাইনে দেখান** চালু করে নির্বাচিত জেলার অনলাইন ক্যাটালগে পণ্য প্রকাশ।
- **ক্লাউড স্টোরেজ (Cloud Storage):** প্রতি ফাইল সর্বোচ্চ ৫০ MB ও মোট ১০ GB শেয়ার্ড কোটায় ফোল্ডার তৈরি, ফাইল আপলোড, প্রিভিউ, ডাউনলোড ও ৭ দিনের শেয়ার লিংক (`/cloud/` ও সাইডবার মডিউল)।
- **AI Agent (Jarvis):** ব্যবসার ডেটা বিশ্লেষণ, বাকি তাগাদা, ফাইল/রসিদ/ছবি বিশ্লেষণ, লাইভ ওয়েব সার্চ, দীর্ঘমেয়াদী মেমোরি, সিকিউরিটি চেকলিস্ট ও ওয়ার্কস্পেসের সব মডিউল সরাসরি কন্ট্রোল করার ক্ষমতা।
- **অ্যাডমিন প্যানেল (Admin Panel):**
  - প্রথমবার চালুর সময় পাসকোড সেটআপ অথবা Verified Google Admin অ্যাকাউন্ট দিয়ে সুরক্ষিত প্রবেশ।
  - সাইট নোটিশ ব্যানার ও মেইনটেন্যান্স মোড কন্ট্রোল, Cloud Upload/AI/Online Catalog ফিচার টগল, ক্লাউড ফাইল ও শেয়ার লিংক মডারেশন, ব্যবসার JSON ব্যাকআপ এবং অ্যাক্টিভিটি লগ।

## লোকাল সেটআপ ও চালানো (Local Setup)

1. রিপোজিটরি ক্লোন বা ডাউনলোড করে ডিপেন্ডেন্সি ইনস্টল করুন:
   ```bash
   npm install
   ```
2. `.env.example` কপি করে `.env` ফাইল তৈরি করুন এবং প্রয়োজনীয় এনভায়রনমেন্ট ভেরিয়েবল দিন:
   - `PORT=3000`
   - `GEMINI_API_KEY` (Jarvis AI Agent চালানোর জন্য)
   - `FIREBASE_API_KEY` (Firebase Authentication, Firestore ও Storage ব্যবহারের জন্য)
   - `ADMIN_EMAIL` (অ্যাডমিন Google অ্যাকাউন্ট ইমেইল)
   - `ADMIN_PASSCODE` (ঐচ্ছিক: নির্ধারিত সার্ভার অ্যাডমিন পাসকোড; খালি রাখলে UI থেকে প্রথমবার পাসকোড সেট করা যাবে)
3. সার্ভার চালু করুন:
   ```bash
   npm start
   ```
   ব্রাউজারে `http://localhost:3000` ওপেন করুন।

## অ্যাপ ইনস্টল (PWA)

- **PC:** Chrome বা Edge-এ সাইট খুলে address bar-এর Install আইকন অথবা browser menu থেকে **Install app** নির্বাচন করুন।
- **Android:** Chrome-এর menu থেকে **Install app** বা **Add to Home screen** নির্বাচন করুন।
- **iPhone/iPad:** Safari-তে Share চাপুন, তারপর **Add to Home Screen** নির্বাচন করুন।

## ডেপ্লয় ও Service Worker

Service worker ব্যবহারের জন্য অ্যাপটি HTTPS-এ পরিবেশন করুন (ডেভেলপমেন্টে `localhost` সমর্থিত)। বিস্তারিত Cloud Storage সেটআপের জন্য `CLOUD-STORAGE-SETUP.md` দেখুন।

## বারকোড খোঁজা

বারকোড পেজে ক্যামেরা স্ক্যান সমর্থিত না হলে নম্বরটি হাতে লিখুন। নিজের পণ্যের সংরক্ষিত বিক্রয়মূল্য ও ছবি দেখতে পণ্য যোগ করার সময় বারকোড দিন অথবা পণ্যের সারির **বারকোড সেট** বোতামে নম্বরটি যোগ করুন।

## জেলার অনলাইন পণ্য তালিকা (Firestore Rules)

অনলাইন তালিকাটি পাবলিক হওয়ায় Firebase Firestore Rules-এ `onlineProducts` collection-এর জন্য নিচের নিয়মটি আপনার বর্তমান নিয়মের সাথে যোগ করুন:

```text
match /onlineProducts/{listingId} {
  allow read: if true;
  allow create: if request.auth != null
    && request.resource.data.ownerUid == request.auth.uid
    && request.resource.data.keys().hasAll([
      "ownerUid", "sourceProductId", "district", "name", "category",
      "sellPrice", "stock", "img", "createdAt", "updatedAt"
    ])
    && request.resource.data.keys().hasOnly([
      "ownerUid", "sourceProductId", "district", "name", "category",
      "sellPrice", "stock", "img", "createdAt", "updatedAt"
    ]);
  allow update: if request.auth != null
    && resource.data.ownerUid == request.auth.uid
    && request.resource.data.ownerUid == request.auth.uid
    && request.resource.data.keys().hasAll([
      "ownerUid", "sourceProductId", "district", "name", "category",
      "sellPrice", "stock", "img", "createdAt", "updatedAt"
    ])
    && request.resource.data.keys().hasOnly([
      "ownerUid", "sourceProductId", "district", "name", "category",
      "sellPrice", "stock", "img", "createdAt", "updatedAt"
    ]);
  allow delete: if request.auth != null
    && resource.data.ownerUid == request.auth.uid;
}
```
