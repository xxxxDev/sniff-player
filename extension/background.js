import {
  MAX_URL_LENGTH, groupEntries, isHlsResponse, parsePlaylist, refererHeaders, trimToBudget,
  videoFileInfo,
} from './lib/media.js';

const SELF_INITIATOR = `chrome-extension://${chrome.runtime.id}`;
const MAX_ENTRIES = 100;
const MAX_PENDING_PER_TAB = 20;
const MAX_PLAYLIST_BYTES = 2 * 1024 * 1024;
const FETCH_TIMEOUT_MS = 5000;
// Rule 1 is for reading playlists here. The player tabs pick random rule ids in player.js.
const INSPECT_RULE_ID = 1;

const tabKey = (tabId) => `tab:${tabId}`;

// The list lives in storage.session. The browser can stop this worker at any time, so memory can't
// be trusted, and the list never reaches the disk, so its URLs don't outlive the browser.
// Read-modify-write queues up per tab, or two URLs found at once would overwrite each other.
const tabLocks = new Map();
function updateTab(tabId, change) {
  const run = async () => {
    const key = tabKey(tabId);
    const stored = (await chrome.storage.session.get(key))[key] || [];
    const entries = trimToBudget(change(stored));
    if (entries.length) await chrome.storage.session.set({ [key]: entries });
    else await chrome.storage.session.remove(key);
    await showCount(tabId, entries);
  };
  const next = (tabLocks.get(tabId) || Promise.resolve()).then(run, run);
  tabLocks.set(tabId, next);
  return next.catch((error) => console.warn('Sniff Player', error));
}

async function showCount(tabId, entries) {
  const count = groupEntries(entries).length;
  try {
    await chrome.action.setBadgeBackgroundColor({ color: '#161616', tabId });
    await chrome.action.setBadgeText({ text: count ? String(count) : '', tabId });
  } catch {
    // The tab has already closed.
  }
}

// URLs already on a tab's list, and when each was last seen. A page polling a playlist, or looping
// on one on purpose, then costs no storage work and doesn't reorder the list. The time matters
// after a reload: the response can arrive before the navigation event that clears the old page.
const seenByTab = new Map();
const MAX_SEEN_PER_TAB = 500;

async function record(tabId, found, frameId = null) {
  const seen = seenByTab.get(tabId) || new Map();
  seenByTab.set(tabId, seen);
  if (seen.has(found.url)) {
    seen.set(found.url, found.time);
    if (frameId !== null) loadedAgain(tabId, frameId, found);
    // The same video loaded again by another page in a frame: it's that page's now.
    if (found.documentId) {
      updateTab(tabId, (entries) => (
        entries.some((entry) => entry.url === found.url && entry.documentId && entry.documentId !== found.documentId)
          ? entries.map((entry) => (entry.url === found.url
            ? { ...entry, frameId: found.frameId, documentId: found.documentId } : entry))
          : entries
      ));
    }
    return;
  }
  if (seen.size < MAX_SEEN_PER_TAB) seen.set(found.url, found.time);
  let added = false;
  await updateTab(tabId, (entries) => {
    if (entries.some((entry) => entry.url === found.url)) return entries;
    added = true;
    return [...entries, found].slice(-MAX_ENTRIES);
  });
  if (added && found.kind !== 'file') inspect(tabId, found);
  if (added && frameId !== null) maybeEmbed(tabId, frameId, found);
}

// A site that put a new video in its player under Sniff Player may go back to one it has loaded
// before, the last episode say. That one isn't new to the list, but plays in Sniff Player too. Its
// request can come before the frame tells of the new video, so the latest is kept for a moment.
const AGAIN_MS = 3000;
const rebuilt = new Map(); // By tab: the frame, until when, and what Sniff Player had played.
const lastAgain = new Map(); // By tab and frame: what was loaded again, by URL.

function loadedAgain(tabId, frameId, found) {
  const last = rebuilt.get(tabId);
  // What Sniff Player itself was loading doesn't count.
  if (last && last.frameId === frameId && last.until > Date.now() && last.url !== found.url) {
    rebuilt.delete(tabId);
    maybeEmbed(tabId, frameId, found);
    return;
  }
  const key = pressKey(tabId, frameId);
  const latest = lastAgain.get(key) || new Map();
  lastAgain.set(key, latest);
  latest.set(found.url, { found, at: Date.now() });
  for (const [url, again] of latest) if (again.at < Date.now() - AGAIN_MS) latest.delete(url);
}

function playerRebuilt(tabId, frameId, url, ms) {
  const latest = [...(lastAgain.get(pressKey(tabId, frameId))?.values() || [])]
    .filter((again) => again.found.url !== url && again.at >= Date.now() - AGAIN_MS)
    .sort((a, b) => b.at - a.at)[0];
  if (latest) maybeEmbed(tabId, frameId, latest.found);
  else rebuilt.set(tabId, { frameId, until: Date.now() + ms, url });
}

function forgetRebuilt(tabId) {
  rebuilt.delete(tabId);
  for (const key of lastAgain.keys()) if (key.startsWith(`${tabId}:`)) lastAgain.delete(key);
}

// A request from a page's service worker has no tab, so match it back by origin. With several
// tabs on that origin, pick the one in view. With none, drop it rather than guess.
async function tabForInitiator(initiator) {
  if (!initiator || !/^https?:/.test(initiator)) return null;
  const tabs = (await chrome.tabs.query({})).filter((tab) => {
    try {
      return new URL(tab.url).origin === initiator;
    } catch {
      return false;
    }
  });
  return (tabs.find((tab) => tab.active) || tabs[0])?.id ?? null;
}

chrome.webRequest.onHeadersReceived.addListener(
  (details) => {
    if (details.initiator === SELF_INITIATOR || details.url.length > MAX_URL_LENGTH) return;
    const header = (name) => details.responseHeaders?.find(
      (item) => item.name.toLowerCase() === name,
    )?.value;
    const response = {
      url: details.url,
      method: details.method,
      status: details.statusCode,
      contentType: header('content-type'),
    };
    const file = videoFileInfo({
      ...response,
      resourceType: details.type,
      contentRange: header('content-range'),
      contentLength: header('content-length'),
    });
    if (!file && !isHlsResponse(response)) return;

    const hasPage = details.initiator && details.initiator !== 'null';
    const found = {
      url: details.url,
      time: details.timeStamp,
      referer: hasPage ? `${details.initiator}/` : null,
      // The page that loaded it, for the Sniff Player button on that page's video. The document
      // counts, not the frame: a frame keeps its number when it moves on to another page.
      ...(details.tabId >= 0 && { frameId: details.frameId, documentId: details.documentId }),
      ...(file && { kind: 'file', ...file }),
    };
    if (details.tabId >= 0) {
      record(details.tabId, found, details.frameId);
    } else {
      tabForInitiator(details.initiator).then((tabId) => {
        if (tabId !== null) record(tabId, found);
      });
    }
  },
  { urls: ['<all_urls>'] },
  ['responseHeaders'],
);

// Reading a playlist shows which URLs are qualities of one video, and how long it runs. One read
// at a time (they share rule 1), with tabs taking turns so that one page can't hold up the others.
const pending = new Map();
let inspecting = false;

function inspect(tabId, entry) {
  const queue = pending.get(tabId) || [];
  if (queue.length >= MAX_PENDING_PER_TAB) return; // It can still be played without this.
  queue.push(entry);
  pending.set(tabId, queue);
  runInspectQueue();
}

async function runInspectQueue() {
  if (inspecting) return;
  inspecting = true;
  while (pending.size) {
    const [tabId, queue] = pending.entries().next().value;
    pending.delete(tabId);
    const entry = queue.shift();
    if (queue.length) pending.set(tabId, queue); // Go to the back, next tab's turn.
    await inspectOne(tabId, entry).catch(() => {});
  }
  inspecting = false;
}

async function readLimited(response) {
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let received = 0;
  let text = '';
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return text;
    received += value.length;
    if (received > MAX_PLAYLIST_BYTES) {
      await reader.cancel();
      throw new Error('playlist too large');
    }
    text += decoder.decode(value, { stream: true });
  }
}

async function inspectOne(tabId, entry) {
  const key = tabKey(tabId);
  const stored = (await chrome.storage.session.get(key))[key] || [];
  if (!stored.some((item) => item.url === entry.url)) return;
  const known = stored.some((item) => (
    item.referer === entry.referer && item.children?.includes(entry.url)
  ));
  if (known) return;

  // This read happens on its own as soon as a page loads, so it sends no cookies and follows no
  // redirects: a malicious page must not be able to make requests elsewhere under your identity.
  const read = () => fetch(entry.url, {
    credentials: 'omit',
    redirect: 'error',
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
  });
  const setReadHeaders = (requestHeaders) => chrome.declarativeNetRequest.updateSessionRules({
    removeRuleIds: [INSPECT_RULE_ID],
    addRules: [{
      id: INSPECT_RULE_ID,
      action: { type: 'modifyHeaders', requestHeaders },
      condition: {
        tabIds: [chrome.tabs.TAB_ID_NONE],
        initiatorDomains: [chrome.runtime.id],
        requestDomains: [new URL(entry.url).hostname],
        resourceTypes: ['xmlhttprequest'],
      },
    }],
  });

  let info;
  try {
    // Without this rule the request names the extension's id, which any site could collect.
    await setReadHeaders([{ header: 'Origin', operation: 'remove' }]);
    let response = await read();
    const headers = refererHeaders(entry.referer);
    if ((response.status === 401 || response.status === 403) && headers.length) {
      // Refused: try once more with the page's origin, for this host only.
      await setReadHeaders(headers);
      response = await read();
    }
    if (!response.ok) return;
    info = parsePlaylist(await readLimited(response), response.url);
  } catch {
    return; // Unread, it stays a row of its own and can still be played.
  } finally {
    await chrome.declarativeNetRequest.updateSessionRules({ removeRuleIds: [INSPECT_RULE_ID] });
  }
  await updateTab(tabId, (entries) => entries.map((item) => (
    item.url === entry.url ? { ...item, ...info } : item
  )));
}

// Playing in the page, with "Use Sniff Player when you press play" on (unless the person turns it
// off): a video they press play on, and with "Play when the page loads" the one video of a page
// that starts as it loads. A found video takes the place of the site's player
// in the frame that loaded it, built into that page so that it makes the page's own requests. One
// swap per tab at a time: the next video started takes over from the last. A frame where the
// person went back to the site's player is left alone
// until it navigates. Kept in storage.session, because this worker can stop at any time.
const swapKey = (tabId) => `swap:${tabId}`;
const claimed = new Set(); // Tabs with a swap starting, before storage has caught up.

async function swapSettings() {
  const stored = await chrome.storage.local.get(['swapOnPress', 'playInPage']);
  return { onPress: stored.swapOnPress !== false, onLoad: stored.playInPage === true };
}

async function swapState(tabId) {
  return (await chrome.storage.session.get(swapKey(tabId)))[swapKey(tabId)] || { frameId: null, declined: [] };
}

// A video found in a frame where nobody has pressed play yet waits here, keyed by tab and frame,
// until the person does: nothing goes into a page they only opened, unless "Play when the page
// loads" is on. Lost if the worker stops, as is a press that comes later then.
const waitingForPress = new Map();
const pressKey = (tabId, frameId) => `${tabId}:${frameId}`;
const waitForPress = (tabId, frameId, found) => waitingForPress.set(pressKey(tabId, frameId), { ...found, since: Date.now() });
// By tab and frame: when a single-page site last changed its address, to the next episode say.
const routeChanged = new Map();
// After such a change, how long a press waits for the video it may have started before it takes
// one found earlier.
const ROUTE_WAIT_MS = 2000;

// Asked of the buttons' script in that frame, in the extension's isolated world: whether a real
// press started a video there just now. A frame it leaves out answers by the press alone.
async function pressedInFrame(tabId, frameId) {
  const [result] = await chrome.scripting.executeScript({
    target: { tabId, frameIds: [frameId] },
    func: () => globalThis.__sniffPlayerPressedRecently?.() ?? !!navigator.userActivation?.isActive,
  }).catch(() => []);
  return result?.result === true;
}

// A file found while its tab's swap was still looking for an earlier video, in the frame looking:
// its turn comes next, if that swap finds nothing.
const lookingIn = new Map(); // By tab: the frame.
const newerFile = new Map(); // By tab: the latest one.

async function maybeEmbed(tabId, frameId, found, pressed = false) {
  // A press arriving while another swap holds the tab keeps its video waiting for the next one.
  const busy = () => {
    if (pressed) waitForPress(tabId, frameId, found);
    else if (found.kind === 'file' && lookingIn.get(tabId) === frameId) {
      newerFile.set(tabId, found);
      chrome.tabs.sendMessage(tabId, { sniff: true, type: 'newerFile', url: found.url }, { frameId }).catch(() => {});
    }
  };
  if (claimed.has(tabId)) return busy();
  const { onPress, onLoad } = await swapSettings();
  if (!onPress) return undefined;
  if (claimed.has(tabId)) return busy();
  // Taken before anything else waits, so that the playlists of one video make one swap.
  claimed.add(tabId);
  lookingIn.set(tabId, frameId);
  let next = null;
  try {
    const state = await swapState(tabId);
    if (state.declined.includes(frameId)) return;
    const tab = await chrome.tabs.get(tabId).catch(() => null);
    if (!tab || !/^https?:/.test(tab.url || '')) return;
    // The frame playing Sniff Player already has the script, and decides there whether a video
    // found after its site rebuilt the player, the next episode say, follows on without a press.
    if (!onLoad && state.frameId !== frameId && !(await pressedInFrame(tabId, frameId))) {
      waitForPress(tabId, frameId, found);
      return;
    }
    waitingForPress.delete(pressKey(tabId, frameId));
    await chrome.scripting.executeScript({
      target: { tabId, frameIds: [frameId] },
      files: ['vendor/hls.min.js', 'ui.js', 'embed.js'],
    });
    const { fillOnPlay, unfillOnEnd, skipAds } = await chrome.storage.local.get(['fillOnPlay', 'unfillOnEnd', 'skipAds']);
    const result = await chrome.tabs.sendMessage(tabId, {
      sniff: true, type: 'embed', url: found.url, kind: found.kind, title: tab.title,
      fillOnPlay: fillOnPlay === true, unfillOnEnd: unfillOnEnd === true, skipAds: skipAds !== false, onPress, onLoad,
    }, { frameId });
    if (!result?.ok) {
      next = newerFile.get(tabId);
      return;
    }
    // One swap per tab: a video started in another frame takes over from the last one.
    if (state.frameId !== null && state.frameId !== frameId) {
      await chrome.tabs.sendMessage(tabId, { sniff: true, type: 'release' }, { frameId: state.frameId }).catch(() => {});
    }
    await chrome.storage.session.set({ [swapKey(tabId)]: { ...state, frameId } });
  } catch {
    // The frame is gone, or the browser doesn't let extensions run on it.
  } finally {
    claimed.delete(tabId);
    lookingIn.delete(tabId);
    newerFile.delete(tabId);
    if (next && next.url !== found.url) maybeEmbed(tabId, frameId, next);
  }
}

// The Sniff Player button on a video: what that page loaded, newest first, with the person's
// press standing in for the setting. A video playing from a file names its URL; a stream plays
// through a blob, so it's what the page (or, from a service worker, its origin) loaded last.
async function swapHere(tabId, sender, src) {
  // A swap starting on its own holds the tab for a few seconds; wait for it rather than fail.
  for (let waited = 0; claimed.has(tabId) && waited < 15000; waited += 200) {
    await new Promise((resolve) => { setTimeout(resolve, 200); });
  }
  if (claimed.has(tabId)) return { ok: false, reason: 'blocked' };
  claimed.add(tabId);
  try {
    const tab = await chrome.tabs.get(tabId).catch(() => null);
    if (!tab || !/^https?:/.test(tab.url || '')) return { ok: false, reason: 'blocked' };
    const key = tabKey(tabId);
    const fromPage = groupEntries((await chrome.storage.session.get(key))[key] || [])
      .filter((entry) => (entry.documentId
        ? entry.documentId === sender.documentId
        : entry.frameId === undefined && entry.referer === `${sender.origin}/`))
      .sort((a, b) => b.time - a.time);
    const bare = (url) => url.split('#')[0];
    const found = (src && fromPage.find((entry) => bare(entry.url) === bare(src))) || fromPage[0];
    if (!found) return { ok: false };
    await chrome.scripting.executeScript({
      target: { tabId, frameIds: [sender.frameId] },
      files: ['vendor/hls.min.js', 'ui.js', 'embed.js'],
    });
    const { fillOnPlay, unfillOnEnd, skipAds } = await chrome.storage.local.get(['fillOnPlay', 'unfillOnEnd', 'skipAds']);
    return {
      ok: true, url: found.url, kind: found.kind, title: tab.title,
      fillOnPlay: fillOnPlay === true, unfillOnEnd: unfillOnEnd === true, skipAds: skipAds !== false,
    };
  } catch {
    return { ok: false, reason: 'blocked' };
  } finally {
    claimed.delete(tabId);
  }
}

// The frames between a frame and the top, which need the script too to fill the window.
async function ancestorsOf(tabId, frameId) {
  const frames = await chrome.webNavigation.getAllFrames({ tabId }) || [];
  const byId = new Map(frames.map((frame) => [frame.frameId, frame]));
  const ids = [];
  for (let id = byId.get(frameId)?.parentFrameId; id !== undefined && id >= 0; id = byId.get(id)?.parentFrameId) {
    ids.push(id);
  }
  return ids;
}

// Only the extension's own scripts in its tabs' frames can send these: pages can't.
chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (!message?.sniff || !sender.tab || sender.id !== chrome.runtime.id) return false;
  const tabId = sender.tab.id;
  if (message.buttons) {
    // The buttons' scripts in the tab's frames reach each other only through here.
    chrome.tabs.sendMessage(tabId, message).catch(() => {});
    return false;
  }
  if (message.type === 'pressedPlay') {
    // The person pressed play in this frame: a video found there before the press swaps now.
    // One found before the site last changed its address may belong to the page left: the press
    // first gives the video it started a moment to be found, which then plays instead. If none is,
    // the earlier one plays, as on a site that only tidied its address.
    const key = pressKey(tabId, sender.frameId);
    const found = waitingForPress.get(key);
    if (!found) return false;
    const play = () => {
      const latest = waitingForPress.get(key);
      if (!latest) return;
      waitingForPress.delete(key);
      maybeEmbed(tabId, sender.frameId, latest, true);
    };
    if ((routeChanged.get(key) ?? 0) > found.since) setTimeout(play, ROUTE_WAIT_MS);
    else play();
    return false;
  }
  if (message.type === 'swapHere') {
    swapHere(tabId, sender, typeof message.src === 'string' ? message.src : '').then(sendResponse);
    return true;
  }
  if (message.type === 'pressedSwap') {
    // The person pressed Sniff Player on a video in this frame, and it has swapped: it becomes the
    // tab's swap, even in a frame where they had gone back to the site's player.
    swapState(tabId).then(async (state) => {
      if (state.frameId !== null && state.frameId !== sender.frameId) {
        await chrome.tabs.sendMessage(tabId, { sniff: true, type: 'release' }, { frameId: state.frameId }).catch(() => {});
      }
      await chrome.storage.session.set({ [swapKey(tabId)]: {
        frameId: sender.frameId, declined: state.declined.filter((id) => id !== sender.frameId),
      } });
    });
    return false;
  }
  if (message.type === 'fileAgain') {
    // Found in this frame before, and now in a player the site put a new video in.
    maybeEmbed(tabId, sender.frameId, { url: message.url, kind: 'file' });
  } else if (message.type === 'rebuilt') {
    playerRebuilt(tabId, sender.frameId, message.url, message.ms);
  } else if (message.type === 'gone') {
    // The site took its player away for good, without the person choosing the site's player.
    swapState(tabId).then((state) => {
      if (state.frameId !== sender.frameId) return;
      chrome.storage.session.set({ [swapKey(tabId)]: { ...state, frameId: null } });
    });
  } else if (message.type === 'restored') {
    swapState(tabId).then((state) => {
      if (state.frameId !== sender.frameId) return;
      chrome.storage.session.set({ [swapKey(tabId)]: { frameId: null, declined: [...state.declined, sender.frameId] } });
    });
  } else if (message.type === 'swapped') {
    // A frame swapped a video in again by itself: one it had handed back, played once more.
    swapState(tabId).then(async (state) => {
      if (state.declined.includes(sender.frameId)) return;
      if (state.frameId !== null && state.frameId !== sender.frameId) {
        await chrome.tabs.sendMessage(tabId, { sniff: true, type: 'release' }, { frameId: state.frameId }).catch(() => {});
      }
      await chrome.storage.session.set({ [swapKey(tabId)]: { ...state, frameId: sender.frameId } });
    });
  } else if (message.type === 'prepareFill') {
    swapState(tabId).then(async (state) => {
      if (state.frameId !== sender.frameId) return sendResponse(false);
      const ancestors = await ancestorsOf(tabId, sender.frameId).catch(() => []);
      if (ancestors.length) {
        await chrome.scripting.executeScript({ target: { tabId, frameIds: ancestors }, files: ['embed.js'] }).catch(() => {});
      }
      sendResponse(true);
    });
    return true;
  } else if (message.type === 'vouch') {
    // Frames reach each other only through here, where a page can't write.
    chrome.tabs.sendMessage(tabId, { sniff: true, type: 'vouch', token: message.token }).catch(() => {});
  }
  return false;
});

// Only a real navigation empties the list, not a route change in a single-page site. URLs newer
// than the navigation stay, so a late event can't wipe what the new page has already loaded.
chrome.webNavigation.onCommitted.addListener((details) => {
  if (details.documentLifecycle === 'prerender') return;
  swapState(details.tabId).then((state) => {
    if (details.frameId === 0) return chrome.storage.session.remove(swapKey(details.tabId));
    if (state.frameId !== details.frameId && !state.declined.includes(details.frameId)) return null;
    return chrome.storage.session.set({ [swapKey(details.tabId)]: {
      frameId: state.frameId === details.frameId ? null : state.frameId,
      declined: state.declined.filter((id) => id !== details.frameId),
    } });
  });
  waitingForPress.delete(pressKey(details.tabId, details.frameId));
  routeChanged.delete(pressKey(details.tabId, details.frameId));
  if (details.frameId !== 0) return;
  forgetRebuilt(details.tabId);
  for (const map of [waitingForPress, routeChanged]) {
    for (const key of map.keys()) if (key.startsWith(`${details.tabId}:`)) map.delete(key);
  }
  const seen = seenByTab.get(details.tabId);
  seenByTab.delete(details.tabId);
  updateTab(details.tabId, (entries) => entries.filter((entry) => (
    Math.max(entry.time, seen?.get(entry.url) ?? 0) >= details.timeStamp
  )));
});

chrome.webNavigation.onHistoryStateUpdated.addListener((details) => {
  routeChanged.set(pressKey(details.tabId, details.frameId), Date.now());
});

chrome.tabs.onRemoved.addListener((tabId) => {
  chrome.storage.session.remove(swapKey(tabId));
  forgetRebuilt(tabId);
  for (const map of [waitingForPress, routeChanged]) {
    for (const key of map.keys()) if (key.startsWith(`${tabId}:`)) map.delete(key);
  }
  pending.delete(tabId);
  seenByTab.delete(tabId);
  // Through the same queue, so a write in progress can't put the data back after the removal.
  updateTab(tabId, () => []).then(() => tabLocks.delete(tabId));
  chrome.declarativeNetRequest.getSessionRules().then((rules) => (
    chrome.declarativeNetRequest.updateSessionRules({
      removeRuleIds: rules.filter((rule) => rule.condition.tabIds?.includes(tabId)).map((rule) => rule.id),
    })
  ));
});

// Clear the header rules left over from before an update or a reload.
chrome.runtime.onInstalled.addListener(async () => {
  const rules = await chrome.declarativeNetRequest.getSessionRules();
  await chrome.declarativeNetRequest.updateSessionRules({
    removeRuleIds: rules.map((rule) => rule.id),
  });
});
