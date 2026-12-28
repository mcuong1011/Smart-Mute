// Image tags content script
// Scans posts on the page and blurs those with a blacklisted tag, unless a whitelisted tag keeps them clear
// Depends on shared/constants.js, blacklistCore.js and tag-store.js (loaded first via the manifest)

(function () {
  'use strict';

  const {
    createRuntimeState,
    applySettingsToState,
    shouldProcessPosts,
    shouldBlurPost
  } = globalThis.BlackListTagsCore;
  const { isListKey, readList } = globalThis.SMART_MUTE_TAGS;
  const { MESSAGES } = globalThis.XSM_CONSTANTS;

  // Site-specific selectors for different image boards
  const SITE_CONFIGS = {
    'danbooru.donmai.us': {
      postSelector: 'article.post-preview, span.thumb, div.post-preview',
      tagAttribute: 'data-tags',
      tagSource: 'attribute',
      hideTarget: 'self',
      blacklistClass: 'blacklisted-image'
    },
    'e621.net': {
      postSelector: 'article.post-preview, span.thumb',
      tagAttribute: 'data-tags',
      tagSource: 'attribute',
      hideTarget: 'self',
      blacklistClass: 'blacklisted-image'
    },
    'gelbooru.com': {
      postSelector: 'span.thumb, article.thumbnail-preview',
      tagAttribute: 'data-tags',
      tagSource: 'attribute',
      hideTarget: 'self',
      blacklistClass: 'blacklisted-image'
    },
    'rule34.xxx': {
      postSelector: 'span.thumb',
      tagSource: 'title', // rule34.xxx stores tags in the <a> title attribute
      titleSelector: 'a',
      hideTarget: 'self',
      blacklistClass: 'blacklisted-image'
    },
    'safebooru.org': {
      postSelector: 'span.thumb',
      tagSource: 'title', // same as rule34.xxx
      titleSelector: 'a',
      hideTarget: 'self',
      blacklistClass: 'blacklisted-image'
    },
    'konachan.com': {
      postSelector: 'li[id^="p"]',
      tagAttribute: 'data-tags',
      tagSource: 'attribute',
      hideTarget: 'self',
      blacklistClass: 'blacklisted-image'
    },
    'yande.re': {
      postSelector: 'li[id^="p"]',
      tagAttribute: 'data-tags',
      tagSource: 'attribute',
      hideTarget: 'self',
      blacklistClass: 'blacklisted-image'
    }
  };

  // Mutable runtime state — MutationObserver and storage listener must read from this,
  // never close over a snapshot Set from init (that caused stale blacklists after popup edits).
  const runtimeState = createRuntimeState();

  // Posts already added to the lifetime total, so rescans do not count them twice
  const countedPosts = new WeakSet();
  let reportedCount = null;

  // Set to true for debugging
  const DEBUG = false;

  function getSiteConfig() {
    const hostname = window.location.hostname.replace('www.', '');
    for (const [site, config] of Object.entries(SITE_CONFIGS)) {
      if (hostname.includes(site.split('.')[0])) {
        return config;
      }
    }
    return {
      postSelector: 'span.thumb, article.post-preview, div.post-preview',
      tagAttribute: 'data-tags',
      tagSource: 'attribute',
      hideTarget: 'self',
      blacklistClass: 'blacklisted-image'
    };
  }

  function getPostTags(post, config) {
    if (config.tagSource === 'title') {
      const selector = config.titleSelector || 'a';
      const linkElement = post.querySelector(selector);
      if (linkElement) {
        const title = linkElement.getAttribute('title');
        if (title) {
          return title.toLowerCase().trim().split(/\s+/).filter(t => t.length > 0);
        }
      }
    }

    let tags = post.getAttribute(config.tagAttribute);
    if (tags) {
      return tags.toLowerCase().split(/\s+/);
    }

    const tagContainer = post.querySelector('[data-tags]');
    if (tagContainer) {
      tags = tagContainer.getAttribute('data-tags');
      if (tags) {
        return tags.toLowerCase().split(/\s+/);
      }
    }

    const img = post.querySelector('img');
    if (img) {
      const alt = img.getAttribute('alt');
      if (alt) {
        return alt.toLowerCase().trim().split(/\s+/).filter(t => t.length > 0);
      }
    }

    const classes = post.className.split(/\s+/);
    const tagClasses = classes.filter(c => c.startsWith('tag-'));
    if (tagClasses.length > 0) {
      return tagClasses.map(c => c.replace('tag-', '').toLowerCase());
    }

    return [];
  }

  function getHideTarget(post, config) {
    return post;
  }

  function clearBlacklistFromPost(post, config) {
    post.classList.remove(config.blacklistClass);
    post.classList.remove('blacklist-tags-hidden');
    post.removeAttribute('data-blt-processed');
  }

  function clearAllBlacklisted(config) {
    // Clear via processed posts so hideTarget:parent resolves correctly
    // (class may live on the parent, not the matched post).
    document.querySelectorAll('[data-blt-processed="true"]').forEach(el => {
      clearBlacklistFromPost(el, config);
    });
    // Sweep leftover visual classes from older versions / edge cases
    document.querySelectorAll('.blacklist-tags-hidden, .' + config.blacklistClass).forEach(el => {
      el.classList.remove(config.blacklistClass);
      el.classList.remove('blacklist-tags-hidden');
    });
  }

  function applyListsToPost(post, config) {
    if (shouldBlurPost(runtimeState, getPostTags(post, config))) {
      post.classList.add(config.blacklistClass);
      post.classList.add('blacklist-tags-hidden');
    } else {
      post.classList.remove(config.blacklistClass);
      post.classList.remove('blacklist-tags-hidden');
    }
  }

  function sendToExtension(message) {
    // Fails once the extension was reloaded and this page still runs the old script
    try {
      chrome.runtime.sendMessage(message).catch(() => {});
    } catch {
      // Extension context invalidated
    }
  }

  function blurredPosts() {
    return document.querySelectorAll('.blacklist-tags-hidden');
  }

  // Keep the toolbar badge and the lifetime total in step with the page
  function reportCounts(options) {
    const posts = blurredPosts();
    let fresh = 0;
    posts.forEach(post => {
      if (countedPosts.has(post)) return;
      countedPosts.add(post);
      fresh++;
    });
    if (fresh > 0) {
      sendToExtension({ type: MESSAGES.INCREMENT_BLURRED, count: fresh });
    }
    if (posts.length !== reportedCount || (options && options.force)) {
      reportedCount = posts.length;
      sendToExtension({ type: MESSAGES.TAB_STATS_UPDATE, count: posts.length, enabled: runtimeState.enabled });
    }
  }

  function processAllPosts(config, options) {
    options = options || {};
    if (!shouldProcessPosts(runtimeState)) {
      return 0;
    }

    const selector = options.force
      ? `:is(${config.postSelector})`
      : `:is(${config.postSelector}):not([data-blt-processed="true"])`;
    const posts = document.querySelectorAll(selector);
    let hiddenCount = 0;

    if (posts.length === 0) return 0;

    posts.forEach(post => {
      post.setAttribute('data-blt-processed', 'true');
      applyListsToPost(post, config);
      if (post.classList.contains(config.blacklistClass)) {
        hiddenCount++;
      }
    });

    reportCounts();

    if (DEBUG && posts.length > 0) {
      console.log(`[Smart Mute] Processed ${posts.length} posts, hidden ${hiddenCount}`);
    }
    return hiddenCount;
  }

  function reprocessAllPosts(config) {
    document.querySelectorAll('[data-blt-processed="true"]').forEach(el => {
      el.removeAttribute('data-blt-processed');
    });

    if (!shouldProcessPosts(runtimeState)) {
      clearAllBlacklisted(config);
      reportCounts();
      return;
    }

    processAllPosts(config, { force: true });
  }

  async function init() {
    try {
      const config = getSiteConfig();

      const loadSettings = async () => {
        const items = await chrome.storage.sync.get(null);
        applySettingsToState(runtimeState, {
          enabled: items.enabled,
          blacklist: readList(items, 'blacklist'),
          whitelist: readList(items, 'whitelist')
        });
      };
      await loadSettings();

      if (DEBUG) {
        console.log('[Smart Mute] Site config:', config);
        console.log('[Smart Mute] Current hostname:', window.location.hostname);
        console.log('[Smart Mute] Loaded blacklist:', [...runtimeState.blacklistSet]);
        console.log('[Smart Mute] Loaded whitelist:', [...runtimeState.whitelistSet]);
        console.log('[Smart Mute] Active:', shouldProcessPosts(runtimeState));
      }

      // Always process once (no-op when inactive) and always register listeners.
      // Previously, an empty blacklist returned early and never attached storage.onChanged,
      // so adding tags in the popup did nothing until a full page refresh.
      processAllPosts(config);

      let debounceTimer = null;
      const observer = new MutationObserver((mutations) => {
        if (!shouldProcessPosts(runtimeState)) return;

        let shouldProcess = false;
        for (const mutation of mutations) {
          if (mutation.addedNodes.length > 0) {
            shouldProcess = true;
            break;
          }
        }

        if (shouldProcess) {
          if (debounceTimer) {
            cancelAnimationFrame(debounceTimer);
          }
          debounceTimer = requestAnimationFrame(() => {
            // Reads runtimeState — never a closed-over snapshot
            processAllPosts(config);
          });
        }
      });

      observer.observe(document.body, {
        childList: true,
        subtree: true
      });

      chrome.storage.onChanged.addListener((changes, namespace) => {
        if (namespace !== 'sync') return;
        if (!changes.enabled && !Object.keys(changes).some(isListKey)) return;

        loadSettings().then(() => reprocessAllPosts(config));
      });

      chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
        if (message && message.type === MESSAGES.GET_TAB_STATS) {
          sendResponse({ count: blurredPosts().length, enabled: runtimeState.enabled });
        }
      });

      // The browser clears the badge on navigation, and a page restored by Back does not run init again
      window.addEventListener('pageshow', (event) => {
        if (event.persisted) reportCounts({ force: true });
      });

    } catch (error) {
      console.error('[Smart Mute] Error:', error);
    }
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
