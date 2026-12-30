# Instagram Media Downloader 1.0.0

iPhone 捷徑。在 Instagram 分享一則貼文、Reel 或限時動態連結後，下載可公開讀取的媒體並存到照片。

媒體網址規則對齊 `release/userscripts` 上的 Meta Media Downloader 8.6.1：只接受 HTTPS `fbcdn.net` / `cdninstagram.com`，影片必須是 MP4，圖片取公開頁能核對到的最大版本。不呼叫私人 API，不帶入登入 Cookie。

## 安裝

iOS 不能直接匯入未簽署的 `.shortcut`。請在已登入 iCloud 的 Mac 上執行：

```bash
python3 build.py
bash sign.command
```

Apple 會簽署捷徑。接著用 AirDrop 或檔案傳到 iPhone，點一下並加入捷徑。第一次使用時，打開捷徑詳細資訊，確認「在分享表單中顯示」已開啟。

這個 Linux 開發環境沒有 Apple 的 `shortcuts` 簽署工具，因此 repo 內提供的是未簽署檔 `Instagram-Media-Downloader-1.0.0-unsigned.shortcut`。

## 使用

1. 打開 Instagram 貼文、Reel 或限時動態。
2. 點分享，選「分享至…」或系統分享，再選 **Instagram Media Downloader 1.0.0**。
3. 捷徑會讀取公開頁與嵌入頁，下載媒體並存到照片。

一次只接受一則連結。單次最多 20 個檔案。

## 限制

- 私人帳號、需登入才能看的貼文，以及幾乎所有限時動態，都會停在登入牆。捷徑不會使用你的 Instagram 登入狀態。
- 目前公開 Reel 頁常常只有封面，沒有 `og:video`。捷徑改讀嵌入頁的 `video_url`；若嵌入頁也沒有 MP4，就停止，不會把封面當成影片存下來。
- 輪播依嵌入頁 JSON 的每一張子媒體下載。網站若沒給完整嵌入資料，可能只拿到部分內容。
- 只保存你有權使用的內容。

## 開發檢查

```bash
python3 test_resolve.py
python3 build.py
python3 test_build.py
bash -n sign.command
```
