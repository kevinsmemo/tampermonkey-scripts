# Meta Media Downloader 1.3.1 開發版

- 只安裝 Meta Media Downloader。使用 Instagram 或 Threads 的紙飛機 → 分享至⋯ → iOS 分享表單下方的 Meta Media Downloader。首次使用請確認「捷徑」詳細資訊的「在分享表單中顯示」已開啟。
- 在 Mac 解壓後，於解壓資料夾執行下列命令。Apple 會取得捷徑內容進行簽署驗證。匯入後以 iCloud 同步，或 AirDrop 簽署後的檔案到 iPhone。無需安裝 Safari 版。若舊版仍在，驗證新版後再自行移除。

```bash
bash sign.command
```

- 只接受一則完整 Instagram 公開貼文、Reel 或 Threads 公開貼文 連結。移除追蹤參數、核對公開 HTML 的 og:url，再依序預覽可辨識的影片或圖片。關閉預覽後確認儲存，取消會結束剩餘流程。
- 上限 20 個來源。影片優先，有影片時不抓圖片。公開標籤可能只提供封面、重複版本或沒有資料，不保證完整輪播。只儲存有權使用的內容。
- 不主動傳送登入憑證、不讀剪貼簿、不呼叫私人 API 或第三方解析站。系統重新導向、Cookie 行為和實機分享未驗證。發生登入驗證或鎖帳請停用。
- 舊版 extract.js 和 test.cjs 僅保留供歷史回歸測試。新版不引用它們。從 GitHub 建置及執行離線模擬可使用下列命令。

```bash
python3 build.py
python3 test_share.py
bash -n sign.command
```

- Threads 支援 threads.net 和 threads.com 的 /@帳號/post/代碼 與 /t/代碼，統一向 www.threads.com 取得公開頁面。沒有影音標籤的文字貼文不會存檔。公開圖片可能是頭像或封面，請核對預覽。
- 已通過 49 個離線模擬案例，尚未完成 iPhone 匯入及實際網站測試。
- 1.3.1 優先核對 og:url，缺少時才使用 canonical。M01 表示無可解析 HTML，M02 表示缺少網址標籤，M03 表示平台或貼文代碼不符。這些訊息不涉及使用者身分驗證。
