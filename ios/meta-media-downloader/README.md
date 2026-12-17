# IG 儲存 1.2.0 開發版

- 只安裝 IG-Share。使用 Instagram 的紙飛機 → 分享至⋯ → iOS 分享表單下方的 IG 儲存或 IG-Share。首次使用請確認「捷徑」詳細資訊的「在分享表單中顯示」已開啟。
- 在 Mac 解壓後，於解壓資料夾執行下列命令。Apple 會取得捷徑內容進行簽署驗證。匯入後以 iCloud 同步，或 AirDrop 簽署後的檔案到 iPhone。無需安裝 Safari 版。若舊版仍在，驗證新版後再自行移除。

```bash
bash sign.command
```

- 只接受一則完整 Instagram 公開貼文或 Reel 連結。移除追蹤參數、核對公開 HTML 的 og:url，再依序預覽可辨識的影片或圖片。關閉預覽後確認儲存，取消會結束剩餘流程。
- 上限 20 個來源。影片優先，有影片時不抓圖片。公開標籤可能只提供封面、重複版本或沒有資料，不保證完整輪播。只儲存有權使用的內容。
- 不主動傳送登入憑證、不讀剪貼簿、不呼叫私人 API 或第三方解析站。系統重新導向、Cookie 行為和實機分享未驗證。發生登入驗證或鎖帳請停用。
- 舊版 extract.js 和 test.cjs 僅保留供歷史回歸測試。新版不引用它們。從 GitHub 建置及執行離線模擬可使用下列命令。

```bash
python3 build.py
python3 test_share.py
bash -n sign.command
```
