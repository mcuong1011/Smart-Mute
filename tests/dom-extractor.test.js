import { test } from 'vitest';
import assert from 'node:assert/strict';

import '../x/dom-extractor.js';

const { extractVisibleText, parseUserNameElement, extractPostData } = globalThis.XSM_DOM_EXTRACTOR;

/**
 * Minimal DOM element stub matching the subset of DOM APIs used by dom-extractor.
 */
function textNode(value) {
  return { nodeType: 3, nodeValue: value, childNodes: [] };
}

function el(tag, attrs = {}, children = []) {
  const normalizedTag = tag.toUpperCase();
  const node = {
    nodeType: 1,
    tagName: normalizedTag,
    attrs,
    childNodes: children.map((c) => (typeof c === 'string' ? textNode(c) : c)),
    getAttribute(name) {
      return Object.prototype.hasOwnProperty.call(attrs, name) ? attrs[name] : null;
    },
    querySelectorAll(selector) {
      const results = [];
      const matchers = selector.split(',').map((s) => s.trim());

      function matches(target, sel) {
        if (sel === '[data-testid="tweetText"]') {
          return target.getAttribute('data-testid') === 'tweetText';
        }
        if (sel === '[data-testid="User-Name"]') {
          return target.getAttribute('data-testid') === 'User-Name';
        }
        if (sel === 'a[href*="/status/"]') {
          const href = target.getAttribute('href') || '';
          return target.tagName === 'A' && href.includes('/status/');
        }
        if (sel === 'a[href]') {
          return target.tagName === 'A' && target.getAttribute('href') !== null;
        }
        if (sel === 'span') {
          return target.tagName === 'SPAN';
        }
        return false;
      }

      function walk(current) {
        for (const child of current.childNodes) {
          if (child.nodeType === 1) {
            if (matchers.some((m) => matches(child, m))) {
              results.push(child);
            }
            walk(child);
          }
        }
      }

      walk(node);
      return results;
    },
  };
  return node;
}

test('extractVisibleText preserves text nodes and Twemoji <img alt> characters', () => {
  const container = el('div', {}, [
    el('span', {}, ['Hot ']),
    el('img', { alt: '🔥', src: 'https://abs-0.twimg.com/emoji/v2/svg/1f525.svg' }),
    el('span', {}, [' News ']),
    el('img', { alt: '🇺🇸' }),
    el('svg', {}, [el('path', {})]),
  ]);

  assert.equal(extractVisibleText(container), 'Hot 🔥 News 🇺🇸');
});

test('parseUserNameElement extracts Display Name (with emoji) and @handle without timestamp', () => {
  const userNameEl = el('div', { 'data-testid': 'User-Name' }, [
    el('div', {}, [
      el('a', { href: '/crypto_king' }, [
        el('span', {}, ['Crypto ', el('img', { alt: '💎' }), ' King']),
      ]),
    ]),
    el('div', {}, [
      el('a', { href: '/crypto_king' }, [el('span', {}, ['@crypto_king'])]),
      el('span', {}, ['·']),
      el('a', { href: '/crypto_king/status/123456' }, [el('time', {}, ['2h'])]),
    ]),
  ]);

  const author = parseUserNameElement(userNameEl);
  assert.equal(author.displayName, 'Crypto 💎 King');
  assert.equal(author.handle, '@crypto_king');
});

test('parseUserNameElement handles compact quote-tweet headers without anchor tags', () => {
  const quoteUserNameEl = el('div', { 'data-testid': 'User-Name' }, [
    el('div', {}, [el('span', {}, ['Spam ★ News'])]),
    el('div', {}, [
      el('span', {}, ['@spam_news']),
      el('span', {}, ['·']),
      el('span', {}, ['5h']),
    ]),
  ]);

  const author = parseUserNameElement(quoteUserNameEl);
  assert.equal(author.displayName, 'Spam ★ News');
  assert.equal(author.handle, '@spam_news');
});

test('extractPostData captures primary and quoted tweet authors/texts, ignores UI chrome, and extracts status key', () => {
  const article = el('article', { 'data-testid': 'tweet' }, [
    el('div', { 'data-testid': 'socialContext' }, ['Reposted']),
    el('div', { 'data-testid': 'User-Name' }, [
      el('div', {}, [el('a', { href: '/alice' }, [el('span', {}, ['Alice'])])]),
      el('div', {}, [
        el('a', { href: '/alice' }, [el('span', {}, ['@alice'])]),
        el('a', { href: '/alice/status/9988776655/photo/1' }, [el('time', {}, ['1h'])]),
      ]),
    ]),
    el('div', { 'data-testid': 'tweetText' }, [
      el('span', {}, ['Check this out ']),
      el('img', { alt: '👀' }),
    ]),
    // Quoted tweet nested inside the same article
    el('div', { role: 'link' }, [
      el('div', { 'data-testid': 'User-Name' }, [
        el('div', {}, [el('span', {}, ['Scam Bot ', el('img', { alt: '🚀' })])]),
        el('div', {}, [el('span', {}, ['@scambot'])]),
      ]),
      el('div', { 'data-testid': 'tweetText' }, [
        el('span', {}, ['Free airdrop right now!']),
      ]),
    ]),
    el('div', { role: 'group' }, [el('span', {}, ['Show more'])]),
  ]);

  const post = extractPostData(article);
  assert.equal(post.postKey, '/alice/status/9988776655');
  assert.deepEqual(post.texts, ['Check this out 👀', 'Free airdrop right now!']);
  assert.deepEqual(post.authors, [
    { displayName: 'Alice', handle: '@alice' },
    { displayName: 'Scam Bot 🚀', handle: '@scambot' },
  ]);
  assert.ok(typeof post.fingerprint === 'string' && post.fingerprint.length > 0);
  // Chrome text like "Reposted" and "Show more" must NOT leak into texts
  assert.equal(post.texts.some((t) => t.includes('Reposted') || t.includes('Show more')), false);
});

test('isOverlayPath recognises views that open over the timeline', () => {
  const { isOverlayPath } = globalThis.XSM_DOM_EXTRACTOR;

  for (const path of ['/ann/status/12/photo/1', '/ann/status/12/video/2', '/compose/post']) {
    assert.equal(isOverlayPath(path), true, path);
  }
  for (const path of ['/home', '/ann', '/ann/status/12', '/ann/photo', '/compose']) {
    assert.equal(isOverlayPath(path), false, path);
  }
});
