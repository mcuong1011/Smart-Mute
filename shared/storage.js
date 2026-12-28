/*
 * Reads and writes all lists for the popup, the options page and the service worker.
 *
 * - X rules and their stats: chrome.storage.local, one `xsm_state` item (10 MB area).
 * - Tag blacklist, tag whitelist and their switch: chrome.storage.sync, so they follow
 *   the browser profile.
 * - Blurred post total: chrome.storage.local.
 */
(function (root) {
  'use strict';

  const C = root.XSM_CONSTANTS;
  const Rules = root.XSM_RULES_STORE;
  const Tags = root.SMART_MUTE_TAGS;

  const BLURRED_KEY = 'tags_total_hidden';

  // Extension pages and the service worker share an origin, so this lock keeps a stats
  // update from overwriting a list edit made at the same moment.
  const locked = (name, run) => navigator.locks.request(`smart-mute-${name}`, run);

  const toCount = (n) => (Number.isFinite(n) && n > 0 ? Math.floor(n) : 0);

  async function load() {
    const [local, sync] = await Promise.all([
      chrome.storage.local.get([C.STORAGE_KEY, BLURRED_KEY]),
      chrome.storage.sync.get(null),
    ]);
    return {
      x: Rules.normalizeState(local[C.STORAGE_KEY]),
      tags: {
        enabled: sync.enabled !== false,
        blacklist: Tags.readList(sync, 'blacklist'),
        whitelist: Tags.readList(sync, 'whitelist'),
        totalHidden: toCount(local[BLURRED_KEY]),
      },
    };
  }

  /** @param {(state: object) => object | null} change return null to leave the state as it is */
  function updateX(change) {
    return locked('x', async () => {
      const items = await chrome.storage.local.get(C.STORAGE_KEY);
      const next = change(Rules.normalizeState(items[C.STORAGE_KEY]));
      if (next) await chrome.storage.local.set({ [C.STORAGE_KEY]: Rules.normalizeState(next) });
    });
  }

  /**
   * @param {'blacklist' | 'whitelist'} name
   * @param {(list: string[]) => string[] | null} change return null to leave the list as it is
   */
  function updateTags(name, change) {
    return locked('tags', async () => {
      const items = await chrome.storage.sync.get(null);
      const next = change(Tags.readList(items, name));
      if (next) await chrome.storage.sync.set(Tags.toItems(name, next, items));
    });
  }

  function setEnabled(module, enabled) {
    if (module === 'x') return updateX((state) => ({ ...state, enabled }));
    return chrome.storage.sync.set({ enabled });
  }

  function addBlurred(count) {
    return locked('blurred', async () => {
      const items = await chrome.storage.local.get(BLURRED_KEY);
      await chrome.storage.local.set({ [BLURRED_KEY]: toCount(items[BLURRED_KEY]) + toCount(count) });
    });
  }

  const resetBlurred = () => locked('blurred', () => chrome.storage.local.set({ [BLURRED_KEY]: 0 }));

  root.SMART_MUTE_STORAGE = Object.freeze({ load, updateX, updateTags, setEnabled, addBlurred, resetBlurred });
})(globalThis);
