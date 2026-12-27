# SlideShelf 隱私權政策

最後更新：2026-12-27

SlideShelf 是 Chrome 擴充套件，用途只有一個：把你正在觀看的影片中的投影片存成圖片。開發者沒有伺服器，不會收到你的任何資料。

## 處理哪些資料
| 資料 | 用途 | 存放位置 |
| --- | --- | --- |
| 你擷取的圖片與備註 | 顯示、匯出、備份 | 你的電腦；登入後另存一份到你的 Google Drive |
| 擷取過的影片 ID、標題、時間點與張數 | 命名檔案、顯示歷史紀錄 | 同上 |
| 縮圖預覽（最多約 600 張） | 加快圖片清單顯示 | 你的電腦，瀏覽器的 youtube.com 網站資料 |
| 套件設定 | 記住你的偏好 | 你的電腦 |
| Google Drive 帳號識別碼與資料夾 ID | 確認備份到同一個帳號與資料夾 | 你的電腦 |

套件會在 YouTube 頁面上讀取影片連結，用來標示哪些影片已經擷取過。這項比對只在你的電腦上進行。

## Google Drive（選用）
- 不登入也能擷取與匯出。
- 登入時只要求 `drive.file` 權限，只能存取本套件建立的檔案，看不到你 Drive 裡的其他檔案。
- 登入由 Chrome 處理，套件不會取得你的 Google 密碼。

SlideShelf 使用從 Google API 取得的資訊時，會遵守 [Chrome 線上應用程式商店使用者資料政策](https://developer.chrome.com/docs/webstore/program-policies/limited-use)，包括「有限使用」規定。

The use of information received from Google APIs will adhere to the Chrome Web Store User Data Policy, including the Limited Use requirements.

## 分享
不販售資料，不用於廣告或信用評估，也沒有使用分析工具。套件只會連線到 YouTube（取得影片標題）和 Google Drive（你登入之後）。

## 刪除資料
- 本機圖片：在面板中刪除，或移除套件。移除套件會刪掉圖片、歷史紀錄與設定。
- 縮圖預覽：移除套件不會刪掉。請在 Chrome 設定中刪除 youtube.com 的網站資料，這也會登出 YouTube。
- Google Drive：在你的 Drive 刪除「SlideShelf」資料夾。
- 取消授權：到 [Google 帳號的第三方連線](https://myaccount.google.com/connections)移除 SlideShelf。

## 聯絡方式
請到 [GitHub Issues](https://github.com/kevinsmemo/tampermonkey-scripts/issues) 提出。
