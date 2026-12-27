# 商店頁內容

## 名稱
SlideShelf

## 簡短說明
使用 `config.json` 的 `shortDescriptionZh`。

## 詳細說明
看線上課程或簡報影片時，不用再一張一張按截圖。SlideShelf 會在畫面換頁時自動擷取，並略過重複的畫面。

- 自動擷取：播放影片時，換頁就存一張。
- 快速掃描：不用看完，自動掃過整部或指定區間。
- 網址擷取：貼上多個影片網址排隊掃描。每部影片的分頁打開後，切過去一次就會開始。
- 字幕模式：把畫面上的字幕逐句存成圖片。
- 裁切範圍：只截投影片，避開講者畫面。
- 匯出：下載成 ZIP 或 PDF，或複製附時間點的 Markdown 清單。
- 回到原處：點圖片上的時間，影片就會跳到那一刻。
- 雲端備份（選用）：登入 Google Drive，圖片會存進你自己的雲端。只能存取本套件建立的檔案。

不需要註冊帳號，沒有廣告，也不會把圖片傳到開發者的伺服器。

適用於 YouTube。本套件與 YouTube、Google 無關，也未獲其認可。它不會下載影片或聲音。請只擷取你有權使用的內容，並遵守影片的著作權規定。

## 單一用途說明
Save slides from the video the user is watching as images, with optional backup to the user's own Google Drive.

## 權限理由
| 權限 | 理由 |
| --- | --- |
| identity | Sign in to the user's Google account when they choose Drive backup. |
| storage | Save settings and capture history on the device. |
| unlimitedStorage | Keep captured images on the device until the user exports or backs them up. |
| alarms | Retry pending Drive uploads and check capture jobs in the background. |
| https://www.googleapis.com/* | Upload captured images to the user's own Google Drive. |
| https://www.youtube.com/*, https://m.youtube.com/* (content script) | Show the capture controls and read the video frame the user is watching. |

遠端程式碼：否。

## 資料使用揭露
勾選「網站內容」（擷取的畫面、影片標題）與「網頁紀錄」（擷取過的影片）。送出前依後台當時的選項再核對一次。
