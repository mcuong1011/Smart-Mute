/*
 * Main X/Twitter content script for Smart Mute.
 * Watches the timeline via MutationObserver, evaluates tweet text and author
 * names/handles against compiled mute rules, hides matches with zero trace,
 * and keeps per-tab badge counters and lifetime stats synchronized.
 */
(function () {
  'use strict';

  const C = globalThis.XSM_CONSTANTS;
  const Matcher = globalThis.XSM_MATCHER;
  const Extractor = globalThis.XSM_DOM_EXTRACTOR;

  if (!C || !Matcher || !Extractor) return;

  const HIDDEN_ATTR = 'data-xsm-hidden';
  const REASON_ATTR = 'data-xsm-reason';
  const MAX_LIFETIME_CACHE = 4000;

  let isEnabled = true;
  let compiledRules = [];
  let currentRoute = getRouteKey();

  // Deduplicated keys for the current view (powers the toolbar badge)
  const hiddenKeysOnRoute = new Set();
  // Deduplicated keys already reported to lifetime stats in this tab
  const reportedLifetimeKeys = new Set();
  // Pending lifetime increments batched before sending to background
  let pendingLifetime = { content: 0, author: 0 };
  let lifetimeFlushTimer = null;

  // Map of container element -> last evaluated fingerprint + rulesVersion
  let rulesVersion = 0;
  const evaluatedCache = new WeakMap();

  // Batched articles queued for processing
  const pendingArticles = new Set();
  let scanScheduled = false;

  function getRouteKey() {
    return `${location.pathname}${location.search}`;
  }

  function safeSendMessage(payload) {
    try {
      const result = chrome.runtime.sendMessage(payload);
      if (result && typeof result.catch === 'function') {
        result.catch(() => {});
      }
    } catch {
      // Ignore invalidated extension context after reload
    }
  }

  function reportTabBadgeCount() {
    safeSendMessage({
      type: C.MESSAGES.TAB_STATS_UPDATE,
      count: isEnabled ? hiddenKeysOnRoute.size : 0,
      enabled: isEnabled,
    });
  }

  function queueLifetimeIncrement(postKey, reason) {
    if (!postKey || reportedLifetimeKeys.has(postKey)) return;
    if (reportedLifetimeKeys.size >= MAX_LIFETIME_CACHE) {
      reportedLifetimeKeys.clear();
    }
    reportedLifetimeKeys.add(postKey);

    if (reason === C.TARGETS.AUTHOR) {
      pendingLifetime.author += 1;
    } else {
      pendingLifetime.content += 1;
    }

    if (!lifetimeFlushTimer) {
      lifetimeFlushTimer = setTimeout(() => {
        lifetimeFlushTimer = null;
        const deltaContent = pendingLifetime.content;
        const deltaAuthor = pendingLifetime.author;
        pendingLifetime = { content: 0, author: 0 };
        if (deltaContent > 0 || deltaAuthor > 0) {
          safeSendMessage({
            type: C.MESSAGES.INCREMENT_LIFETIME_STATS,
            deltaContent,
            deltaAuthor,
          });
        }
      }, 600);
    }
  }

  function getHideContainer(article) {
    return article.closest('[data-testid="cellInnerDiv"]') || article;
  }

  function hideContainer(container, reason) {
    if (container.getAttribute(HIDDEN_ATTR) !== 'true') {
      container.setAttribute(HIDDEN_ATTR, 'true');
    }
    if (container.getAttribute(REASON_ATTR) !== reason) {
      container.setAttribute(REASON_ATTR, reason);
    }
  }

  function unhideContainer(container) {
    if (container.hasAttribute(HIDDEN_ATTR)) {
      container.removeAttribute(HIDDEN_ATTR);
    }
    if (container.hasAttribute(REASON_ATTR)) {
      container.removeAttribute(REASON_ATTR);
    }
  }

  function evaluateArticle(article, force) {
    if (!article || !article.isConnected) return;
    const container = getHideContainer(article);

    if (!isEnabled || compiledRules.length === 0) {
      unhideContainer(container);
      evaluatedCache.delete(article);
      return;
    }

    const post = Extractor.extractPostData(article);
    if (!post.fingerprint) return;

    const cached = evaluatedCache.get(article);
    if (
      !force &&
      cached &&
      cached.rulesVersion === rulesVersion &&
      cached.fingerprint === post.fingerprint
    ) {
      return;
    }

    const hit = Matcher.evaluatePost(post, compiledRules);
    evaluatedCache.set(article, {
      rulesVersion,
      fingerprint: post.fingerprint,
      hidden: Boolean(hit),
    });

    if (hit) {
      hideContainer(container, hit.reason);
      const before = hiddenKeysOnRoute.size;
      hiddenKeysOnRoute.add(post.postKey);
      if (hiddenKeysOnRoute.size !== before) {
        reportTabBadgeCount();
      }
      queueLifetimeIncrement(post.postKey, hit.reason);
    } else {
      unhideContainer(container);
    }
  }

  function scanAllArticles(force) {
    const articles = document.querySelectorAll('article[data-testid="tweet"]');
    for (let i = 0; i < articles.length; i += 1) {
      evaluateArticle(articles[i], force);
    }
    // Also restore any previously hidden container whose article disappeared or no longer matches
    if (!isEnabled || compiledRules.length === 0) {
      const hiddenEls = document.querySelectorAll(`[${HIDDEN_ATTR}="true"]`);
      for (let i = 0; i < hiddenEls.length; i += 1) {
        unhideContainer(hiddenEls[i]);
      }
    }
  }

  function checkRouteChange() {
    if (Extractor.isOverlayPath(location.pathname)) return;
    const nextRoute = getRouteKey();
    if (nextRoute !== currentRoute) {
      currentRoute = nextRoute;
      hiddenKeysOnRoute.clear();
      reportTabBadgeCount();
    }
  }

  function flushPendingArticles() {
    scanScheduled = false;
    checkRouteChange();

    if (pendingArticles.size === 0) return;
    const batch = Array.from(pendingArticles);
    pendingArticles.clear();

    for (let i = 0; i < batch.length; i += 1) {
      evaluateArticle(batch[i], false);
    }
  }

  function scheduleFlush() {
    if (scanScheduled) return;
    scanScheduled = true;
    if (typeof requestAnimationFrame === 'function') {
      requestAnimationFrame(flushPendingArticles);
    } else {
      setTimeout(flushPendingArticles, 16);
    }
  }

  function enqueueFromNode(node) {
    if (!node || node.nodeType !== 1) return;

    if (typeof node.matches === 'function' && node.matches('article[data-testid="tweet"]')) {
      pendingArticles.add(node);
      return;
    }

    if (typeof node.closest === 'function') {
      const parentArticle = node.closest('article[data-testid="tweet"]');
      if (parentArticle) {
        pendingArticles.add(parentArticle);
      }
    }

    if (typeof node.querySelectorAll === 'function') {
      const nested = node.querySelectorAll('article[data-testid="tweet"]');
      for (let i = 0; i < nested.length; i += 1) {
        pendingArticles.add(nested[i]);
      }
    }
  }

  function applyState(rawState) {
    const enabled = rawState && typeof rawState.enabled === 'boolean' ? rawState.enabled : true;
    const rules = rawState && Array.isArray(rawState.rules) ? rawState.rules : [];

    isEnabled = enabled;
    compiledRules = Matcher.compileRules(rules);
    rulesVersion += 1;

    hiddenKeysOnRoute.clear();
    scanAllArticles(true);
    reportTabBadgeCount();
  }

  function loadInitialState() {
    try {
      chrome.storage.local.get(C.STORAGE_KEY, (items) => {
        if (chrome.runtime.lastError) return;
        applyState(items ? items[C.STORAGE_KEY] : null);
      });
    } catch {
      // Ignore storage read error if context invalidated
    }
  }

  function startObserver() {
    const target = document.documentElement || document;
    const observer = new MutationObserver((mutations) => {
      let found = false;
      for (let i = 0; i < mutations.length; i += 1) {
        const m = mutations[i];
        if (m.type === 'childList') {
          for (let j = 0; j < m.addedNodes.length; j += 1) {
            const added = m.addedNodes[j];
            if (added.nodeType === 1) {
              enqueueFromNode(added);
              found = true;
            }
          }
          if (m.target && m.target.nodeType === 1) {
            const parentArticle = m.target.closest && m.target.closest('article[data-testid="tweet"]');
            if (parentArticle) {
              pendingArticles.add(parentArticle);
              found = true;
            }
          }
        }
      }
      if (found) {
        scheduleFlush();
      }
    });

    observer.observe(target, { childList: true, subtree: true });
  }

  // Lifetime stats live in the same storage item and are saved every few hidden posts.
  // Rescanning for those would reset the badge to the posts still in the DOM.
  function affectsPage(before, after) {
    const pick = (state) => JSON.stringify([state && state.enabled, state && state.rules]);
    return pick(before) !== pick(after);
  }

  // Listen to storage updates for live reactivity across all open X tabs
  try {
    chrome.storage.onChanged.addListener((changes, areaName) => {
      if (areaName !== 'local' || !changes[C.STORAGE_KEY]) return;
      const { oldValue, newValue } = changes[C.STORAGE_KEY];
      if (affectsPage(oldValue, newValue)) applyState(newValue);
    });

    chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
      if (!message || typeof message !== 'object') return false;
      if (message.type === C.MESSAGES.GET_TAB_STATS) {
        sendResponse({
          count: isEnabled ? hiddenKeysOnRoute.size : 0,
          enabled: isEnabled,
        });
        return false;
      }
      if (message.type === C.MESSAGES.FORCE_RESCAN) {
        hiddenKeysOnRoute.clear();
        scanAllArticles(true);
        reportTabBadgeCount();
        sendResponse({ count: isEnabled ? hiddenKeysOnRoute.size : 0 });
        return false;
      }
      return false;
    });
  } catch {
    // Ignore listener setup error if context invalidated
  }

  // Handle SPA back/forward navigation cleanly
  window.addEventListener('popstate', () => {
    checkRouteChange();
    scheduleFlush();
  });

  startObserver();
  loadInitialState();

  if (document.readyState === 'loading') {
    document.addEventListener(
      'DOMContentLoaded',
      () => {
        scanAllArticles(false);
      },
      { once: true }
    );
  }
})();
