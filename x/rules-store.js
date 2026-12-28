/*
 * Pure immutable rule validation, CRUD, X-sync merging, and JSON/TXT
 * import/export utilities for the X posts list.
 */
(function (root) {
  'use strict';

  const C = root.XSM_CONSTANTS;

  let idCounter = 0;

  function generateRuleId() {
    idCounter += 1;
    const rand = Math.random().toString(36).slice(2, 8);
    return `rule_${Date.now()}_${idCounter}_${rand}`;
  }

  function normalizePattern(pattern) {
    if (typeof pattern !== 'string') return '';
    return pattern.normalize('NFC').trim();
  }

  function buildDedupeKey(rule) {
    const pattern = normalizePattern(rule.pattern);
    const caseSensitive = rule.caseSensitive === true;
    const keyPattern = caseSensitive ? pattern : pattern.toLowerCase();
    const target = C.VALID_TARGETS.includes(rule.target) ? rule.target : C.TARGETS.BOTH;
    const matchType = C.VALID_MATCH_TYPES.includes(rule.matchType)
      ? rule.matchType
      : C.MATCH_TYPES.SUBSTRING;
    return `${keyPattern}\u0000${target}\u0000${matchType}\u0000${caseSensitive ? '1' : '0'}`;
  }

  function normalizeRule(raw) {
    if (!raw || typeof raw !== 'object') return null;
    const pattern = normalizePattern(raw.pattern);
    if (pattern.length === 0) return null;

    const target = C.VALID_TARGETS.includes(raw.target) ? raw.target : C.TARGETS.BOTH;
    const matchType = C.VALID_MATCH_TYPES.includes(raw.matchType)
      ? raw.matchType
      : C.MATCH_TYPES.SUBSTRING;
    const caseSensitive = raw.caseSensitive === true;
    const enabled = raw.enabled !== false;
    const source =
      raw.source === C.RULE_SOURCES.X_SYNC ? C.RULE_SOURCES.X_SYNC : C.RULE_SOURCES.MANUAL;
    const createdAt = Number.isFinite(raw.createdAt) ? raw.createdAt : Date.now();
    const id = typeof raw.id === 'string' && raw.id.trim() ? raw.id.trim() : generateRuleId();

    return {
      id,
      pattern,
      target,
      matchType,
      caseSensitive,
      enabled,
      source,
      createdAt,
    };
  }

  /**
   * Normalize raw storage payload into a complete, valid state object.
   * @param {unknown} raw
   */
  function normalizeState(raw) {
    const state = {
      version: C.SCHEMA_VERSION,
      enabled: C.DEFAULT_STATE.enabled,
      rules: [],
      stats: {
        totalHidden: 0,
        byReason: {
          content: 0,
          author: 0,
        },
      },
      lastSyncAt: null,
    };

    if (!raw || typeof raw !== 'object') return state;

    if (typeof raw.enabled === 'boolean') {
      state.enabled = raw.enabled;
    }

    if (Array.isArray(raw.rules)) {
      const seenIds = new Set();
      for (const item of raw.rules) {
        const normalized = normalizeRule(item);
        if (!normalized) continue;
        if (seenIds.has(normalized.id)) {
          normalized.id = generateRuleId();
        }
        seenIds.add(normalized.id);
        state.rules.push(normalized);
      }
    }

    if (raw.stats && typeof raw.stats === 'object') {
      if (Number.isFinite(raw.stats.totalHidden) && raw.stats.totalHidden >= 0) {
        state.stats.totalHidden = Math.floor(raw.stats.totalHidden);
      }
      if (raw.stats.byReason && typeof raw.stats.byReason === 'object') {
        if (Number.isFinite(raw.stats.byReason.content) && raw.stats.byReason.content >= 0) {
          state.stats.byReason.content = Math.floor(raw.stats.byReason.content);
        }
        if (Number.isFinite(raw.stats.byReason.author) && raw.stats.byReason.author >= 0) {
          state.stats.byReason.author = Math.floor(raw.stats.byReason.author);
        }
      }
    }

    if (Number.isFinite(raw.lastSyncAt) && raw.lastSyncAt > 0) {
      state.lastSyncAt = raw.lastSyncAt;
    }

    return state;
  }

  /**
   * Validate user-provided rule fields before saving.
   * @param {object} input
   * @returns {{ valid: boolean, error?: string, normalized?: object }}
   */
  function validateRuleInput(input) {
    if (!input || typeof input !== 'object') {
      return { valid: false, error: 'Rule input is required.' };
    }

    const pattern = normalizePattern(input.pattern);
    if (pattern.length === 0) {
      return { valid: false, error: 'Pattern cannot be empty.' };
    }

    const target = input.target ?? C.TARGETS.BOTH;
    if (!C.VALID_TARGETS.includes(target)) {
      return { valid: false, error: `Invalid target: ${target}` };
    }

    const matchType = input.matchType ?? C.MATCH_TYPES.SUBSTRING;
    if (!C.VALID_MATCH_TYPES.includes(matchType)) {
      return { valid: false, error: `Invalid match type: ${matchType}` };
    }

    const caseSensitive = input.caseSensitive === true;

    if (matchType === C.MATCH_TYPES.REGEX) {
      try {
        new RegExp(pattern, caseSensitive ? 'u' : 'iu');
      } catch (err) {
        return {
          valid: false,
          error: `Invalid regex pattern: ${err && err.message ? err.message : 'syntax error'}`,
        };
      }
    }

    return {
      valid: true,
      normalized: {
        pattern,
        target,
        matchType,
        caseSensitive,
        enabled: input.enabled !== false,
        source:
          input.source === C.RULE_SOURCES.X_SYNC ? C.RULE_SOURCES.X_SYNC : C.RULE_SOURCES.MANUAL,
      },
    };
  }

  /**
   * Add a single rule immutably with validation and duplicate protection.
   * @param {Array<object>} existingRules
   * @param {object} input
   */
  function addRule(existingRules, input) {
    const rules = Array.isArray(existingRules) ? existingRules : [];
    const check = validateRuleInput(input);
    if (!check.valid) {
      return { ok: false, error: check.error, rules };
    }

    const candidate = {
      id: generateRuleId(),
      ...check.normalized,
      createdAt: Date.now(),
    };

    const candidateKey = buildDedupeKey(candidate);
    if (rules.some((r) => buildDedupeKey(r) === candidateKey)) {
      return { ok: false, error: 'An identical rule already exists.', rules };
    }

    return {
      ok: true,
      rule: candidate,
      rules: [candidate, ...rules],
    };
  }

  /**
   * Update an existing rule by ID immutably.
   * @param {Array<object>} existingRules
   * @param {string} id
   * @param {object} patch
   */
  function updateRule(existingRules, id, patch) {
    const rules = Array.isArray(existingRules) ? existingRules : [];
    const index = rules.findIndex((r) => r.id === id);
    if (index === -1) {
      return { ok: false, error: 'Rule not found.', rules };
    }

    const current = rules[index];
    const mergedInput = {
      pattern: patch.pattern !== undefined ? patch.pattern : current.pattern,
      target: patch.target !== undefined ? patch.target : current.target,
      matchType: patch.matchType !== undefined ? patch.matchType : current.matchType,
      caseSensitive:
        patch.caseSensitive !== undefined ? patch.caseSensitive : current.caseSensitive,
      enabled: patch.enabled !== undefined ? patch.enabled : current.enabled,
      source: current.source,
    };

    const check = validateRuleInput(mergedInput);
    if (!check.valid) {
      return { ok: false, error: check.error, rules };
    }

    const updated = {
      ...current,
      ...check.normalized,
    };

    const updatedKey = buildDedupeKey(updated);
    const hasDuplicate = rules.some((r, i) => i !== index && buildDedupeKey(r) === updatedKey);
    if (hasDuplicate) {
      return { ok: false, error: 'Another identical rule already exists.', rules };
    }

    const nextRules = rules.slice();
    nextRules[index] = updated;
    return { ok: true, rule: updated, rules: nextRules };
  }

  /**
   * Delete a rule by ID immutably.
   * @param {Array<object>} existingRules
   * @param {string} id
   */
  function deleteRule(existingRules, id) {
    const rules = Array.isArray(existingRules) ? existingRules : [];
    return rules.filter((r) => r.id !== id);
  }

  /**
   * Add multiple rules from newline-separated text.
   * @param {Array<object>} existingRules
   * @param {string} rawText
   * @param {object} defaults
   */
  function addBulkRules(existingRules, rawText, defaults = {}) {
    const baseRules = Array.isArray(existingRules) ? existingRules.slice() : [];
    const lines = typeof rawText === 'string' ? rawText.split(/\r?\n/) : [];
    const target = C.VALID_TARGETS.includes(defaults.target) ? defaults.target : C.TARGETS.BOTH;
    const matchType = C.VALID_MATCH_TYPES.includes(defaults.matchType)
      ? defaults.matchType
      : C.MATCH_TYPES.SUBSTRING;
    const caseSensitive = defaults.caseSensitive === true;
    const source =
      defaults.source === C.RULE_SOURCES.X_SYNC ? C.RULE_SOURCES.X_SYNC : C.RULE_SOURCES.MANUAL;

    const existingKeys = new Set(baseRules.map(buildDedupeKey));
    const addedRules = [];
    const errors = [];
    let skipped = 0;

    for (const rawLine of lines) {
      const pattern = normalizePattern(rawLine);
      if (!pattern) continue;

      const check = validateRuleInput({
        pattern,
        target,
        matchType,
        caseSensitive,
        source,
      });

      if (!check.valid) {
        errors.push({ pattern, error: check.error });
        continue;
      }

      const candidate = {
        id: generateRuleId(),
        ...check.normalized,
        createdAt: Date.now(),
      };
      const key = buildDedupeKey(candidate);
      if (existingKeys.has(key)) {
        skipped += 1;
        continue;
      }

      existingKeys.add(key);
      addedRules.push(candidate);
    }

    return {
      rules: [...addedRules, ...baseRules],
      added: addedRules.length,
      skipped,
      errors,
    };
  }

  /**
   * Merge or replace X-synced muted keywords into existing rules.
   * Defaults all X-synced rules to target: "both", matchType: "substring", caseSensitive: false.
   * Manual rules are always preserved in both merge and replace modes.
   * @param {Array<object>} existingRules
   * @param {string[]} rawKeywords
   * @param {'merge' | 'replace'} mode
   */
  function mergeSyncedKeywords(existingRules, rawKeywords, mode = C.SYNC_MODES.MERGE) {
    const currentRules = Array.isArray(existingRules) ? existingRules : [];
    const keywords = Array.isArray(rawKeywords) ? rawKeywords : [];

    // Deduplicate incoming X keywords case-insensitively while preserving first casing
    const uniqueIncoming = [];
    const incomingLowerSet = new Set();
    let skipped = 0;

    for (const kw of keywords) {
      const pattern = normalizePattern(kw);
      if (!pattern) continue;
      const lower = pattern.toLowerCase();
      if (incomingLowerSet.has(lower)) {
        skipped += 1;
        continue;
      }
      incomingLowerSet.add(lower);
      uniqueIncoming.push(pattern);
    }

    let keptRules = currentRules.slice();
    let removed = 0;

    if (mode === C.SYNC_MODES.REPLACE) {
      keptRules = currentRules.filter((rule) => {
        if (rule.source !== C.RULE_SOURCES.X_SYNC) return true;
        const stillPresent = incomingLowerSet.has(normalizePattern(rule.pattern).toLowerCase());
        if (!stillPresent) removed += 1;
        return stillPresent;
      });
    }

    const existingPatternsLower = new Set(
      keptRules.map((rule) => normalizePattern(rule.pattern).toLowerCase())
    );

    const newRules = [];
    for (const pattern of uniqueIncoming) {
      const lower = pattern.toLowerCase();
      if (existingPatternsLower.has(lower)) {
        skipped += 1;
        continue;
      }
      existingPatternsLower.add(lower);
      newRules.push({
        id: generateRuleId(),
        pattern,
        target: C.TARGETS.BOTH,
        matchType: C.MATCH_TYPES.SUBSTRING,
        caseSensitive: false,
        enabled: true,
        source: C.RULE_SOURCES.X_SYNC,
        createdAt: Date.now(),
      });
    }

    return {
      rules: [...newRules, ...keptRules],
      added: newRules.length,
      skipped,
      removed,
      totalFound: uniqueIncoming.length,
    };
  }

  /**
   * Rules without their local ids and dates, ready for the backup file.
   * @param {Array<object>} rules
   * @returns {Array<object>}
   */
  function exportRules(rules) {
    return (Array.isArray(rules) ? rules : []).map((r) => ({
      pattern: r.pattern,
      target: r.target,
      matchType: r.matchType,
      caseSensitive: r.caseSensitive === true,
      enabled: r.enabled !== false,
      source: r.source === C.RULE_SOURCES.X_SYNC ? C.RULE_SOURCES.X_SYNC : C.RULE_SOURCES.MANUAL,
    }));
  }

  /**
   * Import rules from a JSON export string.
   * Accepts:
   * - `{ rules: [...] }` (Smart Mute and X Smart Mute export format)
   * - `{ mutedWords: [...] }` / `{ keywords: [...] }` / `{ words: [...] }`
   * - `[...]` (array of rule objects, plain strings, or a mix of both)
   * @param {Array<object>} existingRules
   * @param {string} jsonString
   */
  function importRulesFromJson(existingRules, jsonString) {
    const baseRules = Array.isArray(existingRules) ? existingRules.slice() : [];
    let parsed;
    try {
      parsed = JSON.parse(jsonString);
    } catch {
      return { ok: false, error: 'Invalid JSON file.', rules: baseRules, added: 0, skipped: 0 };
    }

    let items = null;
    if (Array.isArray(parsed)) {
      items = parsed;
    } else if (parsed && typeof parsed === 'object') {
      if (Array.isArray(parsed.rules)) items = parsed.rules;
      else if (Array.isArray(parsed.mutedWords)) items = parsed.mutedWords;
      else if (Array.isArray(parsed.keywords)) items = parsed.keywords;
      else if (Array.isArray(parsed.words)) items = parsed.words;
    }

    if (!items) {
      return {
        ok: false,
        error:
          'JSON must be an array or an object containing a "rules", "mutedWords", "keywords", or "words" array.',
        rules: baseRules,
        added: 0,
        skipped: 0,
      };
    }

    const existingKeys = new Set(baseRules.map(buildDedupeKey));
    const imported = [];
    let skipped = 0;
    const errors = [];

    for (const rawItem of items) {
      let item = rawItem;
      if (typeof rawItem === 'string') {
        const trimmed = normalizePattern(rawItem);
        if (!trimmed) continue;
        item = {
          pattern: trimmed,
          target: C.TARGETS.BOTH,
          matchType: C.MATCH_TYPES.SUBSTRING,
          caseSensitive: false,
          source: C.RULE_SOURCES.MANUAL,
        };
      }

      const check = validateRuleInput(item);
      if (!check.valid) {
        errors.push({ pattern: item && item.pattern, error: check.error });
        continue;
      }

      const candidate = {
        id: generateRuleId(),
        ...check.normalized,
        createdAt: Date.now(),
      };
      const key = buildDedupeKey(candidate);
      if (existingKeys.has(key)) {
        skipped += 1;
        continue;
      }

      existingKeys.add(key);
      imported.push(candidate);
    }

    return {
      ok: true,
      rules: [...baseRules, ...imported],
      added: imported.length,
      skipped,
      errors,
    };
  }

  /**
   * Export rule patterns as plain newline-separated text.
   * @param {Array<object>} rules
   * @returns {string}
   */
  function exportRulesToText(rules) {
    if (!Array.isArray(rules) || rules.length === 0) return '';
    return rules.map((r) => r.pattern).join('\n');
  }

  /**
   * Import plain newline-separated patterns, skipping any pattern already present.
   * @param {Array<object>} existingRules
   * @param {string} rawText
   * @param {object} defaults
   */
  function importRulesFromText(existingRules, rawText, defaults = {}) {
    const baseRules = Array.isArray(existingRules) ? existingRules.slice() : [];
    const lines = typeof rawText === 'string' ? rawText.split(/\r?\n/) : [];
    const target = C.VALID_TARGETS.includes(defaults.target) ? defaults.target : C.TARGETS.BOTH;
    const matchType = C.VALID_MATCH_TYPES.includes(defaults.matchType)
      ? defaults.matchType
      : C.MATCH_TYPES.SUBSTRING;
    const caseSensitive = defaults.caseSensitive === true;

    const existingPatterns = new Set(
      baseRules.map((r) =>
        caseSensitive ? normalizePattern(r.pattern) : normalizePattern(r.pattern).toLowerCase()
      )
    );

    const addedRules = [];
    const errors = [];
    let skipped = 0;

    for (const line of lines) {
      const pattern = normalizePattern(line);
      if (!pattern) continue;

      const lookup = caseSensitive ? pattern : pattern.toLowerCase();
      if (existingPatterns.has(lookup)) {
        skipped += 1;
        continue;
      }

      const check = validateRuleInput({
        pattern,
        target,
        matchType,
        caseSensitive,
        source: C.RULE_SOURCES.MANUAL,
      });

      if (!check.valid) {
        errors.push({ pattern, error: check.error });
        continue;
      }

      existingPatterns.add(lookup);
      addedRules.push({
        id: generateRuleId(),
        ...check.normalized,
        createdAt: Date.now(),
      });
    }

    return {
      ok: true,
      rules: [...addedRules, ...baseRules],
      added: addedRules.length,
      skipped,
      errors,
    };
  }

  root.XSM_RULES_STORE = Object.freeze({
    normalizeState,
    validateRuleInput,
    addRule,
    updateRule,
    deleteRule,
    addBulkRules,
    mergeSyncedKeywords,
    exportRules,
    importRulesFromJson,
    exportRulesToText,
    importRulesFromText,
  });
})(globalThis);
