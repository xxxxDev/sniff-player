<p align="center">
  <img src=".github/assets/icon.png" width="128" alt="Sniff Player 圖示">
</p>

<h1 align="center">Sniff Player</h1>

<p align="center">
  <b>找出網頁載入的影片，點一下就能播放。</b><br>
  內建 HLS 與 MP4 播放器的 Chrome 擴充工具，不必另外安裝任何東西。
</p>

<p align="center">
  <a href="README.md">English</a> · 繁體中文
</p>

<p align="center">
  <img src=".github/assets/screens/hero-zh-TW.png" alt="播放器正在播放測試影片，上方開著偵測到的影片清單">
</p>

---

## 這是什麼

網頁內建的播放器可能很慢、畫面很小，或蓋滿各種浮層。Sniff Player 會觀察網頁載入了什麼，列出找到的影片，再用自己乾淨的播放器開啟你選的那支。

請用來播放你有權觀看的內容。它不會下載任何東西，也不會繞過 DRM。

完整功能說明請看 [docs/FEATURES.zh-TW.md](docs/FEATURES.zh-TW.md)。

## 功能

- **影片一載入就找到。** 圖示上的數字是目前分頁的影片數量。
- **支援 HLS 和影片檔。** HLS (m3u8)，以及瀏覽器能解碼的 MP4、M4V、WebM、MOV、OGV 檔案。
- **一支影片一筆。** 同一支影片的不同畫質會合併成一筆，並標示片長或直播。
- **可切換畫質和速度的播放器。** 有快捷鍵，影片無法播放時也會明確說明原因。
- **貼上網址。** 可直接播放任何 m3u8 或影片檔連結。
- **影片上的按鈕。** 滑鼠移到影片上會出現子母畫面、網頁全螢幕和 Sniff Player，最後一個會直接在原位置改用 Sniff Player 播放。也可以按 <kbd>F2</kbd>、<kbd>F3</kbd>。要顯示哪幾個，可以在選單裡勾選。
- **按下播放就在網頁中改用 Sniff Player。** 預設開啟：在網站上按影片播放，Sniff Player 會取代原本的播放器，也有網頁全螢幕按鈕。選單裡可以關掉，也可以讓只有一支影片的網頁載入時直接播放，或播放時自動網頁全螢幕。
- **跳過影片裡插入的廣告。** 預設開啟：片源把廣告插在串流中段，而且能明確認出是哪一段時，就跳過。壓在影片檔裡的廣告照原樣播放。
- **不讓網頁自動播放。** 預設關閉：打開後，自己開始播的影片會停住，按了才播。
- **英文和繁體中文。** 依瀏覽器語言顯示。

## 安裝

從 [Chrome 線上應用程式商店](https://chromewebstore.google.com/detail/dlibpccmiokdbmkjneblkfhfmenhidkj)安裝。

新版要等商店審查通過才會上架，所以這裡的最新版本可能比商店新。想用最新版本，可以自己載入：

1. 從[最新版本](https://github.com/xxxxDev/sniff-player/releases/latest)下載 zip 並解壓縮，或 clone 這個 repo。
2. 開啟 `chrome://extensions`，打開**開發人員模式**。
3. 按**載入未封裝項目**，選解壓縮後的資料夾。如果是 clone，請選 `extension` 資料夾。

需要 Chrome 116 以上。

## 使用方式

1. 打開網頁並開始播放影片。很多網頁要按下播放才會開始載入。
2. 點 Sniff Player 圖示，清單會列出找到的影片。
3. 按**播放**，或按**複製**取得網址。

<p align="center">
  <img src=".github/assets/screens/popup-zh-TW.png" width="430" alt="偵測到的影片清單：有三種畫質的 HLS 影片、標示大小的影片檔，以及一個直播">
</p>

在播放器裡：<kbd>空白鍵</kbd>或 <kbd>K</kbd> 播放暫停，<kbd>←</kbd> <kbd>→</kbd> 前後跳 5 秒，<kbd>M</kbd> 靜音，<kbd>F</kbd> 全螢幕。

## 限制

- **DRM 保護的影片無法播放。** 取不到影片金鑰時，播放器會告訴你。
- **短效連結會過期。** 有些網站的連結只有幾分鐘效期。過期時請重新整理頁面，再開一次影片。
- **有些連結只在原頁面有效。** 網站可能把連結綁定 IP、裝置或一次性權杖。
- **小於 5 MB 的影片檔不列出。** 這類檔案多半是廣告或片頭。
- **不列出分段。** 串流網站用程式分段抓取的 MP4 無法單獨播放。尚未支援 DASH (mpd)。
- **無痕視窗無法使用。** 避免無痕瀏覽和平常的登入身分混在一起。
- **網頁 Service Worker 讀取的串流不列出。** 無法判斷屬於哪個分頁。在這類影片或整支存在單一檔案的串流上按 Sniff Player 按鈕，會提示並留給網站播放；單一檔案的串流仍可從清單播放。
- **在網頁中播放要看網站。** 會重建播放器的網站可能把位置拿回去；一頁有好幾支影片時，以你開始播放的那支為準。

## 隱私與權限

Sniff Player 沒有伺服器，也沒有使用分析，不會傳任何資料給作者。偵測到的網址清單只存在瀏覽器的工作階段儲存空間，關閉瀏覽器就會消失。你播放的影片是一般分頁，所以網址可能留在瀏覽紀錄裡。它需要存取所有網站，因為要看得到任何網頁載入了什麼。每個網頁裡都有一段小程式，用來在影片上顯示按鈕、記下影片是不是你按播放的、替你按網站播放器自己的網頁全螢幕和子母畫面按鈕，開啟「網頁載入時直接播放」時也會讓頁面中唯一的影片開始播，開啟「不讓網頁自動播放」時會暫停不是你按下就開始的影片，不讀其他內容。在影片上按播放（除非你關掉這項）、開啟「網頁載入時直接播放」，或在影片上按 Sniff Player 時，它還會在那個網頁放入程式來替換播放器，那個播放器的請求就是網頁自己的請求。完整內容請看[隱私權政策](PRIVACY.md#繁體中文)，也可以在 [v-ax.com](https://v-ax.com/privacy/sniff-player/) 看到。每項權限的用途，以及它會送什麼給你造訪的網站，請看 [SECURITY.md](SECURITY.md)。

## 第三方元件

播放器使用 [hls.js](https://github.com/video-dev/hls.js) 1.7.3，採 Apache License 2.0。授權文字在 [extension/vendor](extension/vendor)。

## 參與貢獻

回報問題或提交修改的方式，請見 [CONTRIBUTING.md](CONTRIBUTING.md)。

## 授權

程式碼以 [MIT License](LICENSE) 釋出。圖示不在此授權內，見 [BRAND.md](BRAND.md)。

Sniff Player 是獨立專案，並非由 Google 製作，也與其沒有關係或背書。Chrome 是 Google LLC 的商標。

由 [V-AX](https://v-ax.com) 製作。
