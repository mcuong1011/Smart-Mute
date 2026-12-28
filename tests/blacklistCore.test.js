import { describe, expect, it } from 'vitest';
import '../tags/blacklistCore.js';

const {
  normalizeTag,
  buildBlacklistSet,
  hasBlacklistedTag,
  createRuntimeState,
  applySettingsToState,
  shouldProcessPosts,
  shouldBlurPost
} = globalThis.BlackListTagsCore;

describe('normalizeTag', () => {
  it('lowercases, trims, and replaces spaces with underscores', () => {
    expect(normalizeTag('  Blue Eyes ')).toBe('blue_eyes');
    expect(normalizeTag('AI_generated')).toBe('ai_generated');
  });

  it('returns empty string for non-strings', () => {
    expect(normalizeTag(null)).toBe('');
    expect(normalizeTag(undefined)).toBe('');
  });
});

describe('hasBlacklistedTag', () => {
  it('matches any overlapping tag with O(1) set lookup', () => {
    const set = buildBlacklistSet(['ai_generated', 'futanari']);
    expect(hasBlacklistedTag(['1girl', 'ai_generated', 'solo'], set)).toBe(true);
    expect(hasBlacklistedTag(['1girl', 'solo'], set)).toBe(false);
  });

  it('returns false for empty blacklist', () => {
    expect(hasBlacklistedTag(['ai_generated'], buildBlacklistSet([]))).toBe(false);
  });

  it('normalizes post tags the same way as blacklist entries (spaces → underscores)', () => {
    const set = buildBlacklistSet(['blue_eyes', 'ai_generated']);
    // Title/alt paths can yield space-separated tokens that still need underscore form
    expect(hasBlacklistedTag(['Blue Eyes'], set)).toBe(true);
    expect(hasBlacklistedTag(['  AI Generated  '], set)).toBe(true);
    expect(hasBlacklistedTag(['green eyes'], set)).toBe(false);
  });
});

describe('shouldBlurPost', () => {
  const settings = { enabled: true, blacklist: ['comic', 'sketch'], whitelist: ['favourite_artist'] };

  it('blurs a post with a blacklisted tag', () => {
    expect(shouldBlurPost(createRuntimeState(settings), ['1girl', 'comic'])).toBe(true);
  });

  it('keeps a post clear when it also has a whitelisted tag', () => {
    expect(shouldBlurPost(createRuntimeState(settings), ['comic', 'sketch', 'favourite_artist'])).toBe(false);
  });

  it('matches the whole whitelisted tag, not a part of it', () => {
    expect(shouldBlurPost(createRuntimeState(settings), ['comic', 'favourite_artist_2'])).toBe(true);
  });

  it('lets the whitelist win when a tag is in both lists', () => {
    const state = createRuntimeState({ blacklist: ['comic'], whitelist: ['Comic'] });
    expect(shouldBlurPost(state, ['comic'])).toBe(false);
  });

  it('follows whitelist changes made after the page loaded', () => {
    const state = createRuntimeState(settings);
    applySettingsToState(state, { ...settings, whitelist: [] });
    expect(shouldBlurPost(state, ['comic', 'favourite_artist'])).toBe(true);
    applySettingsToState(state, { ...settings, whitelist: ['1girl'] });
    expect(shouldBlurPost(state, ['comic', '1girl'])).toBe(false);
  });

  it('has nothing to do when only the whitelist has tags', () => {
    expect(shouldProcessPosts(createRuntimeState({ blacklist: [], whitelist: ['comic'] }))).toBe(false);
  });
});

describe('runtime state — regression for stale observer / empty-init bugs', () => {
  it('starts inactive when blacklist is empty (fresh install)', () => {
    const state = createRuntimeState({ enabled: true, blacklist: [] });
    expect(shouldProcessPosts(state)).toBe(false);
  });

  it('becomes active after tags are added without re-init (empty→nonempty)', () => {
    // BUG: old content-script returned early when blacklist was empty,
    // so storage.onChanged was never registered and popup adds did nothing until refresh.
    const state = createRuntimeState({ enabled: true, blacklist: [] });
    expect(shouldProcessPosts(state)).toBe(false);

    const active = applySettingsToState(state, {
      enabled: true,
      blacklist: ['ai_generated']
    });

    expect(active).toBe(true);
    expect(hasBlacklistedTag(['1girl', 'ai_generated'], state.blacklistSet)).toBe(true);
  });

  it('MutationObserver must see updated set after storage change (no stale closure)', () => {
    // BUG: observer closed over const blacklistSet from init; storage listener
    // built a new Set for one reprocess but never updated the observer reference.
    const state = createRuntimeState({
      enabled: true,
      blacklist: ['old_tag']
    });

    // Simulate observer reading current state (correct pattern)
    const observerRead = () => state.blacklistSet;

    expect(hasBlacklistedTag(['old_tag'], observerRead())).toBe(true);
    expect(hasBlacklistedTag(['new_tag'], observerRead())).toBe(false);

    applySettingsToState(state, {
      enabled: true,
      blacklist: ['new_tag']
    });

    // After settings change, observer must use the new set — not the init snapshot
    expect(hasBlacklistedTag(['old_tag'], observerRead())).toBe(false);
    expect(hasBlacklistedTag(['new_tag'], observerRead())).toBe(true);
  });

  it('disabling stops processing even if blacklist is non-empty', () => {
    const state = createRuntimeState({
      enabled: true,
      blacklist: ['ai_generated']
    });
    expect(shouldProcessPosts(state)).toBe(true);

    applySettingsToState(state, {
      enabled: false,
      blacklist: ['ai_generated']
    });

    expect(shouldProcessPosts(state)).toBe(false);
    // Matching helper still works on the set, but shouldProcessPosts gates the observer
    expect(hasBlacklistedTag(['ai_generated'], state.blacklistSet)).toBe(true);
  });

  it('clearing all tags deactivates processing', () => {
    const state = createRuntimeState({
      enabled: true,
      blacklist: ['ai_generated']
    });

    applySettingsToState(state, { enabled: true, blacklist: [] });
    expect(shouldProcessPosts(state)).toBe(false);
  });
});
