# SlideShelf：公開上架版

由 `../chrome-extension`（自用版）產生，不要直接修改 `dist/`。

```
node build.mjs
node test-store.cjs
```

- `config.json`：名稱、版本、OAuth 用戶端 ID、隱私權政策網址。改名只需改這裡，另更新 `PRIVACY.md` 與 `LISTING.md`。
- `build.mjs`：移除完整 Drive 權限、空資料夾清理、本機 API／MCP、GitHub 更新與分頁分享擷取。自用版改動導致對不上時會停止建置。
- `dist-dev/`：帶商店公開金鑰的測試版，只供本機載入，不要上傳。
- `connect.js`：公開版登入流程，只用 `drive.file`。
- `assets/`：圖示與商店截圖（示範內容為自製）。

## 上架順序
1. 註冊 Chrome 線上應用程式商店開發者帳號，上傳 ZIP 建立草稿，先不送審。
2. 從草稿取得擴充套件 ID 與公開金鑰（Package 分頁）。公開金鑰填入 `storePublicKey`，只留中間那一段，不含開頭結尾標記與換行。
3. 在 Google Cloud 以該 ID 建立「Chrome 擴充功能」OAuth 用戶端，填入 `oauthClientId`，並將同意畫面設為正式版。
4. 公開 `PRIVACY.md`，網址填入 `privacyUrl`。
5. 重新建置，載入 `dist-dev/`，用真實帳號測試登入、備份、登出與重新登入。
6. 上傳新的 ZIP 取代草稿，填好商店頁後送審。
