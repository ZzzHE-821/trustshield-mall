# 盾信電商 TrustShield Mall — 全流程真實防禦閉環系統

- **永久公開展示網頁（GitHub Pages）**：https://zzzhe-821.github.io/trustshield-mall/
- **GitHub 專案倉庫**：https://github.com/ZzzHE-821/trustshield-mall

本專案依據《電商信任與防禦閉環四階段 SOP》與 **Product Face ID 6 面以圖搜圖＋OpenCV 部件規格鑑識系統** 建立：
- **新進註冊賣家預設從 60 分🔵藍燈沙盒、0 商品起步**，通過 eKYC 雙重驗證與掃描上架後即透過 `/api/state` 跨瀏覽器同步顯示於買家前台「進駐認證與新星賣家櫥窗」。
- **真實輿情過濾與摘要**：後端爬蟲專抓 PTT／Dcard／Threads／Mobile01／台灣新聞針對商品品質本體的實測評價，過濾購機詢問與無關推文後產出重點摘要與原文連結。

## 專案目錄結構

- `frontend/`：Vite + React + Tailwind CSS 前端平台（含 `/api/state` 跨瀏覽器共享資料庫同步與 Firestore 雙向備援、eKYC 活體驗證、APP 防偽相機摩爾紋／陀螺儀／GPS 浮水印、強制 Product Face ID 上架閘門、綠界沙盒簽章、圖論裝置指紋反詐欺、雙軌退貨與黃燈 72 小時舉證仲裁）
- `backend/`：FastAPI 後端服務（整合 Product Face ID 6 面 OpenCV 鑑識、`/api/verify-cert` 三軌憑證查核、`/api/ecpay/create-order` & `/api/ecpay/callback` 綠界 SHA-256 簽章、`/api/crawl-opinion` 實測評價爬蟲、`/api/state` 共享狀態同步、`/api/settlement/run` 動態圈存與 T+15 結算排程）
- `crawler/`：PTT / Dcard / Threads / Mobile01 / 台灣新聞商品實測評價爬蟲與語意過濾摘要引擎
- `.github/workflows/deploy-pages.yml`：推送到 `main` 即自動建置並發布至 GitHub Pages
- `firestore.rules`：正式 Firestore 安全規則

---

## 本機啟動方式

1. **啟動後端（Port 8000）**：
   ```powershell
   cd C:\Users\zzzhe\.gemini\antigravity\scratch\trustshield-mall\backend
   python -m uvicorn scanner_api:app --host 127.0.0.1 --port 8000 --reload
   ```
   - 掃描器介面：`http://127.0.0.1:8000/scanner`
   - 健康檢查：`http://127.0.0.1:8000/api/health`

2. **啟動前端（Port 5173）**：
   確認 `frontend/.env.local` 內有 `VITE_PYTHON_API_URL=http://127.0.0.1:8000`，執行：
   ```powershell
   cd C:\Users\zzzhe\.gemini\antigravity\scratch\trustshield-mall\frontend
   npm run dev
   ```

---

## 全流程體驗順序（零假資料實戰測試）

1. **登入賣家帳號**（`seller@demo.com` / `demo1234` 或自行註冊新賣家）：此時初始為 **60 分・🔵藍燈沙盒**、0 商品。
2. **第一階段：雙重 eKYC 與活體辨識**：於「認證建檔、條款與錢包」上傳營業登記、身分證件、填入 8 碼統編，並開啟前置鏡頭完成隨機 4 位數活體擷取，解鎖上架權限。
3. **源頭憑證與動態法規條款**：上傳 BSMI / SGS / 原廠授權書呼叫 `/api/verify-cert`（+10 分或進管理員覆核）；填寫退換貨條款模板進行 NLP 掃描（+1～+3 分，或測試霸王條款 90 天首次豁免）。
4. **第二階段：強制 Product Face ID 6 面掃描上架**：點「+ 上架新商品」會強制內嵌後端掃描器；必須實際上傳參考圖並完成鏡頭掃描（≥ 60 分且通過同產品驗證）才能正式上架並計入 10% 動態評分（未連上後端時絕不放行也不給假分）。
5. **第三階段：買家下單、綠界沙盒、開箱驗貨與退貨**：切回 `buyer@demo.com` 逛商城下單（支援貨到付款、銀行轉帳回填後五碼與截圖、綠界 CheckMacValue SHA-256 沙盒簽章）；賣家出貨後，買家可啟動開箱 6 面比對，**若異常（< 60 分）將自動凍結款項並建立退貨爭議溝通室**。
6. **第四階段：管理員仲裁與動態圈存結算**：登入 `admin@demo.com` 可進行退貨仲裁、憑證核准、銀行對帳、法規更新，並可點擊「模擬推進 +24 小時 / +15 天」執行全站極速撥款（金盾 90%、綠燈 80%、日均 3 倍上限）與 T+15 結算。

---

## 若瀏覽器曾留存舊版快取資料或想切換遠端後端

請登入管理員帳號（`admin@demo.com` / `demo1234`）→「系統與API狀態」：
- 點擊 **「重置為預設初始資料」** 可清空舊資料並同步重置 `/api/state`。
- 若從公開 GitHub Pages 網址操作，亦可直接在「Product Face ID 後端」欄位貼入您的 Render 雲端或本機 FastAPI 網址並點選「套用並重載」。
