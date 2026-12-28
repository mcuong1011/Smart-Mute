/*
 * Background MV3 service worker for Smart Mute.
 * Manages per-tab badge counters and lifetime stats for both lists,
 * and user-initiated X Muted Words sync orchestration.
 */
importScripts(
  '../shared/constants.js',
  '../shared/sites.js',
  '../tags/blacklistCore.js',
  '../tags/tag-store.js',
  '../x/rules-store.js',
  '../shared/storage.js'
);

const C = globalThis.XSM_CONSTANTS;
const Rules = globalThis.XSM_RULES_STORE;
const Storage = globalThis.SMART_MUTE_STORAGE;
const { moduleForUrl } = globalThis.SMART_MUTE_SITES;

async function updateTabBadge(tabId, count, enabled) {
  const safeCount = Number.isFinite(count) && count > 0 ? Math.floor(count) : 0;

  try {
    const text = enabled && safeCount > 0 ? (safeCount > 999 ? '999+' : String(safeCount)) : '';
    await chrome.action.setBadgeText({ tabId, text });
    await chrome.action.setBadgeBackgroundColor({
      tabId,
      color: enabled ? '#1d9bf0' : '#536471',
    });
  } catch {
    // Tab may have closed before badge update completed
  }
}

function addLifetimeStats(deltaContent, deltaAuthor) {
  const contentAdd = Number.isFinite(deltaContent) && deltaContent > 0 ? Math.floor(deltaContent) : 0;
  const authorAdd = Number.isFinite(deltaAuthor) && deltaAuthor > 0 ? Math.floor(deltaAuthor) : 0;
  if (contentAdd === 0 && authorAdd === 0) return;

  Storage.updateX((state) => {
    state.stats.byReason.content += contentAdd;
    state.stats.byReason.author += authorAdd;
    state.stats.totalHidden += contentAdd + authorAdd;
    return state;
  }).catch(() => {});
}

function waitForTabComplete(tabId, timeoutMs = 15000) {
  return new Promise((resolve) => {
    let settled = false;

    function finish() {
      if (settled) return;
      settled = true;
      chrome.tabs.onUpdated.removeListener(onUpdated);
      clearTimeout(timer);
      resolve();
    }

    function onUpdated(updatedTabId, info) {
      if (updatedTabId === tabId && info.status === 'complete') {
        finish();
      }
    }

    const timer = setTimeout(finish, timeoutMs);
    chrome.tabs.onUpdated.addListener(onUpdated);

    chrome.tabs
      .get(tabId)
      .then((tab) => {
        if (tab && tab.status === 'complete') finish();
      })
      .catch(finish);
  });
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function sendScrapeWithRetry(tabId) {
  let lastError = null;
  for (let attempt = 0; attempt < 8; attempt += 1) {
    try {
      const response = await chrome.tabs.sendMessage(tabId, {
        type: C.MESSAGES.SCRAPE_X_MUTED_WORDS,
      });
      if (response) return response;
    } catch (err) {
      lastError = err;
    }
    await sleep(400);
  }
  return {
    ok: false,
    error:
      lastError && lastError.message
        ? `Could not connect to X settings page (${lastError.message}).`
        : 'Could not connect to X settings page.',
    keywords: [],
  };
}

async function performXSync(mode) {
  const syncMode = mode === C.SYNC_MODES.REPLACE ? C.SYNC_MODES.REPLACE : C.SYNC_MODES.MERGE;

  // Reuse an already-open muted_keywords tab if available; otherwise open one
  const tabs = await chrome.tabs.query({
    url: ['https://x.com/settings/muted_keywords*', 'https://twitter.com/settings/muted_keywords*'],
  });

  let targetTab = tabs.find((t) => t.active) || tabs[0];
  let createdNewTab = false;

  if (!targetTab) {
    targetTab = await chrome.tabs.create({
      url: C.X_MUTED_KEYWORDS_URL,
      active: true,
    });
    createdNewTab = true;
  } else if (!targetTab.active) {
    await chrome.tabs.update(targetTab.id, { active: true });
  }

  await waitForTabComplete(targetTab.id, 15000);
  // Give X's SPA a brief moment to hydrate after document complete
  await sleep(createdNewTab ? 900 : 300);

  const scrapeResult = await sendScrapeWithRetry(targetTab.id);
  if (!scrapeResult || !scrapeResult.ok) {
    const errMsg = (scrapeResult && scrapeResult.error) || 'Failed to sync from X.';
    chrome.tabs
      .sendMessage(targetTab.id, {
        type: 'XSM_SHOW_SYNC_TOAST',
        text: `Smart Mute: ${errMsg}`,
        isError: true,
      })
      .catch(() => {});
    return { ok: false, error: errMsg };
  }

  const lastSyncAt = Date.now();
  let merged;
  await Storage.updateX((state) => {
    merged = Rules.mergeSyncedKeywords(state.rules, scrapeResult.keywords, syncMode);
    return { ...state, rules: merged.rules, lastSyncAt };
  });

  const summaryText =
    merged.totalFound === 0
      ? 'Smart Mute: No muted words found in your X settings.'
      : `Smart Mute: Synced ${merged.added} new word(s) (${merged.totalFound} total on X${merged.removed ? `, ${merged.removed} removed` : ''}).`;

  chrome.tabs
    .sendMessage(targetTab.id, {
      type: 'XSM_SHOW_SYNC_TOAST',
      text: summaryText,
      isError: false,
    })
    .catch(() => {});

  return {
    ok: true,
    added: merged.added,
    skipped: merged.skipped,
    removed: merged.removed,
    totalFound: merged.totalFound,
    lastSyncAt,
  };
}

chrome.tabs.onUpdated.addListener((tabId, changeInfo) => {
  if (changeInfo.url && !moduleForUrl(changeInfo.url)) {
    chrome.action.setBadgeText({ tabId, text: '' }).catch(() => {});
  }
});

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (!message || typeof message !== 'object') return false;

  if (message.type === C.MESSAGES.TAB_STATS_UPDATE) {
    const tabId = sender && sender.tab ? sender.tab.id : null;
    if (Number.isInteger(tabId)) {
      updateTabBadge(tabId, message.count, message.enabled !== false);
    }
    return false;
  }

  if (message.type === C.MESSAGES.INCREMENT_LIFETIME_STATS) {
    addLifetimeStats(message.deltaContent, message.deltaAuthor);
    return false;
  }

  if (message.type === C.MESSAGES.INCREMENT_BLURRED) {
    Storage.addBlurred(message.count).catch(() => {});
    return false;
  }

  if (message.type === C.MESSAGES.START_X_SYNC) {
    performXSync(message.mode)
      .then((result) => sendResponse(result))
      .catch((err) => {
        sendResponse({
          ok: false,
          error: err && err.message ? err.message : 'Unexpected sync error.',
        });
      });
    return true;
  }

  return false;
});
