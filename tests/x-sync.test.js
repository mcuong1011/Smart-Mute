import { afterEach, test, vi } from 'vitest';
import assert from 'node:assert/strict';

import '../x/dom-extractor.js';
import '../x/x-sync.js';

const syncApi = globalThis.XSM_SYNC;

function textNode(value) {
  return { nodeType: 3, nodeValue: value, childNodes: [] };
}

function el(tag, attrs = {}, children = []) {
  const node = {
    nodeType: 1,
    tagName: tag.toUpperCase(),
    attrs,
    childNodes: children.map((c) => (typeof c === 'string' ? textNode(c) : c)),
    getAttribute(name) {
      return Object.prototype.hasOwnProperty.call(attrs, name) ? attrs[name] : null;
    },
    querySelector(selector) {
      return this.querySelectorAll(selector)[0] || null;
    },
    querySelectorAll(selector) {
      const results = [];
      const selectors = selector.split(',').map((s) => s.trim());

      function matchesOne(target, sel) {
        if (sel === 'section[aria-labelledby="detail-header"]') {
          return (
            target.tagName === 'SECTION' &&
            target.getAttribute('aria-labelledby') === 'detail-header'
          );
        }
        if (sel === 'main') return target.tagName === 'MAIN';
        if (sel === 'div[role="link"]') {
          return target.tagName === 'DIV' && target.getAttribute('role') === 'link';
        }
        if (sel === 'a[href*="/settings/muted_keywords/"]') {
          return (
            target.tagName === 'A' &&
            (target.getAttribute('href') || '').includes('/settings/muted_keywords/')
          );
        }
        if (sel === 'a[href*="/settings/edit_muted_keyword/"]') {
          return (
            target.tagName === 'A' &&
            (target.getAttribute('href') || '').includes('/settings/edit_muted_keyword/')
          );
        }
        if (sel === '[dir="ltr"]') return target.getAttribute('dir') === 'ltr';
        if (sel === '[dir="auto"]') return target.getAttribute('dir') === 'auto';
        if (sel === 'span') return target.tagName === 'SPAN';
        return false;
      }

      function walk(current) {
        for (const child of current.childNodes) {
          if (child.nodeType === 1) {
            if (selectors.some((s) => matchesOne(child, s))) {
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

test('collectKeywordsFromRoot extracts muted words from live X div[role="link"] rows without Forever suffix or non-keyword links', () => {
  assert.ok(syncApi && typeof syncApi.collectKeywordsFromRoot === 'function');

  // Reproduces the exact DOM observed on https://x.com/settings/muted_keywords in Brave
  const doc = el('main', {}, [
    el('section', { 'aria-labelledby': 'detail-header' }, [
      el('button', { 'data-testid': 'app-bar-back', 'aria-label': 'Back' }, []),
      el('a', { href: '/settings/add_muted_keyword', role: 'link', 'aria-label': 'Add muted word or phrase' }, []),
      el('a', { href: 'https://help.x.com/using-twitter/advanced-twitter-mute-options', role: 'link' }, ['Learn more']),

      el('div', {}, [
        el('div', { role: 'link' }, [
          el('div', { dir: 'auto' }, [
            el('div', { dir: 'ltr' }, [el('span', {}, ['Tim Sweeney'])]),
            el('div', { dir: 'ltr' }, [el('span', {}, ['Forever'])]),
          ]),
        ]),
        el('button', { role: 'button', 'aria-label': 'Unmute' }, []),
      ]),

      el('div', {}, [
        el('div', { role: 'link' }, [
          el('div', { dir: 'ltr' }, [el('span', {}, ['NVIDIA AI'])]),
          el('div', { dir: 'ltr' }, [el('span', {}, ['Forever'])]),
        ]),
        el('button', { role: 'button', 'aria-label': 'Unmute' }, []),
      ]),

      el('div', {}, [
        el('div', { role: 'link' }, [
          el('div', { dir: 'ltr' }, [el('span', {}, ['DLSS ']), el('img', { alt: '🔥' }), el('span', {}, [' AI'])]),
          el('div', { dir: 'ltr' }, [el('span', {}, ['30 days'])]),
        ]),
        el('button', { role: 'button', 'aria-label': 'Unmute' }, []),
      ]),
    ]),
  ]);

  const collected = new Map();
  const added = syncApi.collectKeywordsFromRoot(doc, collected);

  assert.equal(added, 3);
  assert.deepEqual(Array.from(collected.values()), ['Tim Sweeney', 'NVIDIA AI', 'DLSS 🔥 AI']);
});

test('collectKeywordsFromRoot still supports legacy anchor muted_keywords links', () => {
  assert.ok(syncApi && typeof syncApi.collectKeywordsFromRoot === 'function');

  const doc = el('main', {}, [
    el('section', { 'aria-labelledby': 'detail-header' }, [
      el('a', { href: '/settings/muted_keywords/abc123' }, [
        el('div', { dir: 'ltr' }, [el('span', {}, ['Legacy Word'])]),
        el('div', { dir: 'ltr' }, [el('span', {}, ['Forever'])]),
      ]),
    ]),
  ]);

  const collected = new Map();
  syncApi.collectKeywordsFromRoot(doc, collected);
  assert.deepEqual(Array.from(collected.values()), ['Legacy Word']);
});

function openMutedWordsPage(scope = null) {
  vi.stubGlobal('location', { pathname: '/settings/muted_keywords' });
  vi.stubGlobal('document', {
    querySelector: (selector) => (selector === 'main' ? scope : null),
    querySelectorAll: () => [],
  });
}

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

test('scrapeMutedKeywords fails when the list never shows up, so a replace sync cannot delete rules', async () => {
  vi.useFakeTimers();
  openMutedWordsPage();

  const pending = syncApi.scrapeMutedKeywords();
  await vi.advanceTimersByTimeAsync(13000);

  assert.deepEqual(await pending, {
    ok: false,
    error: 'No muted words showed up on X, so nothing was changed.',
    keywords: [],
  });
});

test('scrapeMutedKeywords accepts an empty list when X says it is empty', async () => {
  openMutedWordsPage({
    querySelector: (selector) => (selector.includes('emptyState') ? {} : null),
    querySelectorAll: () => [],
  });

  assert.deepEqual(await syncApi.scrapeMutedKeywords(), { ok: true, keywords: [] });
});
