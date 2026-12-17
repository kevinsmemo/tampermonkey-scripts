# Meta Media Downloader iOS 1.1.0 開發版

- IG-Share 是從 Instagram 系統分享表單接收網址的新捷徑。Meta-Safari 保留原本在 Safari 讀取螢幕上媒體的功能。兩者各自運作，不必先刪舊版。
- 原始碼使用 Python 3.10 以上建置。下載已建置的 ZIP 則免裝 Python。只在 Mac 簽署，無需提供 Apple 或 Meta 帳密給作者。

## Mac 安裝

- 將發行 ZIP 解壓縮，在終端機輸入下方命令。若資料夾被改名，可輸入 cd 加空格，再把資料夾拖進終端機。
- sign.command 會呼叫 Apple 的 shortcuts sign，將捷徑提交 Apple 驗證，然後開啟匯入畫面。只需要第一個 IG-Share 即可測試 IG 分享。若已經有簽署檔，請直接開啟它。

```bash
cd ~/Downloads/Meta-iOS-1.1.0
bash sign.command
```

- 匯入後用 iCloud 同步捷徑，或將不含 unsigned 的檔案 AirDrop 到 iPhone。此開發包未簽署，無法直接點開 unsigned 檔安裝。

## iPhone 驗收

- 先在「捷徑」確認 IG-Share 或 IG 儲存已出現，打開「詳細資訊」確認「在分享表單中顯示」已開啟。可用備忘錄分享一個完整 IG 貼文網址，確認捷徑是否列出。
- IG 貼文 → 紙飛機 → 分享至⋯／更多 → iOS 分享表單 → 下方動作區的 IG-Share 或 IG 儲存。IG 自己的收件人清單不會列出捷徑。必要時在系統表單底部編輯動作。若該畫面只提供複製連結，改從備忘錄選取連結分享。
- 以自己的公開圖片測試。關閉預覽後，確認檔案正確才同意儲存。再測試 Reel。若顯示無法核對貼文，代表捷徑已啟動，但無法從公開頁面取得預期資料。
- 改用 Safari 時，手動在 Safari 開啟單篇貼文，顯示目標圖片或播放影片，再分享給 Meta-Safari。僅這個版本需要允許在網頁上執行 JavaScript。

## 範圍與限制

- IG-Share 接受網址、文字、RTF、App 與 Safari 網頁，僅處理 HTTPS Instagram 貼文及 Reel 完整網址。GET 公開頁面，核對 og:url 的貼文代碼，優先取 og:video，其次取一般貼文的 og:image。只下載單一符合格式的 Meta CDN 檔案。一般貼文可能只取得封面。沒有輪播整批下載、短連結、限時動態、登入、私有 API 或外部解析服務。
- 若頁面回傳登入提示、缺少標籤、原生動作轉換 HTML、傳入格式不同或只有串流，可能失敗。未明確附加 Cookie 或授權標頭，系統重新導向及 Cookie 行為未實測。無法保證不觸發風控。遇到驗證或鎖帳請停止。僅限有權儲存的內容。
- Safari 版支援 IG 和 Threads，僅取得當前可辨識的單一媒體。實機匯入、分享、網路、相簿均待驗證。

## 從 GitHub 建置與離線測試

```bash
python3 build.py
python3 test_share.py
node --check extract.js
node --test test.cjs
bash -n sign.command
```
