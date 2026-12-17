# Meta Media Downloader 1.4.0 開發版

- 只安裝 Meta Media Downloader。使用 Instagram 或 Threads 的紙飛機 → 分享至⋯ → iOS 分享表單下方的 Meta Media Downloader。首次使用請確認「捷徑」詳細資訊的「在分享表單中顯示」已開啟。
- 在 Mac 解壓後，於解壓資料夾執行下列命令。Apple 會取得捷徑內容進行簽署驗證。匯入後以 iCloud 同步，或 AirDrop 簽署後的檔案到 iPhone。無需安裝 Safari 版。若舊版仍在，驗證新版後再自行移除。

```bash
bash sign.command
```

- 只接受一則完整 Instagram 公開貼文、Reel 或 Threads 公開貼文連結。移除追蹤參數、核對公開 HTML 的 og:url，再依序預覽可辨識的影片或圖片。關閉預覽後確認儲存，取消會結束剩餘流程。
- 上限 20 個來源。影片優先，有影片時不抓圖片。公開標籤可能只提供封面、重複版本或沒有資料，不保證完整輪播。只儲存有權使用的內容。
- 不主動傳送登入憑證、不讀剪貼簿、不呼叫私人 API 或第三方解析站。系統重新導向、Cookie 行為和實機分享未驗證。發生登入驗證或鎖帳請停用。
- 舊版 extract.js 和 test.cjs 僅保留供歷史回歸測試。新版不引用它們。從 GitHub 建置及執行離線模擬可使用下列命令。

```bash
python3 build.py
python3 test_share.py
bash -n sign.command
```

- Threads 支援 threads.net 和 threads.com 的 /@帳號/post/代碼 與 /t/代碼，統一向 www.threads.com 取得公開頁面。沒有影音標籤的文字貼文不會存檔。公開圖片可能是頭像或封面，請核對預覽。
- 已通過 59 個離線模擬案例。另以兩篇 IG 公開頁面的 HTML 模擬動作並下載 JPEG，尚未確認 iPhone 匯入、分享和相簿儲存。
- 1.4.0 優先核對 og:url，缺少時才使用 canonical。M01 表示無可解析 HTML，M02 表示缺少網址標籤，M03 表示平台或貼文代碼不符。這些訊息不涉及使用者身分驗證。

## 1.4.0 圖片下載

- IG 單張預覽若有可核對的媒體編號，會多讀取一次 Instagram 公開嵌入頁，核對貼文及首張照片編號，優先取得嵌入照片。只讀取主圖標籤，略過大頭貼與推薦縮圖。網站不一定提供最大尺寸或完整輪播。
- 嵌入頁缺少相符圖片時，會詢問是否繼續下載預覽。若原生網路動作直接報錯，捷徑可能提前停止。遇到登入或安全驗證請停止。
- Threads、多張預覽及直接影片沿用原流程。無需設定伺服器。安裝時確認名稱為 Meta Media Downloader 1.4.0，若與舊版並存，分享時選擇新版。
