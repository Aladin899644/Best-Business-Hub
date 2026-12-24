# সেরা বিজনেস হাব — Google Search Console সেটআপ

Production: https://sera-business-hub.onrender.com/
Sitemap: https://sera-business-hub.onrender.com/sitemap.xml
Robots: https://sera-business-hub.onrender.com/robots.txt

## যা ইতিমধ্যে করা আছে
- পাবলিক ল্যান্ডিং পেজ `/`-এ (বাংলা, মোবাইল-ফার্স্ট), title/description/canonical/OG/Twitter/JSON-LD (WebSite, Organization, WebApplication)।
- Sitemap-এ শুধু পাবলিক পেজ (`/`, `/customer`)। ড্যাশবোর্ড/অ্যাডমিন/অ্যাকাউন্ট robots-এ Disallow + `X-Robots-Tag: noindex` হেডার; তথ্য API লগইন ছাড়া পাওয়া যায় না।
- `googledad157a924116bf3.html` verification ফাইল রিপোতে আছে — এটি আগের ডোমেইনের জন্য তৈরি হয়েছিল কিনা যাচাই করুন; Render ডোমেইনের জন্য নতুন verification লাগতে পারে।

## ম্যানুয়াল ধাপ (মালিককে করতে হবে)
1. https://search.google.com/search-console খুলুন, নিজের Google অ্যাকাউন্টে লগইন করুন।
2. "Add property" → **URL prefix** → `https://sera-business-hub.onrender.com/` দিন।
3. Ownership verification: **HTML file** পদ্ধতি বেছে Google-এর দেওয়া ফাইলটি ডাউনলোড করে Muse-কে দিন (বা ফাইলের নামটি জানান) — রিপোতে বসিয়ে push করলেই verify হবে। বিকল্প: **HTML tag** পদ্ধতির meta ট্যাগটি জানালে `landing.html`-এ বসানো হবে। ট্যাগ/ফাইল চ্যাটে পাঠানো নিরাপদ (এটি গোপন কী নয়)।
4. Verify হওয়ার পর বাম মেনু **Sitemaps** → `sitemap.xml` লিখে Submit করুন।
5. **URL Inspection**-এ `https://sera-business-hub.onrender.com/` দিয়ে "Request indexing" চাপুন।
6. কয়েক দিন পর **Pages** রিপোর্টে indexed অবস্থা দেখুন। Render ফ্রি সার্ভার ঘুমিয়ে থাকলে প্রথম crawl ধীর হতে পারে — Google পরে আবার চেষ্টা করে।

## মনে রাখুন
- Indexing Google-এর সিদ্ধান্ত; sitemap submit মানেই সঙ্গে সঙ্গে সার্চে আসা নয়।
- "সেরা বিজনেস হাব" কীওয়ার্ডে র‍্যাংক বাড়াতে নিয়মিত ব্যবহার, অন্য সাইট থেকে লিংক (Facebook পেজ/প্রোফাইলে ওয়েবসাইট লিংক) ও Google Business Profile সাহায্য করে।
