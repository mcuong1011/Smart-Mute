/*
 * Shared constants, defaults, enums, and message identifiers for Smart Mute.
 * Uses the globalThis IIFE pattern so the file runs identically in MV3 content
 * scripts, service worker importScripts, popup/options pages, and Node tests.
 */
(function (root) {
  'use strict';

  const STORAGE_KEY = 'xsm_state';
  const SCHEMA_VERSION = 1;

  const TARGETS = Object.freeze({
    BOTH: 'both',
    CONTENT: 'content',
    AUTHOR: 'author',
  });

  const VALID_TARGETS = Object.freeze([TARGETS.BOTH, TARGETS.CONTENT, TARGETS.AUTHOR]);

  const MATCH_TYPES = Object.freeze({
    SUBSTRING: 'substring',
    WHOLE_WORD: 'whole_word',
    REGEX: 'regex',
  });

  const VALID_MATCH_TYPES = Object.freeze([
    MATCH_TYPES.SUBSTRING,
    MATCH_TYPES.WHOLE_WORD,
    MATCH_TYPES.REGEX,
  ]);

  const RULE_SOURCES = Object.freeze({
    MANUAL: 'manual',
    X_SYNC: 'x-sync',
  });

  const SYNC_MODES = Object.freeze({
    MERGE: 'merge',
    REPLACE: 'replace',
  });

  const X_MUTED_KEYWORDS_URL = 'https://x.com/settings/muted_keywords';

  const MESSAGES = Object.freeze({
    TAB_STATS_UPDATE: 'XSM_TAB_STATS_UPDATE',
    GET_TAB_STATS: 'XSM_GET_TAB_STATS',
    START_X_SYNC: 'XSM_START_X_SYNC',
    SCRAPE_X_MUTED_WORDS: 'XSM_SCRAPE_X_MUTED_WORDS',
    X_SYNC_PROGRESS: 'XSM_X_SYNC_PROGRESS',
    INCREMENT_LIFETIME_STATS: 'XSM_INCREMENT_LIFETIME_STATS',
    INCREMENT_BLURRED: 'SMART_MUTE_INCREMENT_BLURRED',
    FORCE_RESCAN: 'XSM_FORCE_RESCAN',
  });

  const DEFAULT_STATE = Object.freeze({
    version: SCHEMA_VERSION,
    enabled: true,
    rules: Object.freeze([]),
    stats: Object.freeze({
      totalHidden: 0,
      byReason: Object.freeze({
        content: 0,
        author: 0,
      }),
    }),
    lastSyncAt: null,
  });

  root.XSM_CONSTANTS = Object.freeze({
    STORAGE_KEY,
    SCHEMA_VERSION,
    TARGETS,
    VALID_TARGETS,
    MATCH_TYPES,
    VALID_MATCH_TYPES,
    RULE_SOURCES,
    SYNC_MODES,
    X_MUTED_KEYWORDS_URL,
    MESSAGES,
    DEFAULT_STATE,
  });
})(globalThis);
