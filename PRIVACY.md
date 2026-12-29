# Sniff Player Privacy Policy

English · [繁體中文](#繁體中文)

Effective date: 2026-12-29

This policy covers the Sniff Player browser extension, published by V-AX.

## What the extension handles

- **Web history and site content:** the URLs and response headers of the requests your tabs make, and each tab's URL and title. The extension uses them only to recognise HLS playlists and video files, to tell which stream a video on the page is playing, and to name the player tab. It doesn't read the content of the pages you visit, except as described next.
- **Play in the page (on by default when you press play on a video; for a page's only video as it loads, only if you turn it on):** in a frame where a video was found, once you press play there (or, with Play when the page loads on, as soon as it's found), the extension reads the page's video elements, to find the one that loaded the video, and the page's title and the heading near the video, to name it. It doesn't keep or send them.
- **Buttons on videos:** a small script in every page finds the video under the pointer, to show its buttons, and notes whether you started a video, for Play in the page. With Don't let pages start videos on, it pauses a video that starts without your press. Inside a video's player it reads the class names, labels and titles of the controls, to press the player's own fill-the-page and picture-in-picture buttons for you. With Play when the page loads on, it also finds the top page's only video to start it, muted if the browser won't allow sound. It doesn't read anything else on the page, and keeps and sends nothing. Pressing Sniff Player on a video works as Play in the page does, for that video.
- **The list of detected videos:** their URLs, qualities, length and size.
- **URLs you paste** into the extension to play.

## Where it is kept

The list of detected videos is kept in the browser's session storage. It isn't written to disk, and it's gone when you close the browser. To identify the stream a video is playing, Sniff Player temporarily keeps a record of recent request URLs that may refer to stream segments, including redirect URLs. This record stays in memory only and is cleared when you close the tab. The only other things stored are your settings, which of the four Play in the page settings are on, whether ads inserted in a stream are skipped, whether pages may start videos, and which buttons show on videos, in the browser's local storage. A video you play opens in a normal tab, so its URL can stay in your browser history like any other page.

## What is sent, and to whom

The extension has no server and no analytics. It sends nothing to V-AX or to anyone else. It only talks to the sites the videos come from:

- The extension reads detected playlists without cookies to find the available video qualities, duration and segment information needed to identify the stream. It may read a playlist again when necessary.
- When you press Play, the player requests the video from its own host, with your cookies for that host only.
- If a host refuses a request, the player sends that host the origin of the page where the video was found, once.
- When Sniff Player plays in a page, the player there requests the video as part of that page, with the same cookies and origin the site's own player would send.
- With Skip ads inserted in a stream on, either player may also request the start of some of the stream's segments ahead of time.

## What we don't do

We don't sell your data, transfer it to third parties, use it for anything other than the extension's single purpose, or use it to determine creditworthiness or for lending.

## Changes and contact

If this policy changes, the new version will be published at this address with a new effective date. Questions: support@v-ax.com, or an issue at https://github.com/xxxxDev/sniff-player/issues.

---

## 繁體中文

生效日期：2026-12-29

本政策適用於 V-AX 發布的 Sniff Player 瀏覽器擴充工具。

### 擴充工具會處理的資料

- **網頁記錄與網站內容：** 分頁發出的請求網址與回應標頭，以及每個分頁的網址和標題。只用來辨識 HLS 播放清單和影片檔、判斷網頁上的影片播的是哪個串流，以及為播放分頁命名。除了下一項，不讀取你造訪網頁的內容。
- **直接在網頁中播放（按下播放時預設開啟；網頁載入時直接播放要你開啟才會用）：** 在偵測到影片的框架裡，等你在那裡按下播放後（開啟「網頁載入時直接播放」時則是一偵測到就開始），擴充工具會讀取網頁上的影片元素，找出載入該影片的那一個，並讀取網頁標題和影片附近的標題來命名。這些資料不會保存或傳送。
- **影片上的按鈕：** 每個網頁裡都有一段小程式，找出滑鼠下的影片來顯示按鈕，並記下影片是不是你按播放的，供網頁中播放使用。開啟「不讓網頁自動播放」時，它會暫停不是你按下就開始的影片。在影片的播放器裡，它會讀取控制按鈕的 class 名稱、標籤和標題，好替你按播放器自己的網頁全螢幕和子母畫面按鈕。開啟「網頁載入時直接播放」時，它也會找出最上層頁面中唯一的影片並開始播放，瀏覽器不允許有聲播放時會改成靜音。它不讀網頁其他內容，也不保存或傳送任何資料。在影片上按 Sniff Player，就跟「直接在網頁中播放」一樣處理那支影片。
- **偵測到的影片清單：** 影片網址、畫質、片長與大小。
- **你貼上** 要播放的網址。

### 存放位置

偵測到的影片清單存在瀏覽器的工作階段儲存空間，不寫入磁碟，關閉瀏覽器就會消失。為了判斷影片播的是哪個串流，Sniff Player 會暫時記錄網頁近期發出的請求中，可能指向串流分段的網址，包括轉址前後的網址。這份紀錄只保存在記憶體中，關閉該分頁時就會清除。另外只會在瀏覽器的本機儲存空間記住你的設定，也就是網頁中播放的四個設定哪些開啟、要不要跳過串流裡插入的廣告、要不要讓網頁自動播放，以及影片上要顯示哪些按鈕。你播放的影片會開在一般分頁，所以網址可能和其他網頁一樣留在瀏覽紀錄裡。

### 傳送哪些資料、傳給誰

擴充工具沒有伺服器，也沒有使用分析，不會傳任何資料給 V-AX 或其他人。它只會和影片所在的網站連線：

- 擴充工具會在不帶 Cookie 的情況下讀取偵測到的播放清單，以取得畫質、片長及辨識串流所需的分段資訊，必要時可能重新讀取。
- 按下播放時，播放器向影片所在主機請求影片，只帶該主機的 Cookie。
- 如果主機拒絕請求，播放器會把發現影片的網頁來源送給該主機一次。
- Sniff Player 在網頁中播放時，網頁裡的播放器會以那個網頁的身分請求影片，帶的 Cookie 和來源跟網站自己的播放器相同。
- 開啟「跳過影片裡插入的廣告」時，這兩種播放器都可能提早請求串流中部分片段的開頭。

### 我們不做的事

我們不販售你的資料、不轉移給第三方、不用於擴充工具單一用途以外的目的，也不用於判斷信用或借貸。

### 變更與聯絡

本政策如有變更，新版會公布在同一個網址並更新生效日期。如有問題請寫信到 support@v-ax.com，或在 https://github.com/xxxxDev/sniff-player/issues 提出。
