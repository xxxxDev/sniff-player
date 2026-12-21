// Put into a frame when a video was found there and "Use Sniff Player when you press play" is on
// (unless the person turns it off), or for the Sniff Player button on a video. It swaps the
// site's player for Sniff Player in the same place, and fills the window when asked.
//
// The player is built into the page itself, in a closed shadow root. Its requests are the page's
// own, with the cookies and origin the site's player would have sent, so it can't reach anything
// the page couldn't. And the click that started the site's video lets this one play with sound.
(() => {
  'use strict';
  if (window.__sniffPlayerEmbed) return;
  window.__sniffPlayerEmbed = true;

  // Players whose box holds the site's own controls. Hiding the box hides them too.
  const PLAYER_SELECTOR = '.video-js, .jwplayer, .plyr, .dplayer, .html5-video-player, .art-video-player, .xgplayer, .shaka-video-container';
  const SAME_SIZE_SLACK = 15;
  const MIN_WIDTH = 200;
  const MIN_HEIGHT = 112;
  const FIND_TRIES = 24;
  // A site's intro or an ad before the episode is left to the site, with whatever it asks first.
  const MIN_SWAP_SECONDS = 60;
  const FIND_INTERVAL_MS = 500;
  // A site that rebuilds its player, for the next episode say, has this long to load the new video
  // for Sniff Player to take it over without another press.
  const FOLLOW_MS = 30000;
  const FRAME_TAG = 'sniff-player-frame';
  // After the extension is updated or reloaded, this copy of the script is cut off from it, and
  // every extension call throws. The player then hands the place back to the site.
  const alive = () => { try { return !!chrome.runtime?.id; } catch { return false; } };
  const t = (key, ...values) => {
    try {
      return chrome.i18n.getMessage(key, values.map(String));
    } catch {
      setTimeout(() => restore(null, true));
      return '';
    }
  };

  // crypto.randomUUID exists only on HTTPS pages; getRandomValues works on plain HTTP too.
  const randomId = () => Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, '0')).join('');

  // Attributes rather than classes, because sites rewrite the class lists of their own players.
  const sheet = new CSSStyleSheet();
  sheet.replaceSync(`
    [data-sniff-hidden] { display: none !important; }
    [data-sniff-page] { overflow: hidden !important; }
    [data-sniff-fill] {
      position: fixed !important; inset: 0 !important; width: 100vw !important; height: 100vh !important;
      max-width: none !important; max-height: none !important; margin: 0 !important; padding: 0 !important;
      border: 0 !important; transform: none !important; translate: none !important; scale: none !important;
      aspect-ratio: auto !important; z-index: 2147483646 !important; background: #000 !important;
    }
    [data-sniff-fill]::backdrop { background: #000; }
  `);
  const sheetRoots = new Set();
  function addSheet(root) {
    if (sheetRoots.has(root)) return;
    root.adoptedStyleSheets = [...root.adoptedStyleSheets, sheet];
    sheetRoots.add(root);
  }

  const inFrame = window !== window.top;
  let current = null; // The swap in this frame.
  let filled = null; // The element filling the window in this frame: ours, or a child frame.
  // After the site rebuilt its player under Sniff Player, or put a new video in it: until when, at
  // which address, in which player, and whether it filled the window.
  let following = null;
  // The person went back to the site's player in this frame: nothing swaps in again by itself.
  let declinedHere = false;
  // Counted up by every swap and every return to the site's player: a swap decided before, waiting
  // on the settings say, is out of date once anything has changed since.
  let turns = 0;
  // Counted up by every choice: the person going back to the site's player, pressing play on another
  // video or choosing one with the Sniff Player button, or another frame taking over. A look for a
  // video started before one is over.
  let choices = 0;
  // A stream's new playlist counts for a source change in the site's video this long before it, and
  // up to this long after. A new video nothing takes over by then goes back to the site's player.
  const MOVE_SLACK_MS = 1500;
  const MOVE_WINDOW_MS = 15000;

  function tellWorker(message) {
    if (!alive()) return Promise.resolve();
    try {
      return chrome.runtime.sendMessage({ sniff: true, ...message }).catch(() => {});
    } catch {
      return Promise.resolve();
    }
  }

  // Finding the video

  function parentOf(node) {
    const root = node.getRootNode();
    return node.parentElement || (root instanceof ShadowRoot ? root.host : null);
  }

  // Only HTML elements can hold a shadow root; the API throws on an SVG one.
  function shadowRoots(root) {
    const roots = [];
    root.querySelectorAll('*').forEach((element) => {
      const shadow = element instanceof HTMLElement && chrome.dom.openOrClosedShadowRoot(element);
      if (shadow) roots.push(shadow, ...shadowRoots(shadow));
    });
    return roots;
  }

  function allVideos() {
    return [document, ...shadowRoots(document)].flatMap((root) => [...root.querySelectorAll('video')])
      .filter((video) => !current || video !== current.ui.video);
  }

  function area(element) {
    const box = element.getBoundingClientRect();
    return box.width * box.height;
  }

  function bigEnough(video) {
    const box = video.getBoundingClientRect();
    return box.width >= MIN_WIDTH && box.height >= MIN_HEIGHT;
  }

  // The video that loaded this URL. A file plays from its own URL, so that's an exact match. A
  // stream plays through a blob URL, so it's the one the person just started: of the videos
  // playing, or loading, the largest.
  function findVideo(url) {
    const videos = allVideos().filter((video) => video.isConnected);
    const exact = videos.filter((video) => video.currentSrc === url || video.src === url);
    if (exact.length) return exact.find(bigEnough) || null;
    const started = videos.filter((video) => bigEnough(video) && (
      !video.paused || video.networkState === HTMLMediaElement.NETWORK_LOADING
    ));
    const playing = started.filter((video) => !video.paused);
    const pick = (list) => list.reduce((best, video) => (!best || area(video) > area(best) ? video : best), null);
    return pick(playing) || pick(started);
  }

  function largestVideo() {
    return allVideos().filter((video) => video.isConnected && bigEnough(video))
      .reduce((best, video) => (!best || area(video) > area(best) ? video : best), null);
  }

  // The site's player: a known one, or the outermost box the same size as the video.
  function playerOf(video) {
    const known = video.closest(PLAYER_SELECTOR);
    if (known && known !== document.body) return known;
    const box = video.getBoundingClientRect();
    let player = video;
    for (let parent = parentOf(video); parent && parent !== document.body && parent !== document.documentElement; parent = parentOf(parent)) {
      const parentBox = parent.getBoundingClientRect();
      if (Math.abs(parentBox.width - box.width) >= SAME_SIZE_SLACK || Math.abs(parentBox.height - box.height) >= SAME_SIZE_SLACK) break;
      player = parent;
    }
    return player;
  }

  // The heading of the post or section the player is in.
  function headingOf(player) {
    for (let node = parentOf(player); node && node !== document.body; node = parentOf(node)) {
      const heading = node.querySelector('h1, h2, h3');
      if (heading) return heading.textContent.trim().replace(/\s+/g, ' ').slice(0, 200);
    }
    return '';
  }

  // Playing, with the page's own requests

  function play(state) {
    const { ui, url, kind, startAt } = state;
    const { video } = ui;
    state.hls?.destroy();
    state.hls = null;
    if (kind === 'file' || !globalThis.Hls?.isSupported()) {
      video.addEventListener('error', () => ui.showError(t('errPlayTitle'), t('errFileDetail')), { once: true });
      video.src = url;
      if (startAt) video.currentTime = startAt;
      ui.startPlaying();
      return;
    }
    // In a page, the player can't start a worker from the extension, so hls.js runs here.
    const hls = new Hls({
      enableWorker: false,
      startPosition: startAt || -1,
      ...(state.options.skipAds && { pLoader: SniffPlayerUI.adFreeLoader((cuts) => { state.cuts = cuts; }) }),
    });
    state.hls = hls;
    if (state.options.skipAds) SniffPlayerUI.skipHiddenAds(hls, video);
    // The site's player may play the ads: its times then count them. One that skips them counts as
    // Sniff Player does, which its length shows.
    if (startAt) {
      video.addEventListener('loadedmetadata', () => {
        const start = fromSiteTime(state, startAt);
        if (start !== startAt) video.currentTime = start;
      }, { once: true });
    }
    let recoveries = 0;
    hls.on(Hls.Events.MANIFEST_PARSED, () => {
      SniffPlayerUI.offerQualities(ui, hls);
      ui.startPlaying();
    });
    hls.on(Hls.Events.ERROR, (_event, data) => {
      if (!data.fatal) return;
      if (data.type === Hls.ErrorTypes.MEDIA_ERROR && recoveries < 2) {
        recoveries += 1;
        hls.recoverMediaError();
        return;
      }
      hls.destroy();
      state.hls = null;
      ui.showError(...SniffPlayerUI.hlsErrorMessage(t, data));
    });
    hls.loadSource(url);
    hls.attachMedia(video);
  }

  function siteHasAds({ cuts, siteDuration, ui }) {
    if (!cuts.length || !Number.isFinite(ui.video.duration)) return false;
    const removed = cuts.reduce((sum, { length }) => sum + length, 0);
    return Math.abs(siteDuration - ui.video.duration - removed) < Math.abs(siteDuration - ui.video.duration);
  }

  function fromSiteTime(state, time) {
    return siteHasAds(state) ? SniffPlayerUI.withoutAdsTime(time, state.cuts) : time;
  }

  function toSiteTime(state, time) {
    return siteHasAds(state) ? SniffPlayerUI.withAdsTime(time, state.cuts) : time;
  }

  // Swapping

  // The site's video stays paused under Sniff Player. Which of its loads the site last asked to play
  // is noted: a new load (emptied, before it begins) cancels a request to play the last one, as the
  // browser itself does, and so does the site pausing it. Given back after moving on to a new video,
  // that one plays if the site asked for it, and one only loaded in advance, or paused again, doesn't.
  // The events of one go of the site's, play then pause then play say, come one after another, each
  // after the site is done: nothing is decided on one of them. Once they have all come, the video
  // tells what the site wants. Playing: it asks to play this load, and Sniff Player pauses it, its own
  // pause, whose event is the next pause to come. Paused, after a pause that wasn't that one: the
  // site took it back.
  const siteAskedToPlay = (state) => state.askedLoad === state.loads;
  // Play and pause events still to be settled: settled first, then read.
  const settled = async () => { if (current?.settling) await new Promise((done) => { setTimeout(done, 0); }); };
  function newLoad(event) {
    if (current?.video === event.target) current.loads += 1;
  }
  function siteChanged(event) {
    const state = current;
    if (state?.video !== event.target) {
      // Not Sniff Player's any longer: kept paused all the same, as before.
      if (event.type === 'play' && !event.target.paused) event.target.pause();
      return;
    }
    if (event.type === 'pause') {
      if (state.ownPause) state.ownPause = false;
      else state.sitePause = true;
    }
    if (!state.settling) state.settling = setTimeout(() => settle(state), 0);
  }
  function settle(state) {
    state.settling = 0;
    if (current !== state) return;
    if (!state.video.paused) {
      state.askedLoad = state.loads;
      state.sitePause = false;
      state.ownPause = true;
      state.video.pause();
      // A look for this new video that gave up while the site hadn't asked yet goes on now.
      resumeLook(state, 'play');
    } else if (state.sitePause) {
      state.askedLoad = -1;
      state.sitePause = false;
    }
  }
  // The new video's length known: a look waiting on it goes on, to take it over or hand it back.
  function lengthKnown(event) {
    if (current?.video === event.target && Number.isFinite(event.target.duration)) resumeLook(current, 'length');
  }
  function resumeLook(state, what) {
    const waiting = state.waitingToPlay;
    if (!waiting || waiting.for !== what || waiting.load !== state.loads || waiting.choice !== choices) return;
    state.waitingToPlay = null;
    findAndSwap(waiting.message).then((result) => { if (result.ok) tellWorker({ type: 'swapped' }); });
  }

  function swap(video, url, kind, pageTitle, options = {}) {
    const { fillOnPlay = false, unfillOnEnd = false, pressed = false, loaded = false } = options;
    turns += 1;
    following = null;
    video.removeEventListener('play', swapAgain);
    handedBack.delete(video);
    const player = playerOf(video);
    const box = player.getBoundingClientRect();
    const parentBox = player.parentElement?.getBoundingClientRect();
    const startAt = Number.isFinite(video.duration) ? video.currentTime : 0;
    const muted = video.muted;
    const wasPlaying = !video.paused;
    video.pause();
    video.addEventListener('play', siteChanged);
    video.addEventListener('pause', siteChanged);

    const host = document.createElement('div');
    const id = randomId();
    host.setAttribute('data-sniff-player', id);
    host.tabIndex = -1;
    // In the constructed sheet rather than inline, which a page's style-src policy can block.
    const fullWidth = parentBox && Math.abs(parentBox.width - box.width) < SAME_SIZE_SLACK;
    sheet.insertRule(`[data-sniff-player="${id}"] {
      all: initial; display: block; position: relative; max-width: 100%; background: #000; outline: none;
      width: ${fullWidth ? '100%' : `${Math.round(box.width)}px`};
      aspect-ratio: ${Math.round(box.width)} / ${Math.round(box.height)};
    }`, 0);
    // Closed, so the page's scripts and styles can't reach into the player.
    const root = host.attachShadow({ mode: 'closed' });

    // With one video the page's title names it. With several, its post's heading tells them apart.
    const heading = allVideos().filter(bigEnough).length > 1 ? headingOf(player) : '';
    const state = {
      video, player, host, id, url, kind, startAt, pageTitle, options, href: location.href, ui: null, hls: null,
      siteDuration: video.duration, cuts: [],
      // What the site's video itself was loading, apart from what Sniff Player plays, and when it
      // last started to load something else: the site moving on to the next episode in the same
      // video. A blank source, or the same one loaded again, isn't that.
      source: video.currentSrc, movedAt: 0, loads: 0, askedLoad: -1, waitingToPlay: null,
      ownPause: wasPlaying, sitePause: false, settling: 0,
      // The Sniff Player button's choice this is, if it is one: a let-go for that choice only.
      choice: Number.isInteger(options.choice) ? options.choice : null,
    };
    // The site's new video goes back to the site, Sniff Player's stops: it plays if the site asked
    // for it, and a video the site starts soon after, the episode after an ad, follows into Sniff
    // Player as after a rebuilt player. One only loaded in advance is the site's, and Sniff Player
    // waits for a press as on any other page.
    state.handBack = () => {
      if (current !== state || !video.isConnected || video.currentSrc === state.source) return;
      const follow = {
        until: Date.now() + FOLLOW_MS, href: location.href, player: state.player, filled: filled === state.host,
      };
      const wantsPlay = siteAskedToPlay(state);
      restore(null, true, true, true);
      if (!wantsPlay) {
        tellWorker({ type: 'gone' });
        return;
      }
      following = follow;
      setTimeout(() => {
        if (following !== follow) return;
        following = null;
        if (!current) tellWorker({ type: 'gone' });
      }, FOLLOW_MS);
      video.play().catch(() => {});
    };
    state.onSource = () => {
      const now = video.currentSrc;
      if (!now || now === state.source) return;
      state.movedAt = Date.now();
      state.waitingToPlay = null;
      // A file found here before, the last episode say, may come from memory with no request.
      if (filesFound.has(now)) tellWorker({ type: 'fileAgain', url: now });
      // One that nothing takes over by then is the site's, however long, or not yet known: an ad
      // the site waits to end, kept paused out of sight, would hold up the episode for good.
      clearTimeout(state.moveTimer);
      state.moveTimer = setTimeout(state.handBack, MOVE_WINDOW_MS);
    };
    video.addEventListener('emptied', newLoad);
    video.addEventListener('durationchange', lengthKnown);
    video.addEventListener('loadstart', state.onSource);
    state.ui = SniffPlayerUI.create({
      root,
      t,
      title: heading || pageTitle || document.title,
      src: url,
      keyTarget: host,
      fullscreenTarget: host,
      onFill: (on) => (on ? fillHere(host) : unfillHere()),
      onBack: (time) => restore(time),
      onRetry: () => play(state),
      unfillOnEnd,
      // The site's video is only paused, not muted; Sniff Player starts with the same sound setting.
      muted,
    });
    host.addEventListener('pointerdown', () => host.focus({ preventScroll: true }));

    addSheet(document);
    addSheet(player.getRootNode());
    player.before(host);
    player.setAttribute('data-sniff-hidden', '');
    player.addEventListener('play', lostToSite, true);
    current = state;
    // A clip that turns out short, a site's intro say, goes back to the site to play on as it was.
    // Not one the person asked for with the Sniff Player button.
    if (!pressed) {
      state.ui.video.addEventListener('loadedmetadata', () => {
        if (current === state && state.ui.video.duration < MIN_SWAP_SECONDS) giveBack(state);
      }, { once: true });
    }
    play(state);
    host.focus({ preventScroll: true });
    // After a real press on the site's player, or for the one video of a page played as it loads,
    // which the person asked for with "Play when the page loads". Any other video starting by
    // itself, an ad's say, never takes over the window, nor does a frame without a press.
    if (options.refill || (fillOnPlay && (navigator.userActivation?.isActive || (loaded && !inFrame)))) {
      state.ui.setFilled(true);
      fillHere(host);
    }

    // A site that rebuilds its player removes ours with it, or the hidden one, or only the video in
    // the hidden one. The new video must not play out of sight, under Sniff Player's sound.
    state.watchdog = setInterval(lostToSite, 1000);
  }

  // The site rebuilt its player under Sniff Player, for another episode say. That isn't the person
  // going back to the site's player: the video the new one loads soon after plays in Sniff Player.
  function lostToSite() {
    const state = current;
    if (!state || (state.host.isConnected && state.player.isConnected && state.video.isConnected)) return;
    // The address it played at: a site may change it before or after taking the player away.
    const follow = {
      until: Date.now() + FOLLOW_MS, href: state.href, player: state.player, filled: filled === state.host,
    };
    following = follow;
    restore(null, true, true);
    // The new video may be one this page has loaded before, the last episode say.
    tellWorker({ type: 'rebuilt', url: state.url, ms: FOLLOW_MS });
    // No new video came: this frame no longer plays Sniff Player.
    setTimeout(() => {
      if (following !== follow) return;
      following = null;
      if (!current) tellWorker({ type: 'gone' });
    }, FOLLOW_MS);
  }

  // The files found here. Going back to one, the last episode say, may read it from the browser's
  // memory, with no request for the worker to see. The worker decides, as for any other.
  const filesFound = new Set();
  // Files found while this frame was still looking for an earlier video: the site has moved on.
  const newerFiles = new Set();
  document.addEventListener('loadedmetadata', (event) => {
    // From memory the new video can load before the watchdog's next look: look now.
    lostToSite();
    const url = event.target.currentSrc;
    if (following && filesFound.has(url)) tellWorker({ type: 'fileAgain', url });
  }, true);

  // A video swapping in by itself, played again or pressed later, goes by the settings as they are
  // now: none with "Use Sniff Player when you press play" turned off since, even one the person
  // once chose with the Sniff Player button. Only a press of that button now swaps regardless.
  // Null when it may not. pressed keeps a chosen video's short clip from going back to the site.
  async function settingsNow(pressed) {
    if (!alive() || declinedHere) return null;
    try {
      const stored = await chrome.storage.local.get(['swapOnPress', 'fillOnPlay', 'unfillOnEnd', 'skipAds']);
      if (stored.swapOnPress === false) return null;
      return {
        fillOnPlay: stored.fillOnPlay === true, unfillOnEnd: stored.unfillOnEnd === true,
        skipAds: stored.skipAds !== false, pressed,
      };
    } catch {
      return null;
    }
  }

  // Videos handed back to the site when another took over: what each played, and what it loaded.
  const handedBack = new Map();
  async function swapAgain(event) {
    const video = event.target;
    const last = handedBack.get(video);
    video.removeEventListener('play', swapAgain);
    handedBack.delete(video);
    // A video the site has put another one in since is found as any other.
    const still = () => alive() && video.isConnected && current?.video !== video && video.currentSrc === last.source;
    if (!last || !still()) return;
    const turn = turns;
    const options = await settingsNow(last.byButton);
    // While the settings were read, the site or the person may have moved on, or chosen another.
    if (!options || !still() || declinedHere || turn !== turns) return;
    if (current) restore(null, true, true);
    swap(video, last.url, last.kind, last.pageTitle, options);
    tellWorker({ type: 'swapped' });
  }

  function giveBack(state) {
    restore(null, true, true);
    state.video.removeEventListener('play', swapAgain);
    handedBack.delete(state.video);
    state.video.play().catch(() => {});
  }

  // Back to the site's player. When another video takes over (handOver), the old one stays
  // paused at the point reached, and the worker isn't told, since this frame isn't declining. When
  // the site's own video has moved on to another (movedOn), that one takes over in it: the point
  // reached was the last one's, and there's nothing to go back to.
  function restore(time, silent = false, handOver = false, movedOn = false) {
    const state = current;
    if (!state) return;
    current = null;
    turns += 1;
    clearInterval(state.watchdog);
    if (filled === state.host) unfillHere();
    const reached = toSiteTime(state, state.ui.video.currentTime);
    const back = Number.isFinite(time) ? toSiteTime(state, time) : time;
    state.hls?.destroy();
    state.ui.video.pause();
    state.ui.video.removeAttribute('src');
    // Without a source, loading again lets go of what it was loading: a request left open would hold
    // up the next video's, on a server that takes a few at a time.
    state.ui.video.load();
    state.ui.destroy();
    state.host.remove();
    state.player.removeAttribute('data-sniff-hidden');
    state.player.removeEventListener('play', lostToSite, true);
    state.video.removeEventListener('play', siteChanged);
    state.video.removeEventListener('pause', siteChanged);
    clearTimeout(state.settling);
    state.video.removeEventListener('emptied', newLoad);
    state.video.removeEventListener('durationchange', lengthKnown);
    state.video.removeEventListener('loadstart', state.onSource);
    clearTimeout(state.moveTimer);
    state.waitingToPlay = null;
    const rule = [...sheet.cssRules].findIndex((each) => each.selectorText === `[data-sniff-player="${state.id}"]`);
    if (rule >= 0) sheet.deleteRule(rule);
    // The site's video playing another video now: the point reached was the last one's.
    const same = state.video.currentSrc === state.source;
    if (handOver) {
      if (!state.video.isConnected || movedOn || !same) return;
      if (Number.isFinite(reached) && reached > 0) state.video.currentTime = reached;
      // Going back to it, the last episode say, swaps it in again, while it still has that video.
      handedBack.set(state.video, {
        url: state.url, kind: state.kind, pageTitle: state.pageTitle, source: state.video.currentSrc,
        byButton: state.options.pressed === true,
      });
      state.video.addEventListener('play', swapAgain);
      return;
    }
    // Back to the site's player for good, in this frame: none of them swaps in again.
    declinedHere = true;
    choices += 1;
    following = null;
    for (const video of handedBack.keys()) video.removeEventListener('play', swapAgain);
    handedBack.clear();
    if (!silent) {
      if (same && Number.isFinite(back) && back > 0) state.video.currentTime = back;
      state.video.play().catch(() => {});
    }
    tellWorker({ type: 'restored' });
  }

  // Filling the window, through the top layer so that nothing on the page covers it

  function fill(element) {
    if (filled) unfill();
    addSheet(document);
    addSheet(element.getRootNode());
    element.setAttribute('data-sniff-fill', '');
    element.setAttribute('popover', 'manual');
    try {
      element.showPopover();
    } catch {
      element.removeAttribute('popover');
    }
    document.documentElement.setAttribute('data-sniff-page', '');
    filled = element;
    window.dispatchEvent(new Event('resize'));
  }

  function unfill() {
    const element = filled;
    if (!element) return;
    filled = null;
    if (element.isConnected && element.matches(':popover-open')) element.hidePopover();
    element.removeAttribute('popover');
    element.removeAttribute('data-sniff-fill');
    document.documentElement.removeAttribute('data-sniff-page');
    window.dispatchEvent(new Event('resize'));
  }

  async function fillHere(host) {
    // Filling the window from a frame takes over the whole top page, so only on a real press.
    if (inFrame && !navigator.userActivation?.isActive) {
      current?.ui.setFilled(false);
      return;
    }
    fill(host);
    if (inFrame) {
      // The frames above need this script too, to fill the frame this one is in.
      await tellWorker({ type: 'prepareFill' });
      askParent('fill');
    }
  }

  function unfillHere() {
    unfill();
    current?.ui.setFilled(false);
    askParent('unfill');
  }

  // A parent has to learn which of its frames is asking. Only this script can put the same token
  // in both channels: the worker vouches for it, and postMessage shows the frame.
  function askParent(kind) {
    if (!inFrame) return;
    const token = randomId();
    tellWorker({ type: 'vouch', token });
    window.parent.postMessage({ tag: FRAME_TAG, kind, token }, '*');
  }

  const vouched = new Set();
  function frameElementFor(source) {
    const frames = [document, ...shadowRoots(document)].flatMap((root) => [...root.querySelectorAll('iframe')]);
    return frames.find((frame) => frame.contentWindow === source) || null;
  }

  function fromChild(source, kind, token, tries = 0) {
    if (!vouched.has(token)) {
      // The two channels race. A token nobody vouches for soon is a page's own message.
      if (tries < 20) setTimeout(() => fromChild(source, kind, token, tries + 1), 50);
      return;
    }
    vouched.delete(token);
    const frame = frameElementFor(source);
    if (!frame) return;
    if (kind === 'fill') fill(frame);
    else if (filled === frame) unfill();
    askParent(kind);
  }

  window.addEventListener('message', (event) => {
    const { data, source } = event;
    if (!data || data.tag !== FRAME_TAG || !source || source === window || typeof data.token !== 'string') return;
    if (data.kind === 'fill' || data.kind === 'unfill') fromChild(source, data.kind, data.token);
  });

  // Esc on the page, outside the player, also leaves a filled window, whichever frame fills it.
  document.addEventListener('keydown', (event) => {
    if (!event.isTrusted || event.key !== 'Escape' || !filled || document.fullscreenElement) return;
    if (current && filled === current.host) unfillHere();
    else unfill();
  }, true);

  // Whether the person started this video, rather than the page. buttons.js saw its play event,
  // unless the site is one it leaves out or the video is in a shadow root; then the press alone.
  function pressedPlay(video) {
    const seen = globalThis.__sniffPlayerPressedPlay;
    if (seen && video.getRootNode() === document) return seen(video);
    return !!navigator.userActivation?.isActive;
  }

  // A video that started by itself and wasn't swapped: pressing play on it later swaps it, as long
  // as it still plays what was found.
  const waitingForPress = new WeakSet();
  function swapWhenPressed(video, found) {
    if (waitingForPress.has(video)) return;
    waitingForPress.add(video);
    const source = video.currentSrc;
    const still = () => alive() && video.isConnected && video.currentSrc === source && current?.video !== video;
    const onPlay = async () => {
      if (!navigator.userActivation?.isActive) return;
      video.removeEventListener('play', onPlay);
      waitingForPress.delete(video);
      choices += 1;
      if (!still()) return;
      const turn = turns;
      const options = await settingsNow(false);
      if (!options || !still() || declinedHere || turn !== turns) return;
      if (current) restore(null, true, true);
      swap(video, found.url, found.kind, found.title, options);
      tellWorker({ type: 'swapped' });
    };
    video.addEventListener('play', onPlay);
  }

  // The page left the address Sniff Player played at: unless this look swaps a video in after all,
  // the worker learns this frame no longer plays Sniff Player.
  async function findAndSwap(message) {
    const look = { left: false };
    const result = await findAndSwapOnce(message, look);
    if (!result.ok && look.left && !current) tellWorker({ type: 'gone' });
    return result;
  }

  // The site's own video, hidden under Sniff Player, now plays another video: the next episode in the
  // same video element. A file names it. A stream plays through a blob, so its playlist must have
  // been found once the element started to load something new, not one found before.
  function movedOn(state, url, kind, time) {
    const src = state.video.currentSrc;
    if (!state.video.isConnected || !src || src === state.source || url === state.url) return false;
    if (kind === 'file' || /^https?:/.test(src)) return src === url;
    return state.movedAt > 0 && Date.now() - state.movedAt < MOVE_WINDOW_MS && Number(time) >= state.movedAt - MOVE_SLACK_MS;
  }

  async function findAndSwapOnce(message, look) {
    const { url, kind, title, fillOnPlay, unfillOnEnd, skipAds, onPress, onLoad, time } = message;
    const options = { fillOnPlay: fillOnPlay === true, unfillOnEnd: unfillOnEnd === true, skipAds: skipAds === true };
    newerFiles.delete(url);
    lostToSite();
    // A choice made while this looks, or going back to the site's player, ends the look.
    const choice = choices;
    const valid = () => alive() && !declinedHere && choices === choice;
    const pause = () => new Promise((resolve) => { setTimeout(resolve, FIND_INTERVAL_MS); });
    // Only at the same address: a site that took its player away to show another page hasn't
    // moved on to the next episode. Or at the same path, for a new video in the very same player.
    const follows = (video) => {
      if (following && following.href !== location.href
        && !(following.href.split(/[?#]/)[0] === location.href.split(/[?#]/)[0] && following.player.isConnected)) {
        following = null;
        look.left = true;
      }
      if (!following || following.until <= Date.now()) return false;
      return following.href === location.href || following.player.contains(video);
    };
    let other = '';
    for (let tries = 0; tries < FIND_TRIES; tries += 1) {
      if (!valid()) return { ok: false };
      // A rebuilt player's video may wait for a press to play: the largest one on the page.
      if (current && movedOn(current, url, kind, time)) {
        await settled();
        if (!valid()) return { ok: false };
      }
      const moving = !!current && movedOn(current, url, kind, time);
      // The site moved on but hasn't asked to play this load, only loaded it in advance: not yet.
      // Nothing holds the tab meanwhile: the look goes on once the site asks, until the new video
      // goes back to the site.
      if (moving && !siteAskedToPlay(current)) {
        current.waitingToPlay = { message, load: current.loads, choice, for: 'play' };
        return { ok: false };
      }
      const largest = moving ? null : largestVideo();
      const video = moving ? current.video : findVideo(url) || (follows(largest) ? largest : null);
      if (video && current && !moving && (video === current.video || url === current.url)) return { ok: false };
      // The site asked to play a short new video, an ad say: it plays it now, rather than once the
      // new video's time to be taken over has run out.
      if (moving && Number.isFinite(video.duration) && video.duration < MIN_SWAP_SECONDS) {
        current.handBack();
        return { ok: false };
      }
      // Its length may not be known yet, or still be the clip's before it, so look again. The site's
      // new video: the look goes on once its length is known, however late.
      if (video && !(video.duration >= MIN_SWAP_SECONDS)) {
        if (moving) {
          current.waitingToPlay = { message, load: current.loads, choice, for: 'length' };
          return { ok: false };
        }
        await pause();
        continue;
      }
      // The video here plays a newer file than the one looked for, which the site has left.
      if (video && video.currentSrc !== url && newerFiles.has(video.currentSrc)) return { ok: false };
      // It plays another file: the worker may be about to name it as newer, so look once more.
      if (video && kind === 'file' && /^https?:/.test(video.currentSrc)
        && video.currentSrc !== url && video.currentSrc !== other) {
        other = video.currentSrc;
        await pause();
        continue;
      }
      if (video) {
        // Only with "Use Sniff Player when you press play" on, as it is now. Pressed play: swapped.
        // Started by itself: only when the page has this one video and "Play when the page loads"
        // is on.
        if (onPress !== true) return { ok: false };
        const turn = turns;
        // What the video plays, and for the site's own video the load: once the settings are read, a
        // video that has moved on since plays something else, whatever was decided for it before.
        const source = video.currentSrc;
        const load = moving ? current.loads : -1;
        const now = await settingsNow(false);
        if (!valid()) return { ok: false };
        if (video.currentSrc !== source || (moving && (current?.video !== video || current.loads !== load))) return { ok: false };
        // The site took back its request to play meanwhile: as before the settings were read, the
        // look waits for it to ask again. Events of that still to be settled are settled first.
        if (moving) await settled();
        if (!valid()) return { ok: false };
        if (moving && (current?.video !== video || current.loads !== load)) return { ok: false };
        if (moving && !siteAskedToPlay(current)) {
          current.waitingToPlay = { message, load: current.loads, choice, for: 'play' };
          return { ok: false };
        }
        // Turned off since: the site's new video is the site's, now rather than once its time is up.
        if (!now) {
          if (moving && current?.video === video) current.handBack();
          return { ok: false };
        }
        // Something changed while the settings were read: look again at the page as it is now.
        if (turn !== turns || !video.isConnected) continue;
        Object.assign(options, { fillOnPlay: now.fillOnPlay, unfillOnEnd: now.unfillOnEnd, skipAds: now.skipAds });
        const pressed = pressedPlay(video);
        const followed = !pressed && !moving && follows(video);
        const allowed = pressed || followed || moving
          || (onLoad === true && allVideos().filter((each) => each.isConnected && bigEnough(each)).length === 1);
        if (!allowed) {
          swapWhenPressed(video, { url, kind, title, options });
          return { ok: false };
        }
        // The next episode in the same video goes on as the last one played, filling the page or not.
        if (moving) options.refill = filled === current.host;
        else if (followed) options.refill = following.filled;
        else if (!pressed) options.loaded = true;
        // Another video on the page started, the next episode say: it takes over from the last.
        if (current) restore(null, true, true, moving);
        swap(video, url, kind, title, options);
        return { ok: true };
      }
      await new Promise((resolve) => { setTimeout(resolve, FIND_INTERVAL_MS); });
    }
    return { ok: false };
  }

  // The Sniff Player button on a video, from buttons.js in this same isolated world, which a page
  // can't reach. The worker has already picked what to play and taken this frame as the tab's swap.
  // Sniff Player in this frame, for the buttons on videos: its video is in a closed shadow root, out
  // of their sight, and Fill the page there is the player's own.
  globalThis.__sniffPlayerEmbedded = () => (current ? {
    video: current.ui.video,
    toggleFill() {
      if (!current) return;
      const on = filled !== current.host;
      current.ui.setFilled(on);
      if (on) fillHere(current.host);
      else unfillHere();
    },
  } : null);

  globalThis.__sniffPlayerSwapVideo = (video, {
    url, kind, title, fillOnPlay, unfillOnEnd, skipAds, choice,
  }) => {
    if (!video.isConnected || current?.video === video) return false;
    // The person chose Sniff Player here again.
    declinedHere = false;
    choices += 1;
    if (current) restore(null, true, true);
    swap(video, url, kind, title, {
      fillOnPlay: fillOnPlay === true, unfillOnEnd: unfillOnEnd === true, skipAds: skipAds === true, pressed: true, choice,
    });
    tellWorker({ type: 'pressedSwap', ...(Number.isInteger(choice) && { choice }) });
    return true;
  };

  chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    if (!message?.sniff || message.buttons) return false;
    if (message.type === 'embed') {
      if (message.kind === 'file') filesFound.add(message.url);
      findAndSwap(message).then(sendResponse, (error) => sendResponse({ ok: false, error: String(error) }));
      return true;
    }
    if (message.type === 'newerFile') {
      filesFound.add(message.url);
      newerFiles.add(message.url);
      return false;
    }
    if (message.type === 'release') {
      // For one choice of the Sniff Player button's, told of late: only that choice's player lets go,
      // not a newer one here, nor a look for one.
      if (Number.isInteger(message.choice)) {
        if (current?.choice === message.choice) restore(null, true, true);
        return false;
      }
      // A video in another frame of this tab takes over, over any decided here before it, and
      // over a look for one still going on here.
      turns += 1;
      choices += 1;
      following = null;
      restore(null, true, true);
      return false;
    }
    if (message.type === 'vouch') {
      vouched.add(message.token);
      setTimeout(() => vouched.delete(message.token), 5000);
    }
    return false;
  });
})();
