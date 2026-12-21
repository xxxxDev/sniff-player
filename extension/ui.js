// The player's look and controls, shared by the player tab and the player put into a page. A
// classic script, so that it can also run where a page's player is swapped out.
globalThis.SniffPlayerUI = (() => {
  'use strict';
  if (globalThis.SniffPlayerUI) return globalThis.SniffPlayerUI;

  const AUTO = '-1';
  const SPEEDS = ['0.5', '0.75', '1', '1.25', '1.5', '2'];
  const ICONS = {
    play: 'M8 5v14l11-7z',
    pause: 'M6 5h4v14H6zm8 0h4v14h-4z',
    volume: 'M3 9v6h4l5 5V4L7 9H3zm13.5 3A4.5 4.5 0 0 0 14 8v8a4.5 4.5 0 0 0 2.5-4zM14 3.2v2.1a7 7 0 0 1 0 13.4v2.1a9 9 0 0 0 0-17.6z',
    muted: 'M3 9v6h4l5 5V4L7 9H3zm18.7 1.3-1.4-1.4L18 11.2l-2.3-2.3-1.4 1.4 2.3 2.3-2.3 2.3 1.4 1.4 2.3-2.3 2.3 2.3 1.4-1.4-2.3-2.3z',
    fill: 'M17 4h3a2 2 0 0 1 2 2v2h-2V6h-3V4zM4 8V6h3V4H4a2 2 0 0 0-2 2v2h2zm16 8v2h-3v2h3a2 2 0 0 0 2-2v-2h-2zM7 18H4v-2H2v2a2 2 0 0 0 2 2h3v-2zM18 8H6v8h12V8z',
    unfill: 'M17 4h3a2 2 0 0 1 2 2v2h-2V6h-3V4zM4 8V6h3V4H4a2 2 0 0 0-2 2v2h2zm16 8v2h-3v2h3a2 2 0 0 0 2-2v-2h-2zM7 18H4v-2H2v2a2 2 0 0 0 2 2h3v-2zM16 10H8v4h8v-4z',
    fullscreen: 'M7 14H5v5h5v-2H7v-3zm-2-4h2V7h3V5H5v5zm12 7h-3v2h5v-5h-2v3zM14 5v2h3v3h2V5h-5z',
    exitFullscreen: 'M5 16h3v3h2v-5H5v2zm3-8H5v2h5V5H8v3zm6 11h2v-3h3v-2h-5v5zm2-11V5h-2v5h5V8h-3z',
    copy: 'M3.9 12c0-1.71 1.39-3.1 3.1-3.1h4V7H7c-2.76 0-5 2.24-5 5s2.24 5 5 5h4v-1.9H7c-1.71 0-3.1-1.39-3.1-3.1zM8 13h8v-2H8v2zm9-6h-4v1.9h4c1.71 0 3.1 1.39 3.1 3.1s-1.39 3.1-3.1 3.1h-4V17h4c2.76 0 5-2.24 5-5s-2.24-5-5-5z',
    copied: 'M9 16.2 4.8 12l-1.4 1.4L9 19 21 7l-1.4-1.4L9 16.2z',
    copyFailed: 'M18.3 5.7 16.9 4.3 12 9.2 7.1 4.3 5.7 5.7l4.9 4.9-4.9 4.9 1.4 1.4 4.9-4.9 4.9 4.9 1.4-1.4-4.9-4.9z',
    pip: 'M19 11h-8v6h8v-6zm4 8V5a2 2 0 0 0-2-2H3a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h18a2 2 0 0 0 2-2zm-2 0H3V5h18v14z',
    original: 'M12 4V1L8 5l4 4V6c3.31 0 6 2.69 6 6 0 1.01-.25 1.97-.7 2.8l1.46 1.46A7.93 7.93 0 0 0 20 12c0-4.42-3.58-8-8-8zm0 14c-3.31 0-6-2.69-6-6 0-1.01.25-1.97.7-2.8L5.24 7.74A7.93 7.93 0 0 0 4 12c0 4.42 3.58 8 8 8v3l4-4-4-4v3z',
  };

  // Everything sits inside .sp, absolutely, so the same rules work in a tab and in a box on a page.
  const CSS = `
    .sp, .sp * { box-sizing: border-box; }
    .sp {
      position: absolute; inset: 0; overflow: hidden; background: #000; color: #e6edf2; text-align: left; container-type: size;
      font: 13px/1.45 -apple-system, "PingFang TC", "Microsoft JhengHei", sans-serif; letter-spacing: normal;
    }
    .sp.idle { cursor: none; }
    .sp video { position: absolute; inset: 0; width: 100%; height: 100%; object-fit: contain; background: #000; }
    .sp .bar {
      position: absolute; inset: 0 0 auto; display: flex; align-items: center; gap: 6px; padding: 6px 8px 6px 14px;
      background: linear-gradient(rgba(0, 0, 0, .85), transparent); transition: opacity .2s;
    }
    .sp .title { flex: 1; min-width: 0; overflow: hidden; white-space: nowrap; text-overflow: ellipsis; font-size: 14px; }
    .sp.idle .bar, .sp.idle .controls { opacity: 0; pointer-events: none; }
    .sp button {
      margin: 0; padding: 3px 8px; border: 1px solid #3a4853; border-radius: 5px; background: #151b20;
      color: #e6edf2; font: inherit; cursor: pointer; min-width: 0; min-height: 0; text-transform: none; box-shadow: none;
    }
    .sp button:hover { border-color: #52c9f4; }
    .sp [hidden] { display: none !important; }
    .sp .controls {
      position: absolute; inset: auto 0 0; padding: 18px 12px 6px;
      background: linear-gradient(transparent, rgba(0, 0, 0, .85)); transition: opacity .2s;
    }
    .sp .row { display: flex; align-items: center; gap: 6px; height: 36px; }
    .sp .spacer { flex: 1; }
    .sp .time { font-variant-numeric: tabular-nums; white-space: nowrap; padding-left: 4px; }
    .sp .live { color: #ff5a5a; font-weight: 600; }
    .sp button.icon {
      display: grid; place-items: center; width: 36px; height: 36px; padding: 0; border: 0; border-radius: 6px;
      background: transparent; color: #fff;
    }
    .sp button.icon:hover { background: rgba(255, 255, 255, .12); }
    .sp button.icon:focus-visible { outline: 2px solid #52c9f4; }
    .sp button.icon svg { width: 22px; height: 22px; fill: currentColor; }
    .sp .volume-box { display: flex; align-items: center; }
    .sp input[type="range"] { accent-color: #52c9f4; cursor: pointer; margin: 0; padding: 0; background: transparent; }
    .sp .volume { width: 0; opacity: 0; transition: width .15s, opacity .15s; }
    .sp .volume-box:hover .volume, .sp .volume:focus-visible { width: 80px; opacity: 1; }
    .sp .seek { display: block; width: 100%; height: 14px; }
    .sp .seek:disabled { visibility: hidden; }
    .sp .menu {
      position: absolute; bottom: 52px; display: flex; flex-direction: column; min-width: 120px;
      max-height: calc(100cqh - 64px); overflow-y: auto; padding: 4px; background: #151b20; border: 1px solid #3a4853; border-radius: 8px;
    }
    .sp .menu > div, .sp .menu [data-id="options"] { display: flex; flex-direction: column; }
    .sp .menu button {
      display: flex; justify-content: space-between; gap: 16px; border: 0; padding: 8px 10px; background: transparent;
      text-align: left; white-space: nowrap;
    }
    .sp .menu button:hover { background: #222b32; }
    .sp .menu .value { color: #8d9ba6; }
    .sp .menu .heading { padding: 6px 10px; color: #8d9ba6; font-size: 12px; border-bottom: 1px solid #27313a; }
    .sp button.text {
      height: 30px; padding: 0 8px; border: 0; border-radius: 6px; background: transparent; color: #fff;
      font-weight: 600; white-space: nowrap; font-variant-numeric: tabular-nums;
    }
    .sp button.text:hover { background: rgba(255, 255, 255, .12); }
    @container (max-width: 560px) { .sp .time { display: none; } }
    @container (max-width: 440px) { .sp [data-id="pip"] { display: none; } }
    .sp .menu [aria-checked="true"]::after { content: "✓"; color: #52c9f4; }
    .sp .unmute {
      position: absolute; top: 50%; left: 50%; transform: translate(-50%, -50%); padding: 10px 18px; border: 0;
      border-radius: 999px; background: rgba(0, 0, 0, .7); color: #fff; font-size: 15px;
    }
    .sp .error {
      position: absolute; top: 50%; left: 50%; width: min(520px, calc(100% - 32px)); transform: translate(-50%, -50%);
      padding: 20px; background: #151b20; border: 1px solid #3a4853; border-radius: 8px;
    }
    .sp .error h2 { margin: 0 0 8px; font-size: 16px; color: #e6edf2; }
    .sp .error p { margin: 0 0 14px; color: #b7c3cc; word-break: break-word; }
    .sp .error button + button { margin-left: 8px; }
  `;

  // Built element by element: a page's Trusted Types policy can forbid setting HTML from strings.
  function el(tag, attrs = {}, ...children) {
    const element = document.createElement(tag);
    for (const [name, value] of Object.entries(attrs)) {
      if (value === true) element.setAttribute(name, '');
      else element.setAttribute(name, value);
    }
    element.append(...children);
    return element;
  }
  const iconButton = (id, attrs = {}) => el('button', { class: 'icon', 'data-id': id, type: 'button', ...attrs });
  function markup() {
    return [
      el('video', { id: 'video', playsinline: true }),
      el('header', { class: 'bar' }, el('span', { class: 'title' }), iconButton('copy'), iconButton('original', { hidden: true })),
      el('button', { class: 'unmute', type: 'button', 'data-text': 'tapToUnmute', hidden: true }),
      el('footer', { class: 'controls' },
        el('input', { class: 'seek', type: 'range', min: '0', max: '1000', value: '0', step: '1', 'data-label': 'seek' }),
        el('div', { class: 'row' },
          iconButton('play'),
          el('span', { class: 'time' }, '0:00'),
          el('span', { class: 'spacer' }),
          el('button', { class: 'text', id: 'menu-quality', 'data-id': 'quality', type: 'button', 'aria-haspopup': 'menu', hidden: true },
            el('span', { id: 'quality-value', 'data-id': 'quality-value' })),
          el('button', { class: 'text', 'data-id': 'speed', type: 'button', 'aria-haspopup': 'menu' },
            el('span', { 'data-id': 'speed-value' }, '1x')),
          el('span', { class: 'volume-box' },
            iconButton('mute'),
            el('input', { class: 'volume', type: 'range', min: '0', max: '1', step: '0.05', value: '1', 'data-label': 'volume' })),
          iconButton('pip'),
          iconButton('fill', { hidden: true }),
          iconButton('fullscreen')),
        el('div', { class: 'menu', role: 'menu', hidden: true },
          el('div', { class: 'heading', 'data-id': 'heading' }),
          el('div', { id: 'menu-options', 'data-id': 'options' }))),
      el('section', { id: 'error', class: 'error', role: 'alert', hidden: true },
        el('h2', { id: 'error-title' }), el('p'),
        el('button', { 'data-id': 'retry', type: 'button', 'data-text': 'retry' }),
        el('button', { 'data-id': 'error-original', type: 'button', 'data-text': 'sitePlayer', hidden: true })),
    ];
  }

  function formatTime(seconds) {
    const s = Math.max(0, Math.floor(seconds));
    const h = Math.floor(s / 3600);
    const m = Math.floor((s % 3600) / 60);
    const rest = String(s % 60).padStart(2, '0');
    return h ? `${h}:${String(m).padStart(2, '0')}:${rest}` : `${m}:${rest}`;
  }

  /**
   * Builds the player into root (a document body or a shadow root) and wires its controls.
   * keyTarget gets the keyboard; fullscreenTarget goes full screen. onFill(on) and onBack(time)
   * are for a player in a page; without them their buttons stay hidden.
   */
  function create({ root, t, title, src, keyTarget, fullscreenTarget, onFill, onBack, onRetry, unfillOnEnd = false, isTab = false, muted = false }) {
    const sheet = new CSSStyleSheet();
    sheet.replaceSync(CSS);
    // Where the list of choices sits, above its button. Kept in the sheet rather than inline,
    // which a page's style policy can block.
    sheet.insertRule('.sp .menu { left: 12px; }', sheet.cssRules.length);
    const menuPlace = sheet.cssRules[sheet.cssRules.length - 1].style;
    const sheetHost = root.adoptedStyleSheets ? root : document;
    sheetHost.adoptedStyleSheets = [...sheetHost.adoptedStyleSheets, sheet];

    const box = document.createElement('div');
    box.className = 'sp';
    if (isTab) box.style.position = 'fixed';
    box.append(...markup());
    root.append(box);
    const q = (selector) => box.querySelector(selector);
    const part = (id) => box.querySelector(`[data-id="${id}"]`);
    box.querySelectorAll('[data-text]').forEach((element) => { element.textContent = t(element.dataset.text); });
    box.querySelectorAll('[data-label]').forEach((element) => element.setAttribute('aria-label', t(element.dataset.label)));

    const video = q('video');
    const titleElement = q('.title');
    titleElement.textContent = title;
    titleElement.title = src;

    function setIcon(button, icon, label) {
      const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
      svg.setAttribute('viewBox', '0 0 24 24');
      svg.setAttribute('aria-hidden', 'true');
      const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
      path.setAttribute('d', ICONS[icon]);
      svg.append(path);
      button.replaceChildren(svg);
      button.setAttribute('aria-label', label);
      button.title = label;
    }

    // Playing. The browser may refuse to start with sound, and then it starts muted with a
    // button to turn the sound on.
    const unmute = q('.unmute');
    async function startPlaying() {
      try {
        await video.play();
      } catch (error) {
        if (error?.name !== 'NotAllowedError' || video.muted) return;
        video.muted = true;
        try {
          await video.play();
          unmute.hidden = false;
        } catch {
          video.muted = false;
        }
      }
    }
    unmute.addEventListener('click', () => { video.muted = false; unmute.hidden = true; });
    video.addEventListener('volumechange', () => { if (!video.muted) unmute.hidden = true; });

    const playButton = part('play');
    const togglePlay = () => (video.paused ? video.play().catch(() => {}) : video.pause());
    const showPlayState = () => setIcon(playButton, video.paused ? 'play' : 'pause', video.paused ? t('play') : t('pause'));
    video.addEventListener('play', showPlayState);
    video.addEventListener('pause', showPlayState);
    playButton.addEventListener('click', togglePlay);
    video.addEventListener('click', () => (unmute.hidden ? togglePlay() : unmute.click()));
    showPlayState();

    // A live stream has no end; its seek bar covers what the stream keeps, if anything.
    const seek = q('.seek');
    const timeText = q('.time');
    function seekRange() {
      if (Number.isFinite(video.duration)) return [0, video.duration];
      const { seekable } = video;
      return seekable.length ? [seekable.start(0), seekable.end(seekable.length - 1)] : [0, 0];
    }
    let seeking = false;
    function showTime() {
      const [start, end] = seekRange();
      seek.disabled = end - start < 1;
      if (!seeking && end > start) seek.value = String(Math.round(((video.currentTime - start) / (end - start)) * 1000));
      if (!Number.isFinite(video.duration) && video.duration > 0) {
        const live = document.createElement('span');
        live.className = 'live';
        live.textContent = t('live');
        timeText.replaceChildren(live);
      } else {
        timeText.textContent = Number.isFinite(video.duration) && video.duration > 0
          ? `${formatTime(video.currentTime)} / ${formatTime(video.duration)}`
          : formatTime(video.currentTime);
      }
    }
    ['timeupdate', 'durationchange', 'loadedmetadata', 'progress'].forEach((type) => video.addEventListener(type, showTime));
    seek.addEventListener('input', () => {
      seeking = true;
      const [start, end] = seekRange();
      video.currentTime = start + (Number(seek.value) / 1000) * (end - start);
    });
    seek.addEventListener('change', () => { seeking = false; });
    showTime();

    const muteButton = part('mute');
    const volume = q('.volume');
    function showVolume() {
      const silent = video.muted || video.volume === 0;
      setIcon(muteButton, silent ? 'muted' : 'volume', silent ? t('unmute') : t('mute'));
      volume.value = String(video.muted ? 0 : video.volume);
    }
    video.addEventListener('volumechange', showVolume);
    // Set before the controls first show it: a change on a video that isn't in the page yet can
    // pass without a volumechange event, and the button would show sound on a muted video.
    video.muted = muted;
    muteButton.addEventListener('click', () => {
      if (video.muted || video.volume === 0) {
        video.muted = false;
        if (video.volume === 0) video.volume = 1;
      } else video.muted = true;
    });
    volume.addEventListener('input', () => {
      video.volume = Number(volume.value);
      video.muted = video.volume === 0;
    });
    showVolume();

    // Full screen takes the whole player, so the controls stay.
    const fullscreenButton = part('fullscreen');
    const toggleFullscreen = () => (document.fullscreenElement
      ? document.exitFullscreen()
      : fullscreenTarget.requestFullscreen()).catch(() => {});
    function showFullscreen() {
      const on = document.fullscreenElement === fullscreenTarget;
      setIcon(fullscreenButton, on ? 'exitFullscreen' : 'fullscreen', on ? t('exitFullscreen') : t('fullscreen'));
    }
    document.addEventListener('fullscreenchange', showFullscreen);
    fullscreenButton.addEventListener('click', toggleFullscreen);
    video.addEventListener('dblclick', toggleFullscreen);
    showFullscreen();

    // Filling the page, for a player in a page. A tab of its own already fills the window.
    const fillButton = part('fill');
    let filled = false;
    const showFill = () => setIcon(fillButton, filled ? 'unfill' : 'fill', filled ? t('exitFillPage') : t('fillPage'));
    function setFilled(on) {
      filled = on;
      showFill();
    }
    function toggleFill() {
      if (!onFill) return;
      if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
      setFilled(!filled);
      onFill(filled);
    }
    fillButton.hidden = !onFill;
    fillButton.addEventListener('click', toggleFill);
    // When the setting is on, the page comes back once the video ends.
    video.addEventListener('ended', () => { if (filled && unfillOnEnd) toggleFill(); });
    showFill();

    // Speed and quality each open a short list of choices above the controls.
    const menu = q('.menu');
    let menuFor = null;
    function closeMenu() {
      menu.hidden = true;
      menuFor?.setAttribute('aria-expanded', 'false');
      menuFor = null;
    }
    function openChoices(button, heading, choices, current, onPick) {
      if (menuFor === button) return closeMenu();
      closeMenu();
      part('heading').textContent = heading;
      part('options').replaceChildren(...choices.map((choice) => {
        const item = document.createElement('button');
        item.type = 'button';
        item.setAttribute('role', 'menuitemradio');
        item.setAttribute('aria-checked', String(choice.value === current));
        item.textContent = choice.label;
        item.addEventListener('click', () => { onPick(choice.value); closeMenu(); });
        return item;
      }));
      menu.hidden = false;
      // Centred over the button, without leaving the player.
      const controls = q('.controls').getBoundingClientRect();
      const anchor = button.getBoundingClientRect();
      const width = menu.offsetWidth;
      const left = anchor.left - controls.left + anchor.width / 2 - width / 2;
      menuPlace.left = `${Math.max(8, Math.min(left, controls.width - width - 8))}px`;
      menuFor = button;
      button.setAttribute('aria-expanded', 'true');
      return undefined;
    }
    box.addEventListener('click', (event) => {
      if (menuFor && !menu.contains(event.target) && !menuFor.contains(event.target)) closeMenu();
    });

    const speedButton = part('speed');
    speedButton.title = t('speed');
    speedButton.setAttribute('aria-label', t('speed'));
    speedButton.addEventListener('click', (event) => {
      event.stopPropagation();
      openChoices(speedButton, t('speed'), SPEEDS.map((value) => ({ value, label: `${value}x` })), String(video.playbackRate), (value) => {
        video.playbackRate = Number(value);
        video.defaultPlaybackRate = video.playbackRate;
        part('speed-value').textContent = `${value}x`;
      });
    });

    // Qualities, filled in once a stream says it has more than one.
    const quality = { choices: [], value: AUTO, autoLabel: t('auto'), pick: null };
    const qualityButton = part('quality');
    qualityButton.title = t('quality');
    qualityButton.setAttribute('aria-label', t('quality'));
    function showQuality() {
      const picked = quality.choices.find((choice) => choice.value === quality.value);
      part('quality-value').textContent = quality.value === AUTO ? quality.autoLabel : picked?.label || '';
    }
    qualityButton.addEventListener('click', (event) => {
      event.stopPropagation();
      openChoices(qualityButton, t('quality'),
        quality.choices.map((choice) => (choice.value === AUTO ? { ...choice, label: quality.autoLabel } : choice)),
        quality.value, (value) => {
          quality.value = value;
          quality.pick?.(Number(value));
          showQuality();
        });
    });

    const copyButton = part('copy');
    setIcon(copyButton, 'copy', t('copyUrl'));
    // Copied only once the clipboard took it. Without a clipboard here, or refused, the button says so
    // for a moment and can be pressed again.
    // Only the last press shows: an earlier one answering late, or one answering after the player
    // was taken away, changes nothing.
    let copyTimer = 0;
    let copyPress = 0;
    let gone = false;
    copyButton.addEventListener('click', async () => {
      const press = ++copyPress;
      clearTimeout(copyTimer);
      let copied = false;
      try {
        await navigator.clipboard.writeText(src);
        copied = true;
      } catch {
        // Shown on the button.
      }
      if (gone || press !== copyPress) return;
      setIcon(copyButton, copied ? 'copied' : 'copyFailed', copied ? t('copied') : t('copyFailed'));
      copyTimer = setTimeout(() => setIcon(copyButton, 'copy', t('copyUrl')), copied ? 1200 : 2500);
    });

    const pipButton = part('pip');
    setIcon(pipButton, 'pip', t('pictureInPicture'));
    pipButton.hidden = !document.pictureInPictureEnabled;
    pipButton.addEventListener('click', async () => {
      try {
        if (document.pictureInPictureElement) await document.exitPictureInPicture();
        else await video.requestPictureInPicture();
      } catch {
        // The video has nothing to show yet.
      }
    });

    // Back to the site's own player, at the same point of the video.
    setIcon(part('original'), 'original', t('sitePlayer'));
    for (const button of [part('original'), part('error-original')]) {
      button.hidden = !onBack;
      button.addEventListener('click', () => {
        closeMenu();
        video.pause();
        onBack?.(Number.isFinite(video.duration) ? video.currentTime : null);
      });
    }

    const errorBox = q('.error');
    part('retry').addEventListener('click', () => { errorBox.hidden = true; onRetry(); });
    function showError(heading, detail) {
      errorBox.querySelector('h2').textContent = heading;
      errorBox.querySelector('p').textContent = detail;
      errorBox.hidden = false;
      box.classList.remove('idle');
    }

    // The controls hide while the video plays and the mouse is still, and at once when it leaves.
    let idleTimer;
    function wake() {
      box.classList.remove('idle');
      clearTimeout(idleTimer);
      idleTimer = setTimeout(() => {
        if (!video.paused && errorBox.hidden && menu.hidden && !box.querySelector('.controls:hover, .bar:hover')) {
          box.classList.add('idle');
        }
      }, 2500);
    }
    box.addEventListener('mousemove', wake);
    box.addEventListener('mouseleave', () => {
      if (video.paused || !errorBox.hidden) return;
      closeMenu();
      clearTimeout(idleTimer);
      box.classList.add('idle');
    });
    video.addEventListener('pause', wake);
    wake();

    keyTarget.addEventListener('keydown', (event) => {
      // Only real key presses: in a page, the page's own scripts can dispatch fake ones.
      if (!event.isTrusted) return;
      wake();
      const target = event.composedPath()[0];
      if (target?.closest?.('select') || event.metaKey || event.ctrlKey || event.altKey) return;
      if (target?.closest?.('button') && (event.key === ' ' || event.key === 'Enter')) return;
      const actions = {
        ' ': togglePlay,
        k: togglePlay,
        ArrowLeft: () => { video.currentTime -= 5; },
        ArrowRight: () => { video.currentTime += 5; },
        ArrowUp: () => { video.volume = Math.min(1, video.volume + 0.1); video.muted = false; },
        ArrowDown: () => { video.volume = Math.max(0, video.volume - 0.1); },
        m: () => { video.muted = !video.muted; },
        f: toggleFullscreen,
        w: toggleFill,
        Escape: () => {
          if (!menu.hidden) closeMenu();
          else if (filled && !document.fullscreenElement) toggleFill();
        },
      };
      const action = actions[event.key.length === 1 ? event.key.toLowerCase() : event.key];
      if (!action) return;
      event.preventDefault();
      event.stopPropagation();
      action();
    });

    // A player in a page is taken away and built again, each episode say: what it left on the page
    // goes with it. Safe to call more than once.
    function destroy() {
      gone = true;
      document.removeEventListener('fullscreenchange', showFullscreen);
      clearTimeout(idleTimer);
      clearTimeout(copyTimer);
    }

    return {
      video,
      box,
      startPlaying,
      showError,
      setFilled,
      destroy,
      /** choices: [{ value: String(level index), label }], best first. pick(index) switches. */
      setQualities(choices, pick) {
        if (choices.length < 2) return;
        quality.choices = [{ value: AUTO, label: t('auto') }, ...choices];
        quality.pick = pick;
        part('quality').hidden = false;
        showQuality();
      },
      setAutoQuality(label) {
        quality.autoLabel = label ? t('autoLevel', label) : t('auto');
        showQuality();
      },
    };
  }

  function networkMessage(t, code) {
    if (code === 401 || code === 403) return [t('errRefusedTitle', code), t('errRefusedDetail')];
    if (code === 410) return [t('errExpiredTitle'), t('errExpiredDetail')];
    if (code === 404) return [t('errNotFoundTitle'), t('errNotFoundDetail')];
    if (code) return [t('errServerTitle', code), t('errServerDetail')];
    return [t('errOfflineTitle'), t('errOfflineDetail')];
  }

  function hlsErrorMessage(t, data) {
    if (data.type === Hls.ErrorTypes.KEY_SYSTEM_ERROR || /^key/i.test(data.details)) return [t('errDrmTitle'), t('errDrmDetail')];
    if (data.type === Hls.ErrorTypes.NETWORK_ERROR) return networkMessage(t, data.response?.code);
    return [t('errPlayTitle'), data.details || t('errDecodeDetail')];
  }

  /** Puts a stream's qualities into the menu, best first, and keeps Auto's label current. */
  function levelLabel({ height, frameRate, bitrate }) {
    if (!height) return `${Math.round(bitrate / 1000)} kbps`;
    return frameRate >= 48 ? `${height}p${Math.round(frameRate)}` : `${height}p`;
  }

  function offerQualities(ui, hls) {
    const label = (level) => levelLabel({ height: level.height, frameRate: Number(level.attrs?.['FRAME-RATE']), bitrate: level.bitrate });
    const choices = hls.levels
      .map((level, index) => ({ value: String(index), label: label(level), height: level.height || 0, bitrate: level.bitrate }))
      .sort((a, b) => b.height - a.height || b.bitrate - a.bitrate);
    ui.setQualities(choices, (index) => { hls.currentLevel = index; });
    hls.on(Hls.Events.LEVEL_SWITCHED, (_event, { level }) => {
      const current = hls.levels[level];
      ui.setAutoQuality(current?.height ? label(current) : '');
    });
  }

  // Ads a video host puts into a stream. Only what can't be mistaken for the video: in a complete
  // playlist, a short run between two discontinuities, all of it from another folder than the
  // video, with the video's own segment numbers going straight on after it.

  const MAX_AD_SECONDS = 120;
  const MIN_MAIN_SHARE = 0.8;

  function numbered(url) {
    const match = /^(.*?)(\d+)(\.[a-z0-9]+)$/i.exec(url.pathname.split('/').pop());
    // A number too long to count exactly could look like the next one.
    return match && match[2].length < 16 ? { name: match[1], number: Number(match[2]), type: match[3] } : null;
  }

  /** { text, cuts }: the playlist without its ads, and each cut's place in what's left and length. */
  function withoutAds(text, baseUrl) {
    const asIs = { text, cuts: [] };
    if (!/^#EXT-X-ENDLIST/m.test(text) || !/^#EXT-X-DISCONTINUITY\s*$/m.test(text) || /^#EXT-X-BYTERANGE/m.test(text)) return asIs;
    // Without its own IV, an encrypted segment is read by its place in the list, which a cut moves.
    if (/^#EXT-X-KEY:(?!.*METHOD=NONE)(?!.*\bIV=)/m.test(text)) return asIs;

    const blocks = [{ lines: [], segments: [], seconds: 0 }];
    const byFolder = new Map();
    let seconds = 0;
    let total = 0;
    for (const raw of text.split(/\r?\n/)) {
      const line = raw.trim();
      if (line === '#EXT-X-DISCONTINUITY') {
        blocks.push({ lines: [], segments: [], seconds: 0 });
        continue;
      }
      const block = blocks.at(-1);
      block.lines.push(raw);
      if (line.startsWith('#EXTINF:')) {
        seconds = parseFloat(line.slice(8)) || 0;
      } else if (line && !line.startsWith('#')) {
        let url;
        try {
          url = new URL(line, baseUrl);
        } catch {
          return asIs;
        }
        const folder = url.origin + url.pathname.slice(0, url.pathname.lastIndexOf('/') + 1);
        block.segments.push({ url, folder });
        block.seconds += seconds;
        total += seconds;
        byFolder.set(folder, (byFolder.get(folder) || 0) + seconds);
        seconds = 0;
      }
    }
    const [main, mainSeconds] = [...byFolder].reduce((best, each) => (!best || each[1] > best[1] ? each : best), null) || [];
    if (!main || mainSeconds < total * MIN_MAIN_SHARE) return asIs;

    const all = (block, test) => block.segments.length > 0 && block.segments.every(({ folder }) => test(folder));
    const has = (list, tag) => list.some(({ lines }) => lines.some((line) => line.trim().startsWith(tag)));
    const kept = [];
    const cuts = [];
    let at = 0;
    for (let i = 0; i < blocks.length; i += 1) {
      let end = i;
      while (end < blocks.length && all(blocks[end], (folder) => folder !== main)) end += 1;
      const ads = blocks.slice(i, end);
      const cutsBefore = cuts.length;
      const before = blocks[i - 1]?.segments.at(-1);
      const after = blocks[end]?.segments[0];
      const last = before?.folder === main && numbered(before.url);
      const next = after?.folder === main && numbered(after.url);
      const length = ads.reduce((sum, block) => sum + block.seconds, 0);
      if (ads.length && last && next && last.name === next.name && last.type === next.type
        && next.number === last.number + 1 && length <= MAX_AD_SECONDS
        // A key or header the ad sets would otherwise still apply to the video after it.
        && ['#EXT-X-KEY', '#EXT-X-MAP'].every((tag) => !has(ads, tag) || has([blocks[end]], tag))) {
        cuts.push({ at, length });
      }
      // The whole run goes or stays; then the block after it, unless that starts another run.
      if (cuts.length === cutsBefore) ads.forEach((block) => { kept.push(block); at += block.seconds; });
      if (end < blocks.length) {
        kept.push(blocks[end]);
        at += blocks[end].seconds;
      }
      i = end;
    }
    if (!cuts.length) return asIs;
    return { text: kept.map(({ lines }) => lines.join('\n')).join('\n#EXT-X-DISCONTINUITY\n'), cuts };
  }

  /**
   * The playlist loader for hls.js that leaves ads out. onCuts(cuts) hears what was cut. A stream of several qualities, or with its sound or subtitles in playlists of their
   * own, stays as it is: they have to line up, and nothing makes each lose the same parts.
   */
  function adFreeLoader(onCuts) {
    let apart = false;
    return class extends Hls.DefaultConfig.loader {
      load(context, config, callbacks) {
        const onSuccess = (response, stats, loaded, details) => {
          const { data } = response;
          if (typeof data === 'string' && (/^#EXT-X-MEDIA:.*\bURI=/m.test(data)
            || (data.match(/^#EXT-X-STREAM-INF:/gm) || []).length > 1)) apart = true;
          // A master, or the one playlist of a stream without a master, comes as a manifest.
          const own = ['manifest', 'level'].includes(loaded.type);
          if (typeof data === 'string' && data.includes('#EXTINF:') && own && !apart) {
            const { text, cuts } = withoutAds(data, response.url || loaded.url);
            response.data = text;
            onCuts?.(cuts);
          }
          callbacks.onSuccess(response, stats, loaded, details);
        };
        super.load(context, config, { ...callbacks, onSuccess });
      }
    };
  }

  // Between the time in a stream with its ads and in the one without them.
  function withoutAdsTime(time, cuts) {
    let removed = 0;
    for (const { at, length } of cuts) {
      if (time <= at + removed) break;
      removed += Math.min(length, time - at - removed);
    }
    return time - removed;
  }

  function withAdsTime(time, cuts) {
    return cuts.reduce((sum, { at, length }) => (time >= at ? sum + length : sum), time);
  }

  // An ad the playlist doesn't show, between discontinuities like many others put there to hide it:
  // the video's own timestamps go straight on after it, and the ad's don't. The first timestamp of
  // a segment is read from its start, in an MPEG transport stream that isn't encrypted.

  const PROBE_BYTES = 188 * 1000;
  const PROBE_MS = 8000;
  const MAX_PROBES = 40;
  const PROBES_AT_ONCE = 6;
  const MAX_PROBES_IN_ALL = 200;
  const SAME_TIMELINE = 0.5;
  const TS_CLOCK = 90000;

  /** The first video or audio timestamp in the start of a transport stream, in seconds, or null. */
  function firstTimestamp(bytes) {
    for (let at = 0; at + 188 <= bytes.length; at += 188) {
      if (bytes[at] !== 0x47) return null;
      const control = (bytes[at + 3] >> 4) & 3;
      const start = at + 4 + (control & 2 ? 1 + bytes[at + 4] : 0);
      const isPes = (bytes[at + 1] & 0x40) && (control & 1) && start + 14 <= at + 188
        && bytes[start] === 0 && bytes[start + 1] === 0 && bytes[start + 2] === 1;
      if (isPes && bytes[start + 3] >= 0xc0 && bytes[start + 3] <= 0xef && bytes[start + 7] & 0x80) {
        const [a, b, c, d, e] = bytes.subarray(start + 9, start + 14);
        return (((a >> 1) & 7) * 2 ** 30 + (b << 22) + ((c >> 1) << 15) + (d << 7) + (e >> 1)) / TS_CLOCK;
      }
    }
    return null;
  }

  async function readTimestamp(url) {
    const response = await fetch(url, { signal: AbortSignal.timeout(PROBE_MS) });
    if (!response.ok || !response.body) return null;
    const reader = response.body.getReader();
    const bytes = new Uint8Array(PROBE_BYTES);
    let length = 0;
    while (length < PROBE_BYTES) {
      const { done, value } = await reader.read();
      if (done) break;
      bytes.set(value.subarray(0, PROBE_BYTES - length), length);
      length += Math.min(value.length, PROBE_BYTES - length);
      const found = length >= 188 * 20 ? firstTimestamp(bytes.subarray(0, length)) : null;
      if (found !== null) {
        reader.cancel().catch(() => {});
        return found;
      }
    }
    reader.cancel().catch(() => {});
    return firstTimestamp(bytes.subarray(0, length));
  }

  /** Skips such ads as they come, in a complete stream with its sound in the same segments. */
  function skipHiddenAds(hls, video) {
    const offsets = new Map(); // By discontinuity: its timestamps against the stream's time.
    const asked = new Map(); // By discontinuity: a timestamp being read.
    const looked = new Set();
    const ads = []; // { from, to }: the ad's first fragment, and the video's next one.
    let probes = 0;
    let timer = 0;

    const firstOf = (fragments, cc) => fragments.find((fragment) => fragment.cc === cc);
    const starts = (fragments) => fragments.filter((fragment, i) => fragment.cc !== fragments[i - 1]?.cc);
    async function offsetOf(fragment) {
      const { cc } = fragment;
      if (!offsets.has(cc) && !asked.has(cc)) {
        if (probes >= MAX_PROBES_IN_ALL || (fragment.decryptdata && fragment.decryptdata.method !== 'NONE')) return null;
        probes += 1;
        asked.set(cc, readTimestamp(fragment.url).catch(() => null).then((time) => {
          if (time !== null && !offsets.has(cc)) offsets.set(cc, time - fragment.start);
        }));
      }
      if (!offsets.has(cc)) await asked.get(cc);
      return offsets.get(cc) ?? null;
    }

    /** Reads several at a time, before they are looked at one by one: an ad may be seconds away. */
    function readAhead(list, at) {
      list.slice(at, at + PROBES_AT_ONCE).forEach(offsetOf);
    }

    /** Whether nothing shortly before a break goes straight on after it. Not sure counts as no. */
    async function startsAnew(fragments, first) {
      const at = offsets.get(first.cc) + first.start;
      const earlier = starts(fragments).filter((fragment) => fragment.cc < first.cc).reverse();
      let after = first;
      for (let i = 0; ; i += 1) {
        if (!earlier[i] || first.start - after.start > MAX_AD_SECONDS) return true;
        if (i % PROBES_AT_ONCE === 0) readAhead(earlier, i);
        const was = await offsetOf(earlier[i]);
        if (was === null) return false;
        if (i && Math.abs(was + after.start - at) < SAME_TIMELINE) return false;
        after = earlier[i];
      }
    }

    async function look(details, cc) {
      const { fragments } = details;
      const first = firstOf(fragments, cc);
      if (!first || details.live || details.partList || looked.has(cc)) return;
      looked.add(cc);
      const before = fragments[first.sn - fragments[0].sn - 1];
      const here = offsets.get(cc);
      const was = before ? await offsetOf(firstOf(fragments, before.cc)) : null;
      if (was === null || Math.abs(here - was) < SAME_TIMELINE) return;
      // Started after an ad, this may be the video going on, and the part before it the ad.
      const anew = startsAnew(fragments, first);
      // Where the video goes on: the stream's time has moved by the ad's length, its own hasn't.
      const later = starts(fragments).filter((fragment) => fragment.cc > cc);
      for (let i = 0; i < MAX_PROBES; i += 1) {
        const after = later[i];
        if (!after) return;
        const length = after.start - first.start;
        if (length > MAX_AD_SECONDS || length > details.totalduration * (1 - MIN_MAIN_SHARE)) return;
        if (i % PROBES_AT_ONCE === 0) readAhead(later, i);
        const then = await offsetOf(after);
        // A part that only goes on from the break itself isn't the video's: its timestamps may pass
        // the same point.
        if (then !== null && Math.abs(then - here) >= SAME_TIMELINE && Math.abs(then + length - was) < SAME_TIMELINE) {
          if (!(await anew)) return;
          ads.push({ from: first, to: after });
          for (const fragment of fragments) if (fragment.cc >= cc && fragment.cc <= after.cc) looked.add(fragment.cc);
          skip();
          return;
        }
      }
    }

    function skip() {
      clearTimeout(timer);
      for (const { from, to } of ads) {
        const wait = from.start - video.currentTime;
        if (wait <= 0.05 && video.currentTime < to.start - 0.1) video.currentTime = to.start + 0.02;
        // Between two time updates the ad would show for a moment.
        else if (wait > 0 && wait < 1 && !video.paused) timer = setTimeout(skip, (wait * 1000) / video.playbackRate);
      }
    }
    for (const type of ['timeupdate', 'seeking', 'playing']) video.addEventListener(type, skip);
    hls.on(Hls.Events.DESTROYING, () => {
      clearTimeout(timer);
      for (const type of ['timeupdate', 'seeking', 'playing']) video.removeEventListener(type, skip);
    });

    hls.on(Hls.Events.INIT_PTS_FOUND, (_event, { frag, id, initPTS, timescale }) => {
      const details = hls.levels?.[frag.level]?.details;
      // Sound in segments of its own would be off from the video after a skip found in one of them.
      if (id !== 'main' || !details || hls.audioTracks.length || !Number.isFinite(initPTS)) return;
      if (frag.decryptdata && frag.decryptdata.method !== 'NONE') return;
      offsets.set(frag.cc, initPTS / timescale);
      look(details, frag.cc);
    });
  }

  return {
    firstTimestamp, skipHiddenAds,
    create, AUTO, networkMessage, hlsErrorMessage, offerQualities, withoutAds, adFreeLoader, withoutAdsTime, withAdsTime,
  };
})();
