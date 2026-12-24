# ফ্রি শক্তিশালী সার্ভার — সেরা বিজনেস হাব

অ্যাপটি Express + WebSocket + Firestore; লোকাল ফাইল স্টোরেজ ফ্রি সার্ভারে
অস্থায়ী (ephemeral), তাই শেয়ার্ড ডেটা Firestore-এই থাকতে হবে।

## সেরা পছন্দ: Google Cloud Run (বর্তমান AI Studio-ও এখানেই)
- ফ্রি/মাস (request-based, প্রতি billing account): **২০ লাখ request,
  180,000 vCPU-second, 360,000 GiB-second, 1 GiB North-America egress**।
- `cloudrun.yaml`: 1 vCPU, 1 GiB RAM, concurrency 80, min 0 (idle-এ খরচ ০),
  max 3 (বিলের ঝুঁকি সীমিত), startup CPU boost, `/health` probe।
- সতর্কতা: billing account লাগে; ফ্রি সীমা পেরোলে টাকা কাটতে পারে।
  তাই Budget alert (যেমন $1) + maxScale 3 অবশ্যই রাখুন।
- Keepalive ping দেবেন না — ফ্রি কোটা নষ্ট হয়; cold start-ই সস্তা।

## কার্ড ছাড়া পাবলিক লিংক: Render Free
- **0.1 CPU, 512 MB RAM, 750 instance-hour/মাস/workspace, 5 GB bandwidth**।
- 15 মিনিট idle থাকলে ঘুমায়, জাগতে ~1 মিনিট। `render.yaml` তৈরি।
- একটাই সার্ভিস 14 মিনিট পরপর ping করলে সারামাস জেগে থাকে
  (সর্বোচ্চ 744 ঘণ্টা < 750); দুটো জাগিয়ে রাখলে সীমা শেষ হয়ে
  মাসের বাকি সময় বন্ধ থাকবে।

## অন্যরা কেন নয়
- **Railway Free:** $5 usage credit/মাস, 1 vCPU/0.5 GB cap, idle-এ ঘুমায়;
  credit শেষ হলে বন্ধ। Trial $5 একবার, 30 দিন।
- **Vercel Hobby:** 100 GB transfer, 10 লাখ function, 4 CPU-hour — কিন্তু
  **শুধু personal/non-commercial**, দোকানের অ্যাপে ব্যবহার নিষেধ;
  WebSocket/লম্বা সার্ভারও মানানসই নয়।
- **Firebase Spark:** Firestore 50K read/20K write/20K delete প্রতিদিন,
  1 GiB; Hosting 10 GB, 360 MB/day। কিন্তু Cloud Functions/Storage
  Spark-এ নেই (Blaze লাগে) — তাই শুধু ডেটা/স্ট্যাটিকের জন্য।

## কোডে যা অপ্টিমাইজ করা হয়েছে
- Docker image-এ hub prebuild (`HUB_PREBUILT=1`): cold start-এ Vite build নয়।
- gzip compression (আগে থেকেই), versioned JS/CSS immutable 1-year cache,
  ছবি 7-day cache + stale-while-revalidate, hashed assets 1-year।
- Keep-alive 65s, headers timeout 66s, request timeout 300s (AI job-এর জন্য)।
- `/health` endpoint সব প্ল্যাটফর্মের probe/healthcheck-এ বসানো।

## আপনার পরের ধাপ (একটাই বাছুন)
1. **Cloud Run (শক্তিশালী):** Google Cloud Console → Cloud Run →
   Deploy from GitHub repo `Aladin899644/Best-Business-Hub`, Dockerfile,
   region `asia-northeast1` বা কাছের, min 0 / max 3, 1 CPU / 1 GiB,
   unauthenticated access চালু (পাবলিক লিংকের জন্য), Secrets-এ
   `GEMINI_API_KEY` বসান, Budget alert $1 দিন।
2. **Render (কার্ড ছাড়া):** render.com → New → Blueprint → একই GitHub repo;
   `render.yaml` নিজে পড়ে নেবে। পাবলিক লিংক পাবেন, তবে ধীর/ঘুমন্ত।
