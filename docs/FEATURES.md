# Features

English · [繁體中文](FEATURES.zh-TW.md)

## Detection

Sniff Player watches the network responses of your tabs. It doesn't scan the page, so it sees a video only once the page actually requests it. The number on the icon and an open list both update as that happens.

A response counts as **HLS** when the server says so in its content type, or when its URL has `.m3u8` and the type is vague (`text/plain`, `application/octet-stream` or none). HTML, JSON, images and failed responses never count.

A response counts as a **video file** when a `<video>` element on the page loaded it, it's MP4, M4V, WebM, MOV or OGV, and it's at least 5 MB. A file of unknown size is kept. Whether it plays depends on the codecs your browser can decode. Files a site fetches from script are left out, because those are segments of a stream.

A request made by a page's service worker isn't listed: it belongs to no tab, and which tab's page it served can't be told.

## The list

- **One row per video.** Sniff Player reads the playlists it finds, to learn which are qualities of the same video, how long it runs and which segments it has. It may read a playlist again when necessary. Rows with quality choices come first, then the newest.
- **What a row shows.** The host, plus the number of qualities and the highest one, the length, a Live tag, or the file's format and size.
- **Play or Copy.** Copy gives you the exact URL.
- **Paste a URL.** The box under the list plays any m3u8 or video file link.
- **When the list empties.** A real navigation clears it. A route change in a single-page site doesn't, so a long session there can collect older rows.

Sometimes rows don't fold together: a site can answer each read of a playlist with newly signed URLs. The extra rows can still be played. A tab keeps up to 100 rows, and a playlist larger than 2 MB isn't read.

## The player

- **Quality.** Auto, or any quality in the stream, when it has more than one. Auto shows which one is playing.
- **Speed.** 0.5x to 2x.
- **Copy URL.** The URL of the video that's open.
- **Controls.** Play and pause, a seek bar with the time, quality, speed, copy URL, picture-in-picture, volume and full screen, all on the bar.
- **Keyboard.** <kbd>Space</kbd> or <kbd>K</kbd> plays and pauses, <kbd>←</kbd> <kbd>→</kbd> skip 5 seconds, <kbd>↑</kbd> <kbd>↓</kbd> change the volume, <kbd>M</kbd> mutes, <kbd>F</kbd> goes full screen.
- **Controls that get out of the way.** They hide while the video plays and the mouse is still.

<p align="center">
  <img src="../.github/assets/screens/player-en.png" alt="The player with its quality and speed controls">
</p>

## Buttons on videos

Move the pointer onto a video and three buttons show above its top right corner. They work with the setting below off.

- **Picture-in-picture.** Or press <kbd>F3</kbd>. When the site's player has its own picture-in-picture button, that one is pressed.
- **Fill the page.** The video, with the site's own player and its controls, fills the browser window and the rest of the page steps aside. Press <kbd>F2</kbd> to do the same, and <kbd>F2</kbd> or <kbd>Esc</kbd> to go back. When the site's player has its own fill-the-page button, as ArtPlayer, DPlayer and xgplayer do, that one is pressed, and pressed again to go back.
- **Sniff Player.** Plays that video right there in Sniff Player, as Play in the page does, from the same point. Start the video first: Sniff Player plays what the page has loaded. For a stream, it has to see that video's page read two of the stream's segments. When it can't tell which stream the video plays, say one a service worker reads, one kept in a single file, or one that has read a single segment so far, it says so and the site's player plays on. A stream kept in a single file can still be played from the list.

In the popup, under **Buttons on videos**, untick the ones you don't want; with all three off, none show. <kbd>F2</kbd> and <kbd>F3</kbd> work either way.

<p align="center">
  <img src="../.github/assets/screens/buttons-en.png" alt="A video on a made-up site, with the Picture-in-picture, Fill the page and Sniff Player buttons above its top right corner">
</p>

## Play in the page

On by default. When you press play on a video in a page, Sniff Player pauses the site's player and takes its place, at the same size, from the same point of the video. These settings below the list work together:

- **Use Sniff Player when you press play.** On by default. It decides which player plays: Sniff Player, or with it off the site's own. A video that starts by itself, without your press, stays with the site; press play on it later and Sniff Player takes over.
- **Play when the page loads.** Off by default. On a page with a single video, the video starts as the page loads, in Sniff Player or the site's player as set above, muted only if the browser won't allow sound. This counts the page itself, not a player it holds in a frame from another site.
- **Don't let pages start videos.** Off by default; turning it on turns Play when the page loads off. A video that starts by itself, muted ones and previews included, is paused at once, and plays when you press play. A video that begins to load within 30 seconds of a press, a slow next episode say, may start, and so may the next one in a player you started, until that player has played a video of a minute or more to its end: the next episode then waits for you to press play, though the page may still move on to it. The same goes for the video after an ad that long. A site that keeps starting the same video again gets its way after 50 tries. Calls, cameras and shared screens aren't held. It doesn't reach a video inside a shadow root, or the Google and Firefox account pages this extension leaves out.
- **Fill the page when you press play** and **Leave the filled page when the video ends.** Off by default. They apply to whichever player plays. With Play when the page loads on as well, the video fills the page as soon as it starts. Fill the page when you press play acts on the first press of play on a video, and not on a double click, which a site's player may take for full screen. Any other video that starts by itself, an ad say, doesn't fill the page. A site's player with its own fill-the-page button is filled with that button, as with Fill the page above.

- **Ads inserted in a stream are skipped.** Some video hosts put an ad into the stream itself, partway through. Sniff Player leaves it out, here and in the player tab, when the stream is complete and shows it clearly: a run of at most two minutes between two breaks, from another folder than the video, whose own segments are numbered straight on after it. Where the stream hides an ad among many breaks, Sniff Player reads the timestamps at the start of some segments while it plays, and skips a part whose timestamps don't follow on while the video's own go straight on after it. An ad that is part of the video's own file, or a stream without these signs, plays as it is, and so does one with its sound in a playlist of its own, or, for the timestamps, one that is encrypted or not MPEG-TS. A stream of several qualities is read only by its timestamps. On by default; untick **Skip ads inserted in a stream** in the popup to turn it off. Going to the site's player and back keeps your place where the ad was left out, whether or not the site skips it.
- **Sound as the site had it.** Sniff Player starts at full volume, muted if the site's player was muted, and its sound button or volume bar turns the sound on.
- **The right video on a page of several.** A video file is matched by its URL. A stream is matched to the video you just started: of those playing, the largest.
- **The next one takes over.** Start another video on the page, the next episode say, and Sniff Player moves there. The last one goes back to the site's player, paused at the point you reached, and playing it again brings Sniff Player back to it. A site that rebuilds its player for the next episode, at the same address, gets Sniff Player again as soon as the new episode loads, without another press. So does one that only puts a new video in its player, where the address may change after its `?` or `#`. Sniff Player stops when the old video goes, so the two don't sound together.
- **Short clips stay with the site.** A clip under a minute, a site's intro or an ad say, plays on in the site's player, with anything the site asks first, such as an age check. Sniff Player takes over when the episode starts.
- **Fill the page.** The button between volume and full screen makes the player fill the browser window, with the rest of the page out of the way. Press it again, or <kbd>Esc</kbd> or <kbd>W</kbd>, to go back.
- **Back to the site's player.** A button on the bar, at the point you reached. Sniff Player then leaves that frame alone until it goes to another page.
- **When it does nothing.** The script that swaps the player runs in a page only once a video is found there. Some sites rebuild their player, and Sniff Player then gives the place back to the site, unless the new player loads a video soon after.

<p align="center">
  <img src="../.github/assets/screens/inpage-en.png" alt="Sniff Player playing a video on a made-up site, in the place of the site's own player">
</p>

## When a video can't play

The player says why, in place of a black screen, and offers a retry.

<p align="center">
  <img src="../.github/assets/screens/error-en.png" alt="The player saying that the link has expired, with a Retry button">
</p>

| You see | What it means |
|---|---|
| The site refused this video (401 or 403) | The link may have expired, or the site only allows viewing on its own page |
| This link has expired (410) | The site's links are short-lived. Reload the page and open the video as soon as it starts |
| Video not found (404) | The link has expired or the video is gone |
| Couldn't get the video's key | The video may be protected by DRM, which this player can't play |

## Sites that check where a request comes from

The player first asks for a video without saying which page it came from. If a host refuses with 401 or 403, the player sends that host and its subdomains the origin of the page where the video was found, and tries again from the same position. It does this once per host, in that player tab only. It doesn't send it to everyone from the start, because some video hosts refuse requests that name another site.

For video files the browser doesn't report the status, so the first failure of any kind retries this way, for the host in the video's URL.

## Cookies

The player sends your cookies only to the video's own host and its subdomains, so videos you are signed in to keep working. A playlist can't send your cookies to another host. The automatic read of a playlist sends no cookies at all, so a playlist that needs a sign-in may show no qualities or length in the list, but can still be played.
