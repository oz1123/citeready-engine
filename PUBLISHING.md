# Publishing Checklist (10-Minute Setup — Oz)

הקוד, הטסטים וה־Cloudflare Worker כבר מוכנים ובאוויר בכתובת:
**`https://citeready.oz1123.workers.dev`**

כדי שהכסף יתחיל לזרום מהחנויות (Apify, MCPize, RapidAPI), הנה 3 פעולות חד־פעמיות של ~10 דקות סה"כ:

---

## 1. Apify Store (Pay-Per-Event — תשלום ישיר לישראל ב־PayPal / Wise)
1. היכנס ל־https://console.apify.com (או פתח חשבון חינם עם GitHub).
2. לחץ **Actors → Create new → Link GitHub repository**:
   - Repository: `https://github.com/oz1123/citeready-engine`
   - Branch: `main`
   - Folder (Build Context): השאר ריק (שורש הריפו) והגדר **Actor JSON path** ל־`adapters/apify/.actor/actor.json` (שמצביע על `adapters/apify/Dockerfile` מתוך שורש המונוריפו).
3. לחץ **Build** (Dockerfile בונה Node 22 קל בלי Chromium).
4. בלשונית **Publication → Monetization**:
   - בחר **Pay per event (PPE)** (האירועים כבר מוגדרים ב־`adapters/apify/.actor/pay_per_event.json`: `url-audited` ב־`$0.01`, `fix-kit-generated` ב־`$0.02`).
   - הגדר אמצעי משיכה (**PayPal** או **Wise**).
5. העתק את התיאור מ־`adapters/apify/README.md` ולחץ **Publish to Apify Store**.

---

## 2. MCPize (שרת MCP בתשלום — 80% נקי, אחסון חינם)
1. היכנס ל־https://mcpize.com וחבר את GitHub.
2. צור שרת חדש מהריפו `oz1123/citeready-engine`, תיקייה `adapters/mcpize` (משתמש ב־`mcpize.yaml`, build: `npm run build:mcpize`, start: `node adapters/mcpize/dist/server.js`).
3. הגדר תמחור מומלץ: **`$0.015` לקריאה** או חבילת **`$9/חודש` Pro** (השאר 3–5 קריאות ניסיון בלבד).
4. לחץ **Publish**.

---

## 3. RapidAPI (REST API — 75% נקי)
1. היכנס ל־https://rapidapi.com/studio (Provider Studio) → **Add API Project**.
2. בחר **Import OpenAPI** והדבק את ה־URL החי:
   `https://citeready.oz1123.workers.dev/openapi.json`
3. בלשונית **Gateway / Firewall** העתק את הערך של `X-RapidAPI-Proxy-Secret`.
4. הדבק אותו כ־Secret בשם `RAPIDAPI_PROXY_SECRET` ב־Cloudflare Dashboard → Workers → `citeready` → Settings → Variables and Secrets (או שלח לי דרך Credential Prompt כדי שאגדיר אותו אוטומטית).
5. הגדר חבילות מחיר מומלצות:
   - **Basic (Free):** 15 requests/month (חובה לשמור נמוך כדי להמיר!)
   - **Pro:** `$9/month` — 1,000 requests/month
   - **Ultra:** `$29/month` — 5,000 requests/month
6. לחץ **Make Public**.
