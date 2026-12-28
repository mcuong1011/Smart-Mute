/*
 * Helpers for the two tag lists, `blacklist` and `whitelist`: how a list is split over
 * chrome.storage.sync, and how typed or imported text becomes tags. Pure functions,
 * no chrome APIs.
 *
 * One sync item holds at most 8,192 bytes, so a list is spread over `blacklist`,
 * `blacklist_1`, `blacklist_2`, ... The first key is the one BlackList Tags always
 * used, so lists saved before the merge load without a migration.
 */
(function (root) {
  'use strict';

  const { normalizeTag } = root.BlackListTagsCore;

  const ITEM_LIMIT = 8000;

  /** Name of the list a sync key belongs to, or null for any other key. */
  const listOf = (key) => /^(blacklist|whitelist)(_\d+)?$/.exec(key)?.[1] ?? null;
  const isListKey = (key) => listOf(key) !== null;
  const clean = (tags) => [...new Set(tags.map(normalizeTag).filter(Boolean))].sort();

  // Chrome counts the key plus the JSON value, and writes "<" as \u003C in that JSON
  function itemBytes(key, value) {
    return new TextEncoder().encode(key + JSON.stringify(value).replaceAll('<', '\\u003C')).length;
  }

  /** @param {'blacklist' | 'whitelist'} name */
  function readList(items, name) {
    const parts = Object.keys(items || {})
      .filter((key) => listOf(key) === name && Array.isArray(items[key]))
      .map((key) => items[key]);
    return clean(parts.flat());
  }

  /**
   * Build the sync items for a list. Items in `current` that the new list no longer
   * needs are emptied in the same write, so no reader ever sees a half-saved list.
   * @param {'blacklist' | 'whitelist'} name
   */
  function toItems(name, tags, current = {}) {
    const keyAt = (i) => (i === 0 ? name : `${name}_${i}`);
    const parts = [[]];
    let bytes = itemBytes(keyAt(0), []);

    for (const tag of clean(tags)) {
      const tagBytes = itemBytes('', tag) + 1; // the comma between entries
      if (bytes + tagBytes > ITEM_LIMIT && parts.at(-1).length > 0) {
        bytes = itemBytes(keyAt(parts.length), []);
        parts.push([]);
      }
      parts.at(-1).push(tag);
      bytes += tagBytes;
    }

    const items = Object.fromEntries(parts.map((part, i) => [keyAt(i), part]));
    for (const key of Object.keys(current)) {
      if (listOf(key) === name && !(key in items)) items[key] = [];
    }
    return items;
  }

  /** Split typed or imported text. A comma followed by "_" belongs to the tag itself. */
  function parseTags(text) {
    return [...new Set(String(text).split(/\r?\n|,(?!_)/).map(normalizeTag).filter(Boolean))];
  }

  function addTags(list, tags) {
    const have = new Set(list);
    const names = clean(tags);
    const fresh = names.filter((tag) => !have.has(tag));
    return { list: [...list, ...fresh].sort(), added: fresh.length, skipped: names.length - fresh.length };
  }

  root.SMART_MUTE_TAGS = Object.freeze({ ITEM_LIMIT, isListKey, itemBytes, readList, toItems, parseTags, addTags });
})(globalThis);
