// Pure blacklist helpers — no DOM/chrome APIs.
// Loaded as a classic script before content-script.js (content scripts cannot use ES imports).
// Also importable as a side-effect in Vitest via globalThis.BlackListTagsCore.

(function (global) {
  'use strict';

  // Tags copied out of page source can carry these, but the sites' own tags never do
  const ENTITIES = { '&#039;': "'", '&#39;': "'", '&quot;': '"', '&amp;': '&' };

  function normalizeTag(tag) {
    if (typeof tag !== 'string') return '';
    return tag
      .toLowerCase()
      .replace(/&(?:#0?39|quot|amp);/g, (entity) => ENTITIES[entity])
      .trim()
      .replace(/\s+/g, '_');
  }

  function buildBlacklistSet(tags) {
    const set = new Set();
    for (const tag of tags || []) {
      const normalized = normalizeTag(tag);
      if (normalized) set.add(normalized);
    }
    return set;
  }

  function hasBlacklistedTag(postTags, blacklistSet) {
    if (!blacklistSet || blacklistSet.size === 0) return false;
    // Normalize both sides the same way (spaces → underscores) so title/alt
    // paths match underscore-form blacklist entries from the popup.
    return postTags.some((tag) => blacklistSet.has(normalizeTag(String(tag))));
  }

  /**
   * Mutable runtime state shared by initial scan, MutationObserver, and storage listener.
   * Observers must read from this object — never close over a snapshot Set.
   */
  function createRuntimeState(initial) {
    initial = initial || {};
    return {
      enabled: initial.enabled !== false,
      blacklistSet: buildBlacklistSet(initial.blacklist || []),
      whitelistSet: buildBlacklistSet(initial.whitelist || [])
    };
  }

  /**
   * Apply storage settings into runtime state.
   * Returns whether the content script should actively process posts.
   */
  function applySettingsToState(state, settings) {
    settings = settings || {};
    state.enabled = settings.enabled !== false;
    state.blacklistSet = buildBlacklistSet(settings.blacklist || []);
    state.whitelistSet = buildBlacklistSet(settings.whitelist || []);
    return shouldProcessPosts(state);
  }

  function shouldProcessPosts(state) {
    return Boolean(state && state.enabled) && state.blacklistSet instanceof Set && state.blacklistSet.size > 0;
  }

  /** One whitelisted tag keeps a post clear, however many blacklisted tags it has. */
  function shouldBlurPost(state, postTags) {
    return hasBlacklistedTag(postTags, state.blacklistSet) && !hasBlacklistedTag(postTags, state.whitelistSet);
  }

  global.BlackListTagsCore = {
    normalizeTag,
    buildBlacklistSet,
    hasBlacklistedTag,
    createRuntimeState,
    applySettingsToState,
    shouldProcessPosts,
    shouldBlurPost
  };
})(typeof globalThis !== 'undefined' ? globalThis : self);
