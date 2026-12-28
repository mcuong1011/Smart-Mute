/*
 * Pure DOM extraction helpers for X/Twitter tweet articles.
 * Preserves Twemoji <img alt="..."> characters in both tweet body text and
 * author Display Names while excluding X UI chrome labels.
 */
(function (root) {
  'use strict';

  const SKIPPED_TAGS = new Set(['SVG', 'SCRIPT', 'STYLE', 'NOSCRIPT']);
  const RESERVED_PATHS = new Set([
    'home',
    'explore',
    'notifications',
    'messages',
    'search',
    'settings',
    'compose',
    'i',
    'intent',
    'hashtag',
    'lists',
    'bookmarks',
    'communities',
    'tos',
    'privacy',
  ]);

  /**
   * Recursively extract visible text from a DOM subtree, turning <img alt="...">
   * (such as X's Twemoji icons) back into their Unicode character text.
   * @param {Node | null} node
   * @returns {string}
   */
  function extractVisibleText(node) {
    if (!node) return '';
    if (node.nodeType === 3) {
      return typeof node.nodeValue === 'string' ? node.nodeValue : '';
    }
    if (node.nodeType !== 1) return '';

    const tag = typeof node.tagName === 'string' ? node.tagName.toUpperCase() : '';
    if (SKIPPED_TAGS.has(tag)) return '';

    if (tag === 'IMG') {
      const alt = typeof node.getAttribute === 'function' ? node.getAttribute('alt') : '';
      return typeof alt === 'string' ? alt : '';
    }

    let result = '';
    const children = node.childNodes || [];
    for (let i = 0; i < children.length; i += 1) {
      result += extractVisibleText(children[i]);
    }
    return result;
  }

  function cleanText(text) {
    if (typeof text !== 'string') return '';
    return text.normalize('NFC').replace(/\s+/g, ' ').trim();
  }

  function extractHandleFromHref(href) {
    if (typeof href !== 'string') return '';
    const trimmed = href.trim();
    const match = trimmed.match(/^\/([A-Za-z0-9_]{1,15})(?:\/)?(?:\?.*)?$/);
    if (!match) return '';
    const candidate = match[1];
    if (RESERVED_PATHS.has(candidate.toLowerCase())) return '';
    return `@${candidate}`;
  }

  /**
   * Parse an X `[data-testid="User-Name"]` container into `{ displayName, handle }`.
   * Handles both regular tweets (with profile <a> links) and compact quote-tweet headers.
   * @param {Element | null} userNameEl
   * @returns {{ displayName: string, handle: string }}
   */
  function parseUserNameElement(userNameEl) {
    if (!userNameEl || typeof userNameEl.querySelectorAll !== 'function') {
      return { displayName: '', handle: '' };
    }

    let handle = '';
    let displayName = '';

    // 1. Find @handle from explicit @username spans first
    const spans = userNameEl.querySelectorAll('span');
    for (let i = 0; i < spans.length; i += 1) {
      const text = cleanText(extractVisibleText(spans[i]));
      if (/^@[A-Za-z0-9_]{1,15}$/.test(text)) {
        handle = text;
        break;
      }
    }

    // 2. Fallback: derive @handle from profile link href="/username"
    const links = userNameEl.querySelectorAll('a[href]');
    if (!handle) {
      for (let i = 0; i < links.length; i += 1) {
        const href = links[i].getAttribute('href');
        const fromHref = extractHandleFromHref(href);
        if (fromHref) {
          handle = fromHref;
          break;
        }
      }
    }

    // 3. Extract Display Name from the first direct element child (X puts Display Name
    //    in the first child div and @handle + · + timestamp in the second child div)
    const directElements = [];
    const childNodes = userNameEl.childNodes || [];
    for (let i = 0; i < childNodes.length; i += 1) {
      if (childNodes[i] && childNodes[i].nodeType === 1) {
        directElements.push(childNodes[i]);
      }
    }

    if (directElements.length > 0) {
      const firstBlockText = cleanText(extractVisibleText(directElements[0]));
      if (firstBlockText && !firstBlockText.startsWith('@')) {
        displayName = firstBlockText;
      }
    }

    // 4. Fallback: first profile link whose visible text is not @handle
    if (!displayName) {
      for (let i = 0; i < links.length; i += 1) {
        const href = links[i].getAttribute('href') || '';
        if (href.includes('/status/')) continue;
        const text = cleanText(extractVisibleText(links[i]));
        if (text && !text.startsWith('@') && text !== '·') {
          displayName = text;
          break;
        }
      }
    }

    return { displayName, handle };
  }

  /** Photos, videos and the post composer open over the current view, which stays on the page. */
  function isOverlayPath(pathname) {
    return /\/status\/\d+\/(?:photo|video)\/\d+$|^\/compose\/./.test(pathname);
  }

  /**
   * Derive a canonical status path (e.g. "/alice/status/123456") from a tweet article.
   * @param {Element} articleEl
   * @returns {string}
   */
  function extractCanonicalStatusKey(articleEl) {
    if (!articleEl || typeof articleEl.querySelectorAll !== 'function') return '';
    const statusLinks = articleEl.querySelectorAll('a[href*="/status/"]');
    for (let i = 0; i < statusLinks.length; i += 1) {
      const href = statusLinks[i].getAttribute('href') || '';
      const match = href.match(/\/([A-Za-z0-9_]{1,15})\/status\/(\d+)/);
      if (match) {
        return `/${match[1].toLowerCase()}/status/${match[2]}`;
      }
    }
    return '';
  }

  /**
   * Extract all author identities, tweet texts (primary + quoted), canonical post key,
   * and a content fingerprint from an X `article[data-testid="tweet"]` element.
   * @param {Element | null} articleEl
   * @returns {{ texts: string[], authors: Array<{ displayName: string, handle: string }>, postKey: string, fingerprint: string }}
   */
  function extractPostData(articleEl) {
    if (!articleEl || typeof articleEl.querySelectorAll !== 'function') {
      return { texts: [], authors: [], postKey: '', fingerprint: '' };
    }

    const textNodes = articleEl.querySelectorAll('[data-testid="tweetText"]');
    const texts = [];
    for (let i = 0; i < textNodes.length; i += 1) {
      const value = cleanText(extractVisibleText(textNodes[i]));
      if (value) texts.push(value);
    }

    const userNameNodes = articleEl.querySelectorAll('[data-testid="User-Name"]');
    const authors = [];
    for (let i = 0; i < userNameNodes.length; i += 1) {
      const parsed = parseUserNameElement(userNameNodes[i]);
      if (parsed.displayName || parsed.handle) {
        authors.push(parsed);
      }
    }

    const authorSig = authors.map((a) => `${a.displayName}|${a.handle}`).join('||');
    const textSig = texts.join('||');
    const fingerprint = `${authorSig}###${textSig}`;
    const postKey = extractCanonicalStatusKey(articleEl) || `fallback:${fingerprint.slice(0, 160)}`;

    return {
      texts,
      authors,
      postKey,
      fingerprint,
    };
  }

  root.XSM_DOM_EXTRACTOR = Object.freeze({
    extractVisibleText,
    parseUserNameElement,
    isOverlayPath,
    extractCanonicalStatusKey,
    extractPostData,
  });
})(globalThis);
