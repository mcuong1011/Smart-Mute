/*
 * User-initiated scraper for X's official Muted Words settings page
 * (https://x.com/settings/muted_keywords). Only activates when the background
 * service worker sends SCRAPE_X_MUTED_WORDS.
 */
(function (root) {
  'use strict';

  const MSG_SCRAPE =
    (root.XSM_CONSTANTS && root.XSM_CONSTANTS.MESSAGES.SCRAPE_X_MUTED_WORDS) ||
    'XSM_SCRAPE_X_MUTED_WORDS';
  const Extractor = root.XSM_DOM_EXTRACTOR;

  function sleep(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  function extractText(node) {
    if (Extractor && typeof Extractor.extractVisibleText === 'function') {
      return Extractor.extractVisibleText(node).normalize('NFC').replace(/\s+/g, ' ').trim();
    }
    return (node && node.textContent ? node.textContent : '')
      .normalize('NFC')
      .replace(/\s+/g, ' ')
      .trim();
  }

  /**
   * Resolve the settings detail section containing the Muted Words list so we
   * never pick up unrelated navigation links or empty states outside this pane.
   * @param {Document | Element} doc
   * @returns {Document | Element}
   */
  function getSettingsScope(doc) {
    if (!doc || typeof doc.querySelector !== 'function') return doc;
    return (
      doc.querySelector('section[aria-labelledby="detail-header"]') ||
      doc.querySelector('main') ||
      doc
    );
  }

  /**
   * Extract only the primary muted word/phrase from an X muted-keyword row
   * (excluding trailing metadata such as "Forever" or expiration dates).
   * @param {Element} entryEl
   * @returns {string}
   */
  function extractKeywordFromEntry(entryEl) {
    if (!entryEl || typeof entryEl.querySelectorAll !== 'function') return '';

    // 1. Prefer the first innermost [dir="ltr"] / [dir="auto"] block so an outer
    //    wrapper cannot concatenate the keyword with its "Forever" duration line.
    const dirNodes = entryEl.querySelectorAll('[dir="ltr"], [dir="auto"]');
    for (let i = 0; i < dirNodes.length; i += 1) {
      const node = dirNodes[i];
      const hasNestedDir =
        typeof node.querySelector === 'function' &&
        Boolean(node.querySelector('[dir="ltr"], [dir="auto"]'));
      if (hasNestedDir) continue;

      const value = extractText(node);
      if (value) return value;
    }

    // 2. Fallback: first leaf span with visible text
    const spans = entryEl.querySelectorAll('span');
    for (let i = 0; i < spans.length; i += 1) {
      const span = spans[i];
      if (typeof span.querySelector === 'function' && span.querySelector('span')) continue;
      const value = extractText(span);
      if (value) return value;
    }

    // 3. Fallback: first non-empty line of innerText / textContent
    const raw =
      typeof entryEl.innerText === 'string' && entryEl.innerText.trim()
        ? entryEl.innerText
        : extractText(entryEl);
    const firstLine = raw
      .split(/\r?\n/)
      .map((line) => line.normalize('NFC').replace(/\s+/g, ' ').trim())
      .find(Boolean);
    return firstLine || '';
  }

  function addEntryKeyword(entryEl, collectedMap) {
    const keyword = extractKeywordFromEntry(entryEl);
    if (!keyword) return 0;
    const dedupeKey = keyword.toLowerCase();
    if (collectedMap.has(dedupeKey)) return 0;
    collectedMap.set(dedupeKey, keyword);
    return 1;
  }

  /**
   * Collect all currently rendered muted keywords from the Muted Words settings pane.
   * Primary: live X `div[role="link"]` rows inside `section[aria-labelledby="detail-header"]`.
   * Fallback: legacy `<a href="/settings/muted_keywords/<id>">` or `edit_muted_keyword` links.
   * @param {Document | Element} doc
   * @param {Map<string, string>} collectedMap
   * @returns {number} Number of newly discovered unique keywords
   */
  function collectKeywordsFromRoot(doc, collectedMap) {
    const scope = getSettingsScope(doc);
    if (!scope || typeof scope.querySelectorAll !== 'function') return 0;

    let added = 0;

    // Live X renders each muted keyword item as <div role="link"> in the detail pane
    const divRows = scope.querySelectorAll('div[role="link"]');
    for (let i = 0; i < divRows.length; i += 1) {
      added += addEntryKeyword(divRows[i], collectedMap);
    }

    // Legacy fallback for anchor-based muted keyword entries
    const anchorRows = scope.querySelectorAll(
      'a[href*="/settings/muted_keywords/"], a[href*="/settings/edit_muted_keyword/"]'
    );
    for (let i = 0; i < anchorRows.length; i += 1) {
      const link = anchorRows[i];
      const href = link.getAttribute('href') || '';
      if (!/\/settings\/(?:muted_keywords|edit_muted_keyword)\/[^/?#]+/.test(href)) continue;
      added += addEntryKeyword(link, collectedMap);
    }

    return added;
  }

  function isLoginPage() {
    const p = location.pathname.toLowerCase();
    return p.includes('/login') || p.includes('/i/flow/login');
  }

  function findScrollableContainer() {
    const scope = getSettingsScope(document);
    const firstRow =
      (scope && scope.querySelector && scope.querySelector('div[role="link"]')) ||
      document.querySelector('a[href*="/settings/muted_keywords/"]');

    let el = firstRow ? firstRow.parentElement : scope;
    while (el && el !== document.body && el !== document.documentElement) {
      const style = window.getComputedStyle(el);
      const canScroll =
        (style.overflowY === 'auto' || style.overflowY === 'scroll') &&
        el.scrollHeight > el.clientHeight + 20;
      if (canScroll) return el;
      el = el.parentElement;
    }
    return null;
  }

  function showToast(message, isError) {
    const existing = document.getElementById('xsm-sync-toast');
    if (existing) existing.remove();

    const toast = document.createElement('div');
    toast.id = 'xsm-sync-toast';
    toast.textContent = message;
    Object.assign(toast.style, {
      position: 'fixed',
      bottom: '24px',
      right: '24px',
      zIndex: '2147483647',
      padding: '12px 16px',
      borderRadius: '10px',
      background: isError ? '#3b1219' : '#0f1419',
      color: '#f7f9f9',
      border: `1px solid ${isError ? '#f4212e' : '#1d9bf0'}`,
      boxShadow: '0 8px 24px rgba(0, 0, 0, 0.45)',
      fontFamily: '-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif',
      fontSize: '13px',
      fontWeight: '600',
      maxWidth: '340px',
      lineHeight: '1.4',
    });

    (document.body || document.documentElement).appendChild(toast);
    setTimeout(() => {
      if (toast.isConnected) toast.remove();
    }, 5500);
  }

  async function scrapeMutedKeywords() {
    if (isLoginPage()) {
      return {
        ok: false,
        error: 'Please sign in to X first, then try Sync from X again.',
        keywords: [],
      };
    }

    if (!location.pathname.includes('/settings/muted_keywords')) {
      return {
        ok: false,
        error: 'Not on the X Muted Words settings page.',
        keywords: [],
      };
    }

    // Wait up to 12 seconds for either muted entries or empty state to finish rendering
    const deadline = Date.now() + 12000;
    const collected = new Map();

    while (Date.now() < deadline) {
      if (isLoginPage()) {
        return {
          ok: false,
          error: 'Please sign in to X first, then try Sync from X again.',
          keywords: [],
        };
      }

      collectKeywordsFromRoot(document, collected);
      if (collected.size > 0) break;

      const scope = getSettingsScope(document);
      const emptyState = scope && scope.querySelector('[data-testid="emptyState"]');
      if (emptyState) {
        return { ok: true, keywords: [] };
      }

      await sleep(300);
    }

    // Not the same as an empty list: a "replace" sync would delete every synced rule
    if (collected.size === 0) {
      return {
        ok: false,
        error: 'No muted words showed up on X, so nothing was changed.',
        keywords: [],
      };
    }

    // Scroll incrementally to capture virtualized entries in long lists
    const scroller = findScrollableContainer();
    let idleTicks = 0;

    for (let step = 0; step < 40; step += 1) {
      const prevTop = scroller ? scroller.scrollTop : window.scrollY;
      if (scroller) {
        scroller.scrollTop += 600;
      } else {
        window.scrollBy(0, 600);
      }

      await sleep(220);
      const newlyAdded = collectKeywordsFromRoot(document, collected);
      const nextTop = scroller ? scroller.scrollTop : window.scrollY;

      if (newlyAdded === 0 && Math.abs(nextTop - prevTop) < 2) {
        idleTicks += 1;
        if (idleTicks >= 3) break;
      } else {
        idleTicks = 0;
      }
    }

    // Restore scroll position cleanly
    if (scroller) {
      scroller.scrollTop = 0;
    } else {
      window.scrollTo(0, 0);
    }

    return {
      ok: true,
      keywords: Array.from(collected.values()),
    };
  }

  root.XSM_SYNC = Object.freeze({
    getSettingsScope,
    extractKeywordFromEntry,
    collectKeywordsFromRoot,
    scrapeMutedKeywords,
  });

  if (typeof chrome !== 'undefined' && chrome.runtime && chrome.runtime.onMessage) {
    try {
      chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
        if (!message || typeof message !== 'object') return false;

        if (message.type === MSG_SCRAPE) {
          scrapeMutedKeywords()
            .then((result) => sendResponse(result))
            .catch((err) => {
              sendResponse({
                ok: false,
                error: err && err.message ? err.message : 'Failed to read X muted words.',
                keywords: [],
              });
            });
          return true;
        }

        if (message.type === 'XSM_SHOW_SYNC_TOAST') {
          showToast(String(message.text || ''), Boolean(message.isError));
          sendResponse({ ok: true });
          return false;
        }

        return false;
      });
    } catch {
      // Ignore if extension context invalidated
    }
  }
})(globalThis);
