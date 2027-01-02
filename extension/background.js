import {
  MAX_URL_LENGTH, groupVideos, isHlsResponse, listedVideos, masterOf, parsePlaylist, refererHeaders,
  trimToBudget, videoFileInfo,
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
// Resolves to the list as saved, or null when it wasn't.
const tabLocks = new Map();
const writing = new Map(); // By tab: changes queued or under way.
// Tabs closed since this worker started: a response handled after the close leaves nothing behind.
// The browser doesn't use a tab's number again while it runs.
const closedTabs = new Set();
const MAX_CLOSED_TABS = 200;

// A tab closed since this worker started is closed. One the browser can't find now may have closed
// before it, among more than it remembers, or the look may have failed: not known, so nothing of it
// is written, nor taken away.
async function tabOpen(tabId) {
  if (closedTabs.has(tabId)) return false;
  return chrome.tabs.get(tabId).then(() => true, () => null);
}

// With page, a change for one page's video: made only while that page is still the one in its
// frame, as the browser has it then. A response that comes after its page has left, one sent on
// its way out say, adds nothing to the next page's list.
function updateTab(tabId, change, page = null) {
  writing.set(tabId, (writing.get(tabId) || 0) + 1);
  const run = async () => {
    const key = tabKey(tabId);
    // A closed tab keeps nothing, nor gets a count.
    const open = await tabOpen(tabId);
    if (open === false) {
      await chrome.storage.session.remove(key);
      return [];
    }
    if (open === null) throw new Error('tab unknown');
    const stored = (await chrome.storage.session.get(key))[key] || [];
    if (page && !(await stillOn(tabId, page.frameId, page.documentId))) return stored;
    const changed = await change(stored);
    // Nothing to change: nothing written, and the list doesn't move.
    if (changed === stored) return stored;
    const entries = trimToBudget(changed);
    if (entries.length) await chrome.storage.session.set({ [key]: entries });
    else await chrome.storage.session.remove(key);
    forgetDropped(tabId, stored, entries);
    await showCount(tabId, entries);
    return entries;
  };
  const next = (tabLocks.get(tabId) || Promise.resolve()).then(run, run);
  tabLocks.set(tabId, next);
  return next.catch((error) => {
    // Its kind only: an error's message may name a URL.
    console.warn('Sniff Player: the list could not be saved', error?.name || 'Error');
    return null;
  }).finally(() => {
    if (writing.get(tabId) > 1) writing.set(tabId, writing.get(tabId) - 1);
    else writing.delete(tabId);
  });
}

// The count on the toolbar button. One the browser turned down is tried again a few times, a little
// later each time, with the list as it is then: a page that loads nothing new would otherwise keep
// a wrong count. Not for a tab that has closed.
const BADGE_TRIES = 3;
const badgeTries = new Map(); // By tab: tries left after a failure.
async function setBadge(tabId, entries) {
  const count = listedVideos(entries).length;
  await chrome.action.setBadgeBackgroundColor({ color: '#161616', tabId });
  await chrome.action.setBadgeText({ text: count ? String(count) : '', tabId });
}

// Counted up by every showing of a list: a retry that read an older one doesn't show it over it,
// and one shown while a newer list was is followed by that list again.
const badgeTurns = new Map();
const shownLists = new Map(); // By tab: the list shown last.
async function showCount(tabId, entries) {
  badgeTurns.set(tabId, (badgeTurns.get(tabId) || 0) + 1);
  shownLists.set(tabId, entries);
  try {
    await setBadge(tabId, entries);
    badgeTries.delete(tabId);
  } catch {
    if (!badgeTries.has(tabId)) badgeTries.set(tabId, BADGE_TRIES);
    showCountLater(tabId);
  }
}

function showCountLater(tabId) {
  const left = badgeTries.get(tabId) ?? 0;
  if (left <= 0) {
    badgeTries.delete(tabId);
    console.warn('Sniff Player: the count could not be shown');
    return;
  }
  badgeTries.set(tabId, left - 1);
  setTimeout(async () => {
    if (!badgeTries.has(tabId)) return; // Shown since, with a newer list.
    const open = await tabOpen(tabId);
    if (open === false) {
      badgeTries.delete(tabId);
      return;
    }
    // Not known to be open: tried again, later, as after any failure.
    if (open === null) {
      showCountLater(tabId);
      return;
    }
    const key = tabKey(tabId);
    let turn = badgeTurns.get(tabId);
    let entries;
    try {
      entries = (await chrome.storage.session.get(key))[key] || [];
    } catch {
      // Unread isn't empty: tried again, later.
      showCountLater(tabId);
      return;
    }
    if (badgeTurns.get(tabId) !== turn) return;
    try {
      await setBadge(tabId, entries);
      // A newer list was shown while this one was being shown: that one again, over this one, until
      // the one shown last is the newest. Each newer list makes one more write, so this ends.
      while (badgeTurns.get(tabId) !== turn) {
        turn = badgeTurns.get(tabId);
        await setBadge(tabId, shownLists.get(tabId) || []);
      }
      badgeTries.delete(tabId);
    } catch {
      showCountLater(tabId);
    }
  }, 1000 * (BADGE_TRIES - left + 1));
}

// One row per video and page: two pages in a tab's frames may load the same URL, each its own, with
// its own earlier addresses and its own reading of it. The list shows the URL once.
const rowKey = (url, documentId) => `${documentId || ''} ${url}`;
const isRow = (entry, url, documentId) => entry.url === url && (entry.documentId || '') === (documentId || '');
// Each row added gets its own id: a reading of a playlist goes to the row it was started for, never
// to one added again after it was dropped, even with the same URL in the same page.
let rowCount = 0;
const rowStart = Date.now().toString(36);
const newRowId = () => `${rowStart}.${rowCount += 1}`;

// Rows seen in a tab: when last, under which earlier addresses, and whether the list has it saved.
// One saved with nothing new, while no change to the list is under way, costs no storage work, so a
// page polling a playlist, or looping on one on purpose, doesn't reorder the list. Anything else goes
// through the tab's queue, which decides against the list as it is then: one still being added,
// dropped meanwhile or not saved is added again there. The time matters after a reload: the response
// can arrive before the navigation event that clears the old page.
const seenByTab = new Map();
const MAX_SEEN_PER_TAB = 500;
// A file's earlier addresses, redirected to it, kept for one page.
const MAX_ALIASES = 8;

// Rows the list's limits pushed off it are off it: seen again, they go back on. Only those that were
// on it, so that one still waiting its turn to be added isn't forgotten.
function forgetDropped(tabId, before, after) {
  const ids = new Set(after.map((entry) => entry.id));
  for (const entry of before) if (!ids.has(entry.id)) forgetRow(entry.id);
  const seen = seenByTab.get(tabId);
  if (!seen) return;
  const kept = new Set(after.map((entry) => rowKey(entry.url, entry.documentId)));
  for (const entry of before) {
    const key = rowKey(entry.url, entry.documentId);
    if (!kept.has(key)) seen.delete(key);
  }
}

async function record(tabId, found, frameId = null) {
  if (closedTabs.has(tabId)) return;
  const seen = seenByTab.get(tabId) || new Map();
  seenByTab.set(tabId, seen);
  const key = rowKey(found.url, found.documentId);
  const known = seen.get(key);
  // Only a page known by its document gets a video put into it: one in a tab but without its document
  // can't be told from the next page in its frame. It is still listed. What a page's service worker
  // asks for has no tab: it never comes here, and isn't listed.
  const toPage = found.documentId && frameId !== null;
  if (known?.saved && !writing.has(tabId) && (!found.from || known.from.includes(found.from))) {
    known.time = found.time;
    if (toPage) loadedAgain(tabId, frameId, found);
    return;
  }
  const mark = { time: found.time, from: [], saved: false };
  if (known || seen.size < MAX_SEEN_PER_TAB) seen.set(key, mark);
  const { from, ...entry } = found;
  if (from) entry.from = [from];
  entry.id = newRowId();
  let added = false;
  let again = false;
  const kept = await updateTab(tabId, (entries) => {
    const at = entries.findIndex((each) => isRow(each, found.url, found.documentId));
    if (at < 0) {
      added = true;
      return [...entries, entry].slice(-MAX_ENTRIES);
    }
    again = true;
    const old = entries[at];
    if (!from || old.from?.includes(from)) return entries;
    const next = { ...old, from: [...(old.from || []), from].slice(-MAX_ALIASES) };
    return entries.map((each, index) => (index === at ? next : each));
  }, toPage ? { frameId, documentId: found.documentId } : null);
  const saved = kept?.find((each) => isRow(each, found.url, found.documentId));
  // Not on the list after all: the next time it's seen, it's tried again.
  if (seen.get(key) === mark) {
    if (saved) Object.assign(mark, { saved: true, from: saved.from || [], id: saved.id });
    else seen.delete(key);
  }
  if (!saved) return;
  // Read once in this worker's time: what a stream's playlist names is kept only in its memory.
  if (found.kind !== 'file' && !inspected.has(saved.id)) inspect(tabId, { ...found, id: saved.id });
  if (!toPage) return;
  if (again) loadedAgain(tabId, frameId, found);
  if (added) maybeEmbed(tabId, frameId, found);
}

// A site that put a new video in its player under Sniff Player may go back to one it has loaded
// before, the last episode say. That one isn't new to the list, but plays in Sniff Player too. Its
// request can come before the frame tells of the new video, so the latest is kept for a moment.
const AGAIN_MS = 3000;
const rebuilt = new Map(); // By tab: the frame, until when, and what Sniff Player had played.
const lastAgain = new Map(); // By tab and frame: what was loaded again, by URL.

function loadedAgain(tabId, frameId, found) {
  const last = rebuilt.get(tabId);
  // What Sniff Player itself was loading doesn't count, nor another page's.
  if (last && last.frameId === frameId && last.documentId === found.documentId && last.until > Date.now()
    && last.url !== found.url) {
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

function playerRebuilt(tabId, frameId, documentId, url, ms) {
  const latest = [...(lastAgain.get(pressKey(tabId, frameId))?.values() || [])]
    .filter((again) => again.found.documentId === documentId && again.found.url !== url && again.at >= Date.now() - AGAIN_MS)
    .sort((a, b) => b.at - a.at)[0];
  if (latest) maybeEmbed(tabId, frameId, latest.found);
  else rebuilt.set(tabId, {
    frameId, documentId, until: Date.now() + ms, url,
  });
}

function forgetRebuilt(tabId) {
  rebuilt.delete(tabId);
  for (const key of lastAgain.keys()) if (key.startsWith(`${tabId}:`)) lastAgain.delete(key);
}

// A request from a page's service worker has no tab, page or frame: which tab's page it served
// can't be told, by origin or by which tabs are open, so it goes on no list. Only when it came, by
// origin, is kept in memory: a Sniff Player button on a video of that origin can't tell then which
// stream the video plays.
const workerStreams = new Map();
const MAX_WORKER_ORIGINS = 100;
function workerStream(initiator, time) {
  if (!initiator || !/^https?:/.test(initiator)) return;
  workerStreams.delete(initiator);
  workerStreams.set(initiator, time);
  if (workerStreams.size > MAX_WORKER_ORIGINS) workerStreams.delete(workerStreams.keys().next().value);
}

// The Sniff Player button on a stream's video needs to know which stream it plays. A blob names
// none, and when a playlist was asked for proves nothing: a page may read one it won't play. What
// does is the page asking for the parts the playlist names. So each stream's playlist, once read,
// gives the list of its parts, and the page's requests for them are noted, by page and time. All in
// this worker's memory, never stored: what came before it started isn't known.
const MAX_PART_ROWS = 300;
// All the parts' URLs together, in characters: a page can't make this worker hold more.
const MAX_PART_CHARS = 8 * 1024 * 1024;
let partChars = 0;
const MAX_HITS = 32;
const RECENT_MS = 20000;
const MAX_RECENT = 400;
const MAX_RECENT_PAGES = 100;
const inspected = new Map(); // By row id: its tab. Rows read, or queued to be read, by this worker.
const partsOf = new Map(); // By row id: { urls, tabId, documentId }: those of its parts, and its page.
const initsOf = new Map(); // By row id: those of its parts that only start the stream.
const rowsOfPart = new Map(); // By part URL: the row ids naming it.
// By row id, once its parts were learned and as long as it is on the list: { tabId, changed }, with
// changed when it was read again and was something else.
const learned = new Map();
// A request is known by its number, the same through every redirect, and by its chain: the addresses
// it went through or was sent on to, in an array that its hits share. One whose chain was dropped
// midway to make room goes on with a new one: the number still tells that both are one request.
// Where it was sent on to is in its chain only, no hit of its own: it isn't yet asking for it, and
// may never get an answer there.
const partHits = new Map(); // By row id: { hits: [{ url, time, documentId, requestId, chain }], lost }.
// By tab: { pages, lost }, with pages by document: { list: [the same], lost }.
const recentParts = new Map();
const bareUrl = (url) => url.split('#')[0];

// The list's oldest goes: when it came is the time before which they are no longer all known.
const dropOldest = (list, lost) => Math.max(lost, list.shift().time);

function noteHit(rowId, asked) {
  const record = partHits.get(rowId) || { hits: [], lost: 0 };
  partHits.set(rowId, record);
  record.hits.push(asked);
  if (record.hits.length > MAX_HITS) record.lost = dropOldest(record.hits, record.lost);
}

// A page's requests for what may be parts, the last ones. A tab's pages share the room: the one that
// asked for most makes way, so that a busy frame doesn't push out what a quiet one asked for.
function noteRecent(tabId, asked) {
  const tab = recentParts.get(tabId) || { pages: new Map(), lost: 0 };
  recentParts.set(tabId, tab);
  // When the last one dropped came: before that, this page's are no longer all known.
  const own = tab.pages.get(asked.documentId) || { list: [], lost: tab.lost };
  tab.pages.delete(asked.documentId);
  tab.pages.set(asked.documentId, own);
  own.list.push(asked);
  const drop = (page) => { page.lost = dropOldest(page.list, page.lost); };
  let count = 0;
  let most = own;
  for (const page of tab.pages.values()) {
    while (page.list.length && page.list[0].time < asked.time - RECENT_MS) drop(page);
    count += page.list.length;
    if (page.list.length > most.list.length) most = page;
  }
  if (count > MAX_RECENT) drop(most);
  if (tab.pages.size <= MAX_RECENT_PAGES) return;
  const [documentId, quietest] = tab.pages.entries().next().value;
  tab.pages.delete(documentId);
  tab.lost = Math.max(tab.lost, quietest.lost, quietest.list.at(-1)?.time || 0);
}

function forgetParts(rowId) {
  const urls = partsOf.get(rowId)?.urls;
  partHits.delete(rowId);
  initsOf.delete(rowId);
  if (!urls) return;
  partsOf.delete(rowId);
  for (const url of urls) {
    partChars -= url.length;
    const rows = rowsOfPart.get(url);
    rows?.delete(rowId);
    if (rows && !rows.size) rowsOfPart.delete(url);
  }
}

// A row off the list. One whose parts only made room for others' is still on it, and stays read.
function forgetRow(rowId) {
  forgetParts(rowId);
  learned.delete(rowId);
  inspected.delete(rowId);
}

const sameUrls = (some, others) => some.size === others.size && [...some].every((url) => others.has(url));
function learnParts(tabId, { id: rowId, documentId }, parts, inits = []) {
  const named = new Set(parts.map(bareUrl));
  const starts = new Set(inits.map(bareUrl));
  const before = partsOf.get(rowId);
  if (before && sameUrls(new Set(before.urls), named) && sameUrls(initsOf.get(rowId) || new Set(), starts)) return;
  // Read again, it names others: what was noted under the old ones goes with them. The page may go
  // on with the copy it has, though: that it plays none of this stream can't be told any more.
  learned.set(rowId, { tabId, changed: learned.has(rowId) });
  forgetParts(rowId);
  const urls = [...named];
  const size = urls.reduce((sum, url) => sum + url.length, 0);
  // The oldest go first; a playlist naming more than all of it may hold is left unread.
  if (size > MAX_PART_CHARS) return;
  while (partsOf.size && (partsOf.size >= MAX_PART_ROWS || partChars + size > MAX_PART_CHARS)) {
    forgetParts(partsOf.keys().next().value);
  }
  partChars += size;
  partsOf.set(rowId, { urls, tabId, documentId });
  if (starts.size) initsOf.set(rowId, starts);
  for (const url of urls) {
    if (!rowsOfPart.has(url)) rowsOfPart.set(url, new Set());
    rowsOfPart.get(url).add(rowId);
  }
  // Parts asked for while the playlist was being read: the page needs no wait for that.
  const tab = recentParts.get(tabId);
  const recent = tab?.pages.get(documentId);
  partHits.set(rowId, { hits: [], lost: (recent || tab)?.lost || 0 });
  for (const each of recent?.list || []) if (named.has(each.url)) noteHit(rowId, each);
}

// Responses that may be a stream's parts: whatever isn't a page, script, style, image, font, data or
// playlist.
const NOT_PARTS = /^(text\/(html|css|javascript|plain)|application\/(json|javascript|x-javascript|xml|vnd\.apple\.mpegurl|x-mpegurl)|image\/|font\/|audio\/mpegurl)/i;
function notePart(details, contentType) {
  if (details.tabId < 0 || !['xmlhttprequest', 'media', 'other'].includes(details.type)) return;
  if (details.statusCode !== 200 && details.statusCode !== 206) return;
  if (NOT_PARTS.test((contentType || '').trim())) return;
  noteAsked(details, redirects.get(details.requestId)?.chain || []);
}
// Only that page's rows: another tab or frame may play the same stream, each on its own.
const rowsNaming = (url, tabId, documentId) => [...rowsOfPart.get(url) || []].filter((rowId) => {
  const row = partsOf.get(rowId);
  return row.tabId === tabId && row.documentId === documentId;
});
function noteAsked({
  tabId, url: address, timeStamp: time, documentId, requestId,
}, chain) {
  if (closedTabs.has(tabId)) return;
  const url = bareUrl(address);
  chain.push(url);
  const asked = {
    url, time, documentId, requestId, chain,
  };
  noteRecent(tabId, asked);
  for (const rowId of rowsNaming(url, tabId, documentId)) noteHit(rowId, asked);
}
// Where a request is sent on to: known of it, in every chain it has, but no request of its own. It
// takes no room, so any number sent on and never answered pushes out nothing the page did ask for.
function noteSentOn({
  tabId, redirectUrl, documentId, requestId,
}, chain) {
  const url = bareUrl(redirectUrl);
  chain.push(url);
  const own = [recentParts.get(tabId)?.pages.get(documentId)?.list,
    ...rowsNaming(url, tabId, documentId).map((rowId) => partHits.get(rowId)?.hits)];
  for (const each of own.flatMap((list) => list || [])) {
    if (each.requestId === requestId && !each.chain.includes(url)) each.chain.push(url);
  }
}
// A part the page asked for that is sent on elsewhere: asked for all the same, under the address its
// playlist names. The answer comes under another, which no playlist names. Noted whether or not its
// playlist was read yet, as the answers are. A playlist may name both addresses: they are kept
// together, by request, until it ends, so that one request never passes for two.
const PART_REQUESTS = { urls: ['<all_urls>'], types: ['xmlhttprequest', 'media', 'other'] };
const redirects = new Map(); // By request: { tabId, chain }.
const MAX_CHAINS = 1000;
chrome.webRequest.onBeforeRedirect.addListener((details) => {
  if (details.tabId < 0 || details.initiator === SELF_INITIATOR || closedTabs.has(details.tabId)) return;
  const redirect = redirects.get(details.requestId) || { tabId: details.tabId, chain: [] };
  // An address too long to keep is left out; where it is sent on to still counts.
  if (details.url.length <= MAX_URL_LENGTH) noteAsked(details, redirect.chain);
  // Sent on to another extension's own file, by one that blocks ads say, it is answered there: the
  // browser tells of no answer and no end.
  if (!/^https?:/i.test(details.redirectUrl)) {
    redirects.delete(details.requestId);
    return;
  }
  // Where it is sent on to belongs to it from now on: its answer may be yet to come, never come, or
  // come after this was dropped to make room.
  if (details.redirectUrl.length <= MAX_URL_LENGTH) noteSentOn(details, redirect.chain);
  redirects.set(details.requestId, redirect);
  if (redirects.size > MAX_CHAINS) redirects.delete(redirects.keys().next().value);
}, PART_REQUESTS);
const partRequestEnded = (details) => { redirects.delete(details.requestId); };
chrome.webRequest.onCompleted.addListener(partRequestEnded, PART_REQUESTS);
chrome.webRequest.onErrorOccurred.addListener(partRequestEnded, PART_REQUESTS);

// Whether a row's parts were asked for by that page from lo until hi: yes, no, or unknown, for a row
// not read or whose requests then are no longer all known.
// Playing asks for one part after another; one alone, or only what starts the stream, is also what a
// player reading ahead asks for: unknown then. So is one address asked for again, which is all a
// playlist of byte ranges in a single file, or of a single part, ever shows: such a stream isn't
// told apart by address. Two requests count, then, that have no address of the playlist's in common,
// wherever each was sent on to, neither for what starts the stream.
function askedForParts(entry, documentId, lo, hi) {
  if (!partsOf.has(entry.id)) return 'unknown';
  const inits = initsOf.get(entry.id) || new Set();
  const record = partHits.get(entry.id) || { hits: [], lost: 0 };
  const then = record.hits.filter((hit) => hit.documentId === documentId && hit.time >= lo && hit.time < hi);
  // Each request once, with every address known of it, however many chains they are in.
  const asked = [...new Set(then.map((hit) => hit.requestId))]
    .map((requestId) => record.hits.filter((hit) => hit.requestId === requestId).flatMap((hit) => hit.chain))
    .filter((chain) => !chain.some((url) => inits.has(url)))
    .map((chain) => chain.filter((url) => rowsOfPart.get(url)?.has(entry.id)));
  const apart = asked.some((one, at) => asked.slice(at + 1).some((other) => !other.some((url) => one.includes(url))));
  if (apart) return 'yes';
  if (then.length) return 'unknown';
  return record.lost >= lo || learned.get(entry.id)?.changed ? 'unknown' : 'no';
}

// A video file's request that was redirected: the first address the page asked for, by request,
// until the request ends, however it ends. A few hundred at most, the oldest dropped.
const redirectedFrom = new Map();
const MAX_REDIRECTS = 200;
chrome.webRequest.onBeforeRedirect.addListener((details) => {
  if (details.initiator === SELF_INITIATOR || details.url.length > MAX_URL_LENGTH) return;
  if (!redirectedFrom.has(details.requestId)) redirectedFrom.set(details.requestId, { url: details.url, tabId: details.tabId });
  if (redirectedFrom.size > MAX_REDIRECTS) redirectedFrom.delete(redirectedFrom.keys().next().value);
}, { urls: ['<all_urls>'], types: ['media'] });
const requestEnded = (details) => { redirectedFrom.delete(details.requestId); };
chrome.webRequest.onCompleted.addListener(requestEnded, { urls: ['<all_urls>'], types: ['media'] });
chrome.webRequest.onErrorOccurred.addListener(requestEnded, { urls: ['<all_urls>'], types: ['media'] });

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
    if (!file && !isHlsResponse(response)) {
      notePart(details, response.contentType);
      return;
    }

    const hasPage = details.initiator && details.initiator !== 'null';
    // The final answer: a redirect's own answer comes before it is followed.
    const from = file && redirectedFrom.get(details.requestId)?.url;
    redirectedFrom.delete(details.requestId);
    const found = {
      url: details.url,
      time: details.timeStamp,
      referer: hasPage ? `${details.initiator}/` : null,
      // The page that loaded it, for the Sniff Player button on that page's video. The document
      // counts, not the frame: a frame keeps its number when it moves on to another page.
      ...(details.tabId >= 0 && { frameId: details.frameId, documentId: details.documentId }),
      ...(file && { kind: 'file', ...file }),
      // A file reached through a redirect: the address its video still names.
      ...(from && { from }),
    };
    if (details.tabId >= 0) record(details.tabId, found, details.frameId);
    else workerStream(details.initiator, details.timeStamp);
  },
  { urls: ['<all_urls>'] },
  ['responseHeaders'],
);

// Reading a playlist shows which URLs are qualities of one video, and how long it runs. One read
// at a time (they share rule 1), with tabs taking turns so that one page can't hold up the others.
const pending = new Map();
let inspecting = false;

function inspect(tabId, entry) {
  if (closedTabs.has(tabId)) return;
  const queue = pending.get(tabId) || [];
  if (queue.length >= MAX_PENDING_PER_TAB) return; // It can still be played without this.
  inspected.set(entry.id, tabId);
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
  const ownRow = (item) => item.id === entry.id;
  if (!stored.some(ownRow)) return;
  // A quality its own page's master names is read too: for which parts it names, to tell which
  // stream a video plays.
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

  let reading;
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
    reading = parsePlaylist(await readLimited(response), response.url);
  } catch {
    return; // Unread, it stays a row of its own and can still be played.
  } finally {
    await chrome.declarativeNetRequest.updateSessionRules({ removeRuleIds: [INSPECT_RULE_ID] });
  }
  await saveReading(tabId, entry, reading);
}

// Only to the row it was read for, that page's, as long as it is still on the list: another page's
// row of the same URL, or one added again since, is read for itself or stays as it is. Its parts are
// learned in the tab's queue too, where rows leave the list: a reading that comes after its row left,
// or its tab closed, leaves nothing in memory. One that couldn't be saved is tried again a few times,
// a little later: the browser not finding the tab, or not writing, for a moment doesn't mean that the
// tab closed. After that the row, if it is still there, is read again the next time the page asks for
// its playlist. Parts learned meanwhile stay: they are right, and tell what the page plays, until a
// later reading names others, or is of no stream's parts at all.
const READING_TRIES = 3;
async function saveReading(tabId, entry, reading, left = READING_TRIES) {
  const rowId = entry.id;
  const { parts, inits, ...info } = reading;
  const kept = await updateTab(tabId, (entries) => {
    if (!entries.some((item) => item.id === rowId)) return entries;
    if (parts) learnParts(tabId, entry, parts, inits);
    else {
      if (learned.has(rowId)) learned.set(rowId, { tabId, changed: true });
      forgetParts(rowId);
    }
    return entries.map((item) => (item.id === rowId ? { ...item, ...info } : item));
  });
  if (kept !== null || closedTabs.has(tabId)) return;
  if (left > 1) setTimeout(() => saveReading(tabId, entry, reading, left - 1), 1000);
  else {
    inspected.delete(rowId);
    const seen = seenByTab.get(tabId);
    const key = rowKey(entry.url, entry.documentId);
    if (seen?.get(key)?.id === rowId) seen.delete(key);
  }
}

// Playing in the page, with "Use Sniff Player when you press play" on (unless the person turns it
// off): a video they press play on, and with "Play when the page loads" the one video of a page
// that starts as it loads. A found video takes the place of the site's player
// in the frame that loaded it, built into that page so that it makes the page's own requests. One
// swap per tab at a time: the next video started takes over from the last. A page where the person
// went back to the site's player is left alone. Kept in storage.session, because this worker can
// stop at any time. A swap belongs to a page, by its document, not to its frame, which keeps its
// number when it moves on to another page.
const swapKey = (tabId) => `swap:${tabId}`;
const claimed = new Set(); // Tabs with a swap starting, before storage has caught up.
const noSwap = () => ({ frameId: null, documentId: null, declined: [] });
const MAX_DECLINED = 20;

async function swapSettings() {
  const stored = await chrome.storage.local.get(['swapOnPress', 'playInPage']);
  return { onPress: stored.swapOnPress !== false, onLoad: stored.playInPage === true };
}

async function swapState(tabId) {
  return (await chrome.storage.session.get(swapKey(tabId)))[swapKey(tabId)] || noSwap();
}

// Changes to a tab's swap, one at a time, each from the state the last one left: a change decided
// on an old state, with a wait in between, can't undo a newer one. The change returns the new
// state, or nothing to leave it. Resolves to the states before and after, or null.
// With confirm, the change is looked at again once written: one no longer true then, its page gone
// meanwhile say, is undone, and the state before it stands.
const swapLocks = new Map();
async function saveSwap(tabId, state) {
  if (state.documentId === null && !state.declined.length) await chrome.storage.session.remove(swapKey(tabId));
  else await chrome.storage.session.set({ [swapKey(tabId)]: state });
}
function changeSwap(tabId, change, confirm = null) {
  const run = async () => {
    const state = await swapState(tabId);
    const next = await change(state);
    if (!next) return null;
    await saveSwap(tabId, next);
    if (confirm && !(await confirm())) {
      await saveSwap(tabId, state);
      return null;
    }
    return { before: state, after: next };
  };
  const done = (swapLocks.get(tabId) || Promise.resolve()).then(run, run);
  const settled = done.catch(() => null);
  swapLocks.set(tabId, settled);
  return settled;
}

// Whether the frame still shows that page, as the browser has it now: a new page's first request can
// come before the event of its navigation.
async function stillOn(tabId, frameId, documentId) {
  if (!documentId) return false;
  const frame = await chrome.webNavigation.getFrame({ tabId, frameId }).catch(() => null);
  return frame?.documentId === documentId;
}

// The pages frames have moved on to, as the browser tells: by tab and frame, the last one, a new
// object each time. Work that waits notes them first, and after the wait goes on only if its page
// is still the one there: an answer from the browser given just before the frame moved on isn't
// enough. A page's first requests can come before the event of its own navigation, which doesn't
// make that page out of date.
const commits = new Map();
const pageTurn = (tabId, frameId) => [commits.get(pressKey(tabId, 0)), commits.get(pressKey(tabId, frameId))];
function samePageSince(tabId, frameId, documentId, turn) {
  const [top, own] = pageTurn(tabId, frameId);
  return (top === turn[0] || (frameId === 0 && top?.documentId === documentId))
    && (own === turn[1] || own?.documentId === documentId);
}
async function stillOnSince(tabId, frameId, documentId, turn) {
  return samePageSince(tabId, frameId, documentId, turn) && (await stillOn(tabId, frameId, documentId))
    && samePageSince(tabId, frameId, documentId, turn);
}

// Whether a message comes from the page its frame shows now: a page on its way out says nothing of
// the next one.
const fromCurrentPage = (tabId, sender) => stillOnSince(tabId, sender.frameId, sender.documentId, pageTurn(tabId, sender.frameId));

// Counted up, by tab, by every video the person chooses with the Sniff Player button: a swap started
// before, still waiting for its page's answer, doesn't take over from the one chosen. Choices made
// are kept, by number and page, the last few: once a newer one is taken, an older one's page lets go
// of that choice's player, and of no newer one of its own.
const choiceTurns = new Map();
// Every choice and every swap that took over by itself, by tab, the last few, in the order they
// began: { choice (the button's, or null), documentId, at, dropped }. A choice the page didn't use
// after all, its video moved on meanwhile say, is dropped and outranks nothing.
const openChoices = new Map();
let operations = 0;
const MAX_CHOICES = 20;
const noteChoice = (tabId, made) => {
  openChoices.set(tabId, [...(openChoices.get(tabId) || []).filter((each) => each.documentId !== made.documentId || each.choice !== null), made]
    .slice(-MAX_CHOICES));
};
const letGoOf = (tabId, documentId, choice) => {
  chrome.tabs.sendMessage(tabId, { sniff: true, type: 'release', choice }, { documentId }).catch(() => {});
};

// A page takes the tab's swap, if it's still there as this is written, and still once written. The
// page that had it is told to let go only after, and only that page: whatever its frame shows now is
// left alone. unless, given the state, can keep the swap as it is.
async function takeSwap(tabId, frameId, documentId, {
  undecline = false, unlessDeclined = false, unless = null, turn = pageTurn(tabId, frameId),
} = {}) {
  const here = () => stillOnSince(tabId, frameId, documentId, turn);
  const changed = await changeSwap(tabId, async (state) => {
    if (unlessDeclined && state.declined.includes(documentId)) return null;
    if (unless?.(state)) return null;
    if (!(await here())) return null;
    return {
      frameId, documentId, declined: undecline ? state.declined.filter((id) => id !== documentId) : state.declined,
    };
  }, here);
  const last = changed?.before;
  if (last?.documentId && last.documentId !== documentId) {
    chrome.tabs.sendMessage(tabId, { sniff: true, type: 'release' }, { documentId: last.documentId }).catch(() => {});
  }
  return !!changed;
}

// A page lets go of the tab's swap. Only its own: a newer page's isn't its to drop.
function dropSwap(tabId, documentId, { decline = false } = {}) {
  if (!documentId) return Promise.resolve(null);
  return changeSwap(tabId, (state) => {
    const holds = state.documentId === documentId;
    if (!holds && !decline) return null;
    return {
      frameId: holds ? null : state.frameId,
      documentId: holds ? null : state.documentId,
      declined: decline ? [...state.declined.filter((id) => id !== documentId), documentId].slice(-MAX_DECLINED) : state.declined,
    };
  });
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

// Videos found before this worker started waited in the last one's memory, which the browser may
// have stopped since. A press in the page they came from finds one in the list, which keeps the page
// each was loaded by. Never in a page playing Sniff Player or one where the person went back to the
// site's player. The latest press decides: one pressed after it, of another video say, stands over
// it. Once one has played, not again in that page.
const workerStarted = Date.now();
let pressesCome = 0; // Presses of play, counted as they come.
const lookedAfterRestart = new Map(); // By tab and frame: the page's latest press, and whether one played.
async function pressAfterRestart(tabId, frameId, documentId, src, turn, order) {
  if (!documentId) return;
  const key = pressKey(tabId, frameId);
  const last = lookedAfterRestart.get(key);
  // A press that came before the last one looked at, whose own look at the frame took longer, is
  // older: the newer one stands.
  if (last?.documentId === documentId && (last.done || last.order > order)) return;
  const press = { documentId, done: false, order };
  lookedAfterRestart.set(key, press);
  // After every wait: still the latest press, in the page still there.
  const latest = () => lookedAfterRestart.get(key) === press && samePageSince(tabId, frameId, documentId, turn);
  const state = await swapState(tabId);
  if (!latest() || state.documentId === documentId || state.declined.includes(documentId)) return;
  const stored = (await chrome.storage.session.get(tabKey(tabId)))[tabKey(tabId)] || [];
  if (!latest()) return;
  // That page's own. A video playing a file names it, and only that one will do; a stream's is the
  // one the page loaded last, as a press before the restart would have found it.
  const bare = (url) => url.split('#')[0];
  const fromPage = stored
    .filter((entry) => entry.documentId === documentId && entry.time < workerStarted)
    .sort((a, b) => b.time - a.time);
  const found = src
    ? fromPage.find((entry) => bare(entry.url) === bare(src) || entry.from?.some((from) => bare(from) === bare(src)))
    : fromPage.find((entry) => entry.kind !== 'file') || fromPage[0];
  if (!found) return;
  // The press may have started a new video, the next episode on a single-page site say: as after a
  // change of address, that one gets a moment to be found, and plays instead.
  await new Promise((resolve) => { setTimeout(resolve, ROUTE_WAIT_MS); });
  // Meanwhile another press, the frame moving on to another page, a swap, a choice or a newer video
  // may have come first: those stand.
  if (!latest() || !(await stillOnSince(tabId, frameId, documentId, turn)) || !latest()) return;
  const now = await swapState(tabId);
  if (!latest() || now.documentId !== state.documentId || now.declined.includes(documentId) || claimed.has(tabId)
    || waitingForPress.get(key)?.documentId === documentId) return;
  press.done = true;
  maybeEmbed(tabId, frameId, found, true);
}

// A press of play in a frame's current page.
function pressedIn(tabId, sender, message, turn, order) {
  const key = pressKey(tabId, sender.frameId);
  const found = waitingForPress.get(key);
  // One another page of the frame loaded isn't this page's, nor this press's to clear: that page may
  // be the one there now, and this press late.
  if (!found || found.documentId !== sender.documentId) {
    pressAfterRestart(tabId, sender.frameId, sender.documentId, typeof message.src === 'string' ? message.src : '', turn, order);
    return;
  }
  const play = () => {
    const latest = waitingForPress.get(key);
    if (!latest || latest.documentId !== sender.documentId) return;
    waitingForPress.delete(key);
    maybeEmbed(tabId, sender.frameId, latest, true);
  };
  if ((routeChanged.get(key) ?? 0) > found.since) setTimeout(play, ROUTE_WAIT_MS);
  else play();
}

// Where a video found in a page goes: to that page, never to the next one in its frame.
const toDocument = (tabId, documentId) => ({ target: { tabId, documentIds: [documentId] }, options: { documentId } });

const samePage = (entry, found) => (found.documentId
  ? entry.documentId === found.documentId
  : !entry.documentId && entry.referer === found.referer);

// A quality's playlist plays as its master, which offers every quality: the one master of the same
// page that names this very URL, or failing that the one with a quality that is surely this one.
// Otherwise as itself. The same rule as the list's rows and the Sniff Player button.
async function asMaster(tabId, found) {
  if (found.kind === 'file' || found.kind === 'master') return found;
  const key = tabKey(tabId);
  const stored = (await chrome.storage.session.get(key))[key] || [];
  const page = stored.filter((entry) => samePage(entry, found));
  const row = page.find((entry) => entry.url === found.url) || { ...found, kind: found.kind || 'media' };
  if (row.kind === 'master') return row;
  return masterOf(row, page) || found;
}

// Asked of the buttons' script in that page, in the extension's isolated world: whether a real
// press started a video there just now.
async function pressedInFrame(tabId, documentId) {
  const [result] = await chrome.scripting.executeScript({
    target: toDocument(tabId, documentId).target,
    func: () => globalThis.__sniffPlayerPressedRecently?.() ?? !!navigator.userActivation?.isActive,
  }).catch(() => []);
  return result?.result === true;
}

// While a tab's swap is under way, what comes next waits for it: a press, or a file found in the
// same page, which the site may have moved on to, gets its turn once it's done. A video another
// page found meanwhile waits for a press there, as on any other page.
const lookingIn = new Map(); // By tab: the frame and page.
const comesNext = new Map(); // By tab: the frame, the video, and whether it was pressed.

async function maybeEmbed(tabId, frameId, found, pressed = false) {
  if (!found.documentId) return undefined;
  const busy = () => {
    const looking = lookingIn.get(tabId);
    const samePlace = looking?.frameId === frameId && looking.documentId === found.documentId;
    const next = comesNext.get(tabId);
    const nextHere = next?.frameId === frameId && next.found.documentId === found.documentId;
    if (pressed) comesNext.set(tabId, { frameId, found, pressed });
    else if (found.kind === 'file' && samePlace) {
      // The site moving on in the page being looked at. A press in another place since goes first,
      // and isn't this one's: the file waits there as any other.
      if (next?.pressed && !nextHere) waitForPress(tabId, frameId, found);
      else comesNext.set(tabId, { frameId, found, pressed: next?.pressed === true });
      chrome.tabs.sendMessage(tabId, { sniff: true, type: 'newerFile', url: found.url }, toDocument(tabId, found.documentId).options).catch(() => {});
    } else if (!samePlace) waitForPress(tabId, frameId, found);
  };
  if (claimed.has(tabId)) return busy();
  const { onPress, onLoad } = await swapSettings();
  if (!onPress) return undefined;
  if (claimed.has(tabId)) return busy();
  // Taken before anything else waits, so that the playlists of one video make one swap.
  claimed.add(tabId);
  lookingIn.set(tabId, { frameId, documentId: found.documentId });
  const choice = choiceTurns.get(tabId);
  const at = (operations += 1);
  const turn = pageTurn(tabId, frameId);
  // The page that loaded it, and only that page: a frame that has moved on gets nothing of it.
  const { target, options } = toDocument(tabId, found.documentId);
  try {
    const state = await swapState(tabId);
    if (state.declined.includes(found.documentId)) return undefined;
    const tab = await chrome.tabs.get(tabId).catch(() => null);
    if (!tab || !/^https?:/.test(tab.url || '')) return undefined;
    // The page playing Sniff Player already has the script, and decides there whether a video
    // found after its site rebuilt the player, the next episode say, follows on without a press.
    if (!onLoad && state.documentId !== found.documentId && !(await pressedInFrame(tabId, found.documentId))) {
      if (await stillOnSince(tabId, frameId, found.documentId, turn)) waitForPress(tabId, frameId, found);
      return undefined;
    }
    if (!(await stillOnSince(tabId, frameId, found.documentId, turn))) return undefined;
    waitingForPress.delete(pressKey(tabId, frameId));
    const chosen = await asMaster(tabId, found);
    await chrome.scripting.executeScript({ target, files: ['vendor/hls.min.js', 'ui.js', 'embed.js'] });
    const { fillOnPlay, unfillOnEnd, skipAds } = await chrome.storage.local.get(['fillOnPlay', 'unfillOnEnd', 'skipAds']);
    const result = await chrome.tabs.sendMessage(tabId, {
      sniff: true, type: 'embed', url: chosen.url, kind: chosen.kind, title: tab.title, time: found.time,
      fillOnPlay: fillOnPlay === true, unfillOnEnd: unfillOnEnd === true, skipAds: skipAds !== false, onPress, onLoad,
    }, options);
    // One swap per tab: a video started in another frame takes over from the last one. Not from one
    // the person chose meanwhile: this page then lets go of its own again.
    if (result?.ok) {
      const unless = (now) => choiceTurns.get(tabId) !== choice && now.documentId !== found.documentId;
      if (await takeSwap(tabId, frameId, found.documentId, { unless, turn })) {
        // Taken over by itself, after any choice begun before it: one of those told of later lets go.
        noteChoice(tabId, { choice: null, documentId: found.documentId, at });
      } else if ((await swapState(tabId)).documentId !== found.documentId) {
        chrome.tabs.sendMessage(tabId, { sniff: true, type: 'release' }, options).catch(() => {});
      }
    }
  } catch {
    // The page is gone, or the browser doesn't let extensions run on it.
  } finally {
    const next = comesNext.get(tabId);
    claimed.delete(tabId);
    lookingIn.delete(tabId);
    comesNext.delete(tabId);
    if (next && (next.found.url !== found.url || next.found.documentId !== found.documentId)) {
      maybeEmbed(tabId, next.frameId, next.found, next.pressed);
    }
  }
  return undefined;
}

// The Sniff Player button on a video: what that page loaded, with the person's press standing in
// for the setting. A video playing from a file names its URL. A stream plays through a blob, which
// names nothing: of the page's streams, the one video whose playlist that video's latest load could
// have asked for, from a moment before it and before another video of the page loaded one after it.
// A blob of a whole file, made by the page from bytes it holds, is no stream on the list, nor is a
// blob whose load wasn't seen. When it can't be told, the site's player stays, and the button says so.
const LOAD_SLACK_MS = 500;
const RACE_MS = 2000;
async function swapHere(tabId, sender, {
  src, blob, stream, streams, since, until, before,
}) {
  // A swap starting on its own holds the tab for a few seconds; wait for it rather than fail.
  for (let waited = 0; claimed.has(tabId) && waited < 15000; waited += 200) {
    await new Promise((resolve) => { setTimeout(resolve, 200); });
  }
  if (claimed.has(tabId)) return { ok: false, reason: 'blocked' };
  claimed.add(tabId);
  try {
    const tab = await chrome.tabs.get(tabId).catch(() => null);
    if (!tab || !/^https?:/.test(tab.url || '')) return { ok: false, reason: 'blocked' };
    if (!sender.documentId) return { ok: false, reason: 'unknown' };
    const key = tabKey(tabId);
    // That page's own, by its document: nothing another page loaded, nor a page's service worker.
    const stored = (await chrome.storage.session.get(key))[key] || [];
    const fromPage = stored.filter((entry) => entry.documentId === sender.documentId);
    const bare = (url) => url.split('#')[0];
    let found;
    if (src) {
      // That file, under the address it was asked for or, redirected, one it came from in this
      // page. Never another video's: one not on the list stays with the site.
      found = fromPage.find((entry) => bare(entry.url) === bare(src) || entry.from?.some((from) => bare(from) === bare(src)));
      if (!found) return { ok: false, reason: 'unknown' };
    } else if (blob) {
      // Only a stream's blob, from a load seen begin: a stream is no file on the list.
      if (!stream || !(since > 0)) return { ok: false, reason: 'unknown' };
      const lo = since - LOAD_SLACK_MS;
      const hi = until > 0 ? until : Infinity;
      // Before this worker started, nothing of the page's requests is known; a service worker of
      // the site's may have fetched this video's stream, out of sight; another video of the page
      // began to load a stream just before or after this one, each asking for parts in no order to
      // go by. Which stream it plays can't be told then.
      if (lo < workerStarted || (workerStreams.get(sender.origin) || 0) >= lo || streams > 1
        || (before > 0 && since - before < RACE_MS) || (until > 0 && until - since < RACE_MS)) {
        return { ok: false, reason: 'unknown' };
      }
      // The one video whose stream's parts this page asked for since it began to load, until
      // another video began to; every other stream of the page known not to have been. A playlist
      // asked for, early or polled, is no proof: a page may read one it never plays.
      const videos = groupVideos(fromPage.filter((entry) => entry.kind !== 'file'));
      const verdicts = videos.map((group) => {
        // A master names no parts; one that was a stream itself before may still be played as that.
        const each = group.members.filter((entry) => entry.kind !== 'master' || learned.get(entry.id)?.changed)
          .map((entry) => askedForParts(entry, sender.documentId, lo, hi));
        if (each.includes('yes')) return 'yes';
        return each.includes('unknown') ? 'unknown' : 'no';
      });
      const picked = videos.filter((_group, index) => verdicts[index] === 'yes');
      if (picked.length !== 1 || verdicts.includes('unknown')) return { ok: false, reason: 'unknown' };
      found = picked[0].entry;
    }
    if (!found) return { ok: false };
    await chrome.scripting.executeScript({
      target: toDocument(tabId, sender.documentId).target,
      files: ['vendor/hls.min.js', 'ui.js', 'embed.js'],
    });
    const { fillOnPlay, unfillOnEnd, skipAds } = await chrome.storage.local.get(['fillOnPlay', 'unfillOnEnd', 'skipAds']);
    // The person's choice, as of now: a swap started before it doesn't take over from it. The page
    // tells of it again with this number once swapped, and only the newest choice is taken then.
    const choice = (choiceTurns.get(tabId) || 0) + 1;
    choiceTurns.set(tabId, choice);
    noteChoice(tabId, { choice, documentId: sender.documentId, at: (operations += 1) });
    return {
      ok: true, choice, url: found.url, kind: found.kind, title: tab.title,
      fillOnPlay: fillOnPlay === true, unfillOnEnd: unfillOnEnd === true, skipAds: skipAds !== false,
    };
  } catch {
    return { ok: false, reason: 'blocked' };
  } finally {
    claimed.delete(tabId);
    // A press of play that waited for this goes on now.
    const next = comesNext.get(tabId);
    comesNext.delete(tabId);
    if (next) maybeEmbed(tabId, next.frameId, next.found, next.pressed);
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
    // the earlier one plays, as on a site that only tidied its address. A press arriving from a page
    // its frame has left since changes nothing for the page there now.
    const turn = pageTurn(tabId, sender.frameId);
    pressesCome += 1;
    const order = pressesCome;
    stillOnSince(tabId, sender.frameId, sender.documentId, turn).then((current) => {
      if (current) pressedIn(tabId, sender, message, turn, order);
    });
    return false;
  }
  if (message.type === 'swapHere') {
    swapHere(tabId, sender, {
      src: typeof message.src === 'string' ? message.src : '', blob: message.blob === true, stream: message.stream === true,
      streams: Number(message.streams) || 0,
      since: Number(message.since) || 0, until: Number(message.until) || 0, before: Number(message.before) || 0,
    }).then(sendResponse);
    return true;
  }
  if (message.type === 'pressedSwap') {
    // The person pressed Sniff Player on a video in this page, and it has swapped: it becomes the
    // tab's swap, even in a page where they had gone back to the site's player, and over a swap
    // started before that hasn't taken over yet. Only from the page there now, and only the newest
    // choice: one told of late, after the person chose another, lets go of its player instead.
    // A page that doesn't name its choice: the last one it made, if any. One made without the
    // button counts from when it comes.
    const choices = openChoices.get(tabId) || [];
    const own = Number.isInteger(message.choice) ? choices.find((each) => each.choice === message.choice)
      : choices.findLast((each) => each.documentId === sender.documentId && each.choice !== null);
    const choice = own?.choice ?? (Number.isInteger(message.choice) ? message.choice : null);
    const at = own?.at ?? (operations += 1);
    // In order of coming: a later one's look at the frame may answer first.
    const turn = pageTurn(tabId, sender.frameId);
    stillOnSince(tabId, sender.frameId, sender.documentId, turn).then(async (current) => {
      if (!current) return;
      // A choice no longer noted is older than the last few: it lets go.
      if (!own && choice !== null) {
        letGoOf(tabId, sender.documentId, choice);
        return;
      }
      if (!own) {
        choiceTurns.set(tabId, (choiceTurns.get(tabId) || 0) + 1);
        noteChoice(tabId, { choice: choiceTurns.get(tabId), documentId: sender.documentId, at });
      }
      const newest = () => !(openChoices.get(tabId) || []).some((each) => each.at > at && !each.dropped);
      if (!newest()) {
        if (choice !== null) letGoOf(tabId, sender.documentId, choice);
        return;
      }
      const took = await takeSwap(tabId, sender.frameId, sender.documentId, {
        undecline: true, unless: () => !newest(), turn,
      });
      if (!took) {
        if (choice !== null && !newest()) letGoOf(tabId, sender.documentId, choice);
        return;
      }
      // The pages of older choices let go of those choices' players, once. They stay noted: one
      // that tells of its swap later still finds its choice older.
      for (const each of openChoices.get(tabId) || []) {
        if (each.at < at && each.choice !== null && !each.letGo && each.documentId !== sender.documentId) {
          each.letGo = true;
          letGoOf(tabId, each.documentId, each.choice);
        }
      }
    });
  } else if (message.type === 'choiceDropped') {
    // The button's answer came too late for its video, which had moved on: that choice outranks
    // nothing.
    const made = (openChoices.get(tabId) || []).find((each) => each.choice === message.choice && each.documentId === sender.documentId);
    if (made) made.dropped = true;
  } else if (message.type === 'swapped') {
    // A page swapped a video in again by itself: one it had handed back, played once more.
    takeSwap(tabId, sender.frameId, sender.documentId, { unlessDeclined: true });
  } else if (message.type === 'fileAgain') {
    // Found in this page before, and now in a player the site put a new video in.
    maybeEmbed(tabId, sender.frameId, { url: message.url, kind: 'file', documentId: sender.documentId });
  } else if (message.type === 'rebuilt') {
    fromCurrentPage(tabId, sender).then((current) => {
      if (current) playerRebuilt(tabId, sender.frameId, sender.documentId, message.url, message.ms);
    });
  } else if (message.type === 'gone') {
    // The site took its player away for good, without the person choosing the site's player.
    dropSwap(tabId, sender.documentId);
  } else if (message.type === 'restored') {
    // The person went back to the site's player in this page: nothing swaps in there by itself.
    fromCurrentPage(tabId, sender).then((current) => (current ? dropSwap(tabId, sender.documentId, { decline: true }) : null));
  } else if (message.type === 'prepareFill') {
    swapState(tabId).then(async (state) => {
      if (!sender.documentId || state.documentId !== sender.documentId) return sendResponse(false);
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

// The list keeps the rows of pages still in the tab's frames, as the browser has them, and of the one
// that just came: a page whose first video came before the event of its own navigation keeps it, and
// one that left, in this frame or with the top page, keeps nothing, whenever its videos came.
// When the browser couldn't say, or the list couldn't be saved, it is tried again a few times, a
// little later, with the list and the frames as they are then. A newer navigation in the tab looks at
// every row itself: the older one is then not tried again.
const CLEAR_TRIES = 3;
const clearings = new Map(); // By tab: the last navigation whose clearing isn't done.
async function clearLeft(details, left = CLEAR_TRIES) {
  const { tabId } = details;
  let sure = true;
  const kept = await updateTab(tabId, async (entries) => {
    const there = new Map();
    for (const { frameId, documentId } of entries) {
      const at = `${frameId} ${documentId}`;
      if (there.has(at)) continue;
      if (!documentId || documentId === details.documentId) there.set(at, !!documentId);
      else {
        // Unlike in stillOn, a look that failed doesn't mean that the page left.
        const frame = await chrome.webNavigation.getFrame({ tabId, frameId }).catch(() => { sure = false; return { documentId }; });
        there.set(at, frame?.documentId === documentId);
      }
    }
    const still = entries.filter((entry) => there.get(`${entry.frameId} ${entry.documentId}`));
    return still.length === entries.length ? entries : still;
  });
  if (clearings.get(tabId) !== details) return;
  if ((kept !== null && sure) || left <= 1) clearings.delete(tabId);
  else setTimeout(() => { if (clearings.get(tabId) === details) clearLeft(details, left - 1); }, 1000);
}

// Only a real navigation empties the list, not a route change in a single-page site. URLs newer
// than the navigation stay, so a late event can't wipe what the new page has already loaded.
chrome.webNavigation.onCommitted.addListener((details) => {
  if (details.documentLifecycle === 'prerender') return;
  commits.set(pressKey(details.tabId, details.frameId), { documentId: details.documentId });
  // The page that left takes its swap with it; the one that came may have taken it already.
  changeSwap(details.tabId, (state) => {
    if (details.frameId === 0) {
      return state.documentId === details.documentId ? { ...state, declined: [] } : noSwap();
    }
    if (state.frameId !== details.frameId || state.documentId === details.documentId) return null;
    return { ...state, frameId: null, documentId: null };
  });
  // What was kept for the pages that left: not for this one, whose first video may have come first.
  const key = pressKey(details.tabId, details.frameId);
  const left = (each) => each?.documentId !== details.documentId;
  if (left(waitingForPress.get(key))) waitingForPress.delete(key);
  if (left(lookedAfterRestart.get(key))) lookedAfterRestart.delete(key);
  routeChanged.delete(key);
  const last = rebuilt.get(details.tabId);
  if (last && (details.frameId === 0 || last.frameId === details.frameId) && left(last)) rebuilt.delete(details.tabId);
  for (const [each, latest] of lastAgain) {
    if (each !== key && !(details.frameId === 0 && each.startsWith(`${details.tabId}:`))) continue;
    for (const [url, again] of latest) if (left(again.found)) latest.delete(url);
  }
  clearings.set(details.tabId, details);
  clearLeft(details);
  if (details.frameId !== 0) return;
  // The top page moved on: every frame's page left with it.
  for (const map of [waitingForPress, routeChanged, lookedAfterRestart, commits]) {
    for (const each of map.keys()) if (each.startsWith(`${details.tabId}:`) && each !== key) map.delete(each);
  }
});

chrome.webNavigation.onHistoryStateUpdated.addListener((details) => {
  routeChanged.set(pressKey(details.tabId, details.frameId), Date.now());
});

chrome.tabs.onRemoved.addListener((tabId) => {
  closedTabs.add(tabId);
  if (closedTabs.size > MAX_CLOSED_TABS) closedTabs.delete(closedTabs.values().next().value);
  forgetRebuilt(tabId);
  // A closed tab's pages are gone: anything decided for them is dropped, and work still under way
  // for them finds their documents gone.
  for (const map of [waitingForPress, routeChanged, lookedAfterRestart]) {
    for (const key of map.keys()) if (key.startsWith(`${tabId}:`)) map.delete(key);
  }
  pending.delete(tabId);
  seenByTab.delete(tabId);
  badgeTries.delete(tabId);
  badgeTurns.delete(tabId);
  shownLists.delete(tabId);
  choiceTurns.delete(tabId);
  openChoices.delete(tabId);
  recentParts.delete(tabId);
  clearings.delete(tabId);
  for (const key of commits.keys()) if (key.startsWith(`${tabId}:`)) commits.delete(key);
  for (const map of [redirectedFrom, redirects]) {
    for (const [requestId, redirect] of map) if (redirect.tabId === tabId) map.delete(requestId);
  }
  // Through the same queues, so a write in progress can't put the data back after the removal.
  changeSwap(tabId, () => noSwap()).then(() => swapLocks.delete(tabId));
  // What was read of its playlists, and the list shown, go after them: a write in progress may still
  // have added to either.
  updateTab(tabId, () => []).then(() => {
    tabLocks.delete(tabId);
    for (const map of [badgeTries, badgeTurns, shownLists]) map.delete(tabId);
    for (const [rowId, tab] of inspected) if (tab === tabId) forgetRow(rowId);
    for (const [rowId, row] of learned) if (row.tabId === tabId) forgetRow(rowId);
  });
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
