# 盾信電商 TrustShield Mall — 全流程真實防禦閉環系統（零假資料純淨版）

本專案依據《電商信任與防禦閉環 SOP》與您的 **Product Face ID 6 面深度以圖搜圖＋OpenCV 部件規格鑑識系統** 建立，已全面移除任何預先寫死的假商品、假評分與假訂單——**賣家預設從 60 分🔵藍燈沙盒、0 商品、未通過 eKYC 起步，所有分數、上架與撥款皆由真實操作與掃描驅動**。

## 專案目錄結構

- `frontend/`：Vite + React + Tailwind CSS 前端平台（含雙向 Firebase Firestore 即時同步、eKYC 前置鏡頭活體驗證、強制 Product Face ID 上架閘門、綠界沙盒簽章收銀台、雙軌退貨與開箱異常自動立案）
- `backend/`：FastAPI 後端服務（整合 Product Face ID 6 面 OpenCV 鑑識、`/api/verify-cert` 三軌憑證查核、`/api/ecpay/create-order` & `/api/ecpay/callback` 綠界 SHA-256 簽章、`/api/crawl-opinion` 即時爬蟲、`/api/settlement/run` 動態圈存與 T+15 結算排程）
- `crawler/`：PTT / Dcard / Threads 站外輿情爬蟲與 Gemini 語意過濾排程（GitHub Actions 每 6 小時自動執行）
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

## 若瀏覽器曾留存舊版模擬資料

請登入 `admin@demo.com` →「結算排程、API 與重置」→ 點擊 **「重置全站為全新未掃描空白狀態」**（新版已切換至 `trustshield_mall_state_v2` 儲存鍵，首次開啟即為純淨空白狀態）。
