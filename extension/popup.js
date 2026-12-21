import { localizePage, t } from './lib/i18n.js';
import { displayName, formatDuration, formatSize, listedVideos, playerPath } from './lib/media.js';

localizePage();

const list = document.getElementById('list');
const empty = document.getElementById('empty');

// ?tab= shows the list of a given tab when this page is opened as a tab of its own.
async function targetTab() {
  const requested = Number(new URLSearchParams(location.search).get('tab'));
  if (requested) return chrome.tabs.get(requested);
  const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
  return tab;
}

function describe(entry) {
  const parts = [new URL(entry.url).hostname];
  if (entry.kind === 'master') {
    const heights = [...new Set(entry.variants.map((v) => v.height).filter(Boolean))];
    if (heights.length) parts.push(t('qualitiesUpTo', heights.length, Math.max(...heights)));
    else if (entry.variants.length) parts.push(t('qualities', entry.variants.length));
  } else if (entry.kind === 'file') {
    parts.push(entry.size ? t('fileWithSize', entry.format, formatSize(entry.size)) : entry.format);
  } else if (entry.kind === 'media') {
    parts.push(entry.live ? t('live') : formatDuration(entry.durationSec));
  }
  return parts.join(' · ');
}

function play(entry, title) {
  chrome.tabs.create({
    url: playerPath({ url: entry.url, referer: entry.referer, title, kind: entry.kind }),
  });
  window.close();
}

function button(label, className, onClick) {
  const element = document.createElement('button');
  element.type = 'button';
  element.textContent = label;
  element.className = className;
  element.addEventListener('click', onClick);
  return element;
}

function render(entries, tab) {
  const videos = listedVideos(entries);
  empty.hidden = videos.length > 0;
  list.replaceChildren(...videos.map((entry) => {
    const name = document.createElement('div');
    name.className = 'name';
    name.textContent = displayName(entry.url);
    name.title = entry.url;
    const meta = document.createElement('div');
    meta.className = 'meta';
    meta.textContent = describe(entry);
    const info = document.createElement('div');
    info.className = 'info';
    info.append(name, meta);

    // Copied only once the clipboard took it; otherwise the button says so and can be pressed again.
    // Only the last press shows, and nothing on a button the list has been drawn again without.
    const copy = button(t('copy'), 'copy', async () => {
      const press = (copy.press || 0) + 1;
      copy.press = press;
      clearTimeout(copy.timer);
      let copied = false;
      try {
        await navigator.clipboard.writeText(entry.url);
        copied = true;
      } catch {
        // Shown on the button.
      }
      if (press !== copy.press || !copy.isConnected) return;
      copy.textContent = copied ? t('copied') : t('copyFailed');
      copy.timer = setTimeout(() => { copy.textContent = t('copy'); }, copied ? 1200 : 2500);
    });
    const item = document.createElement('li');
    item.append(info, copy, button(t('play'), 'play', () => play(entry, tab.title)));
    return item;
  }));
}

const tab = await targetTab();
const key = `tab:${tab?.id}`;
const load = async () => render((await chrome.storage.session.get(key))[key] || [], tab);
await load();
chrome.storage.session.onChanged.addListener((changes) => {
  if (changes[key]) load();
});

document.getElementById('manual').addEventListener('submit', (event) => {
  event.preventDefault();
  play({ url: document.getElementById('manual-url').value.trim() });
});

// Each setting on its own. A press of play swaps, and ads are skipped, unless the person turns that
// off; the rest are off unless turned on. Either swap runs a script in a page only once a video is found there.
const settings = { swapOnPress: 'swap-on-press', playInPage: 'play-in-page', fillOnPlay: 'fill-on-play', unfillOnEnd: 'unfill-on-end', skipAds: 'skip-ads', noAutoplay: 'no-autoplay' };
const onUnlessOff = new Set(['swapOnPress', 'skipAds']);
const stored = await chrome.storage.local.get(Object.keys(settings));
for (const [name, id] of Object.entries(settings)) {
  const input = document.getElementById(id);
  input.checked = onUnlessOff.has(name) ? stored[name] !== false : stored[name] === true;
  input.addEventListener('change', () => {
    chrome.storage.local.set({ [name]: input.checked });
    // These two ask for opposite things: turning one on turns the other off.
    const opposite = { playInPage: 'noAutoplay', noAutoplay: 'playInPage' }[name];
    if (!opposite || !input.checked) return;
    document.getElementById(settings[opposite]).checked = false;
    chrome.storage.local.set({ [opposite]: false });
  });
}

// The buttons shown on a video under the pointer. All three show unless the person turns one off.
const buttonBoxes = { buttonPip: 'button-pip', buttonFill: 'button-fill', buttonSniff: 'button-sniff' };
const shown = await chrome.storage.local.get(Object.keys(buttonBoxes));
for (const [name, id] of Object.entries(buttonBoxes)) {
  const input = document.getElementById(id);
  input.checked = shown[name] !== false;
  input.addEventListener('change', () => chrome.storage.local.set({ [name]: input.checked }));
}
