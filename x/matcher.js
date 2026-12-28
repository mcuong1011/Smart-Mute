/*
 * Pure matching engine for Smart Mute.
 * Compiles enabled MuteRules into fast predicates and evaluates extracted
 * post data (tweet texts and author Display Names / @handles, including quotes).
 */
(function (root) {
  'use strict';

  const C = root.XSM_CONSTANTS;

  /**
   * Normalize a string to Unicode NFC for consistent diacritic matching.
   * @param {unknown} value
   * @returns {string}
   */
  function normalizeText(value) {
    if (typeof value !== 'string' || value.length === 0) return '';
    return value.normalize('NFC');
  }

  /**
   * Escape RegExp special syntax characters in a literal pattern.
   * @param {string} literal
   * @returns {string}
   */
  function escapeRegex(literal) {
    return literal.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  }

  /**
   * Build a Unicode-aware whole-word RegExp.
   * Applies word boundaries only to edges that start or end with a Unicode
   * letter, digit, or underscore so hashtags/symbols (e.g. "#btc") still match.
   * @param {string} normalizedPattern
   * @param {string} flags
   * @returns {RegExp}
   */
  function buildWholeWordRegex(normalizedPattern, flags) {
    const escaped = escapeRegex(normalizedPattern);
    const hasWordStart = /^[\p{L}\p{N}_]/u.test(normalizedPattern);
    const hasWordEnd = /[\p{L}\p{N}_]$/u.test(normalizedPattern);
    const prefix = hasWordStart ? '(?<![\\p{L}\\p{N}_])' : '';
    const suffix = hasWordEnd ? '(?![\\p{L}\\p{N}_])' : '';
    return new RegExp(`${prefix}${escaped}${suffix}`, flags);
  }

  /**
   * Compile a single enabled MuteRule into a callable matcher.
   * Returns null when disabled, empty, or invalid regex.
   * @param {object} rule
   * @returns {{ rule: object, target: string, test: (text: string) => boolean } | null}
   */
  function compileRule(rule) {
    if (!rule || rule.enabled === false) return null;
    const raw = normalizeText(rule.pattern);
    if (raw.trim().length === 0) return null;

    const target = C.VALID_TARGETS.includes(rule.target) ? rule.target : C.TARGETS.BOTH;
    const matchType = C.VALID_MATCH_TYPES.includes(rule.matchType)
      ? rule.matchType
      : C.MATCH_TYPES.SUBSTRING;
    const caseSensitive = rule.caseSensitive === true;
    const flags = caseSensitive ? 'u' : 'iu';

    if (matchType === C.MATCH_TYPES.REGEX) {
      try {
        const regex = new RegExp(raw, flags);
        return {
          rule,
          target,
          test(text) {
            if (!text) return false;
            try {
              return regex.test(text);
            } catch {
              return false;
            }
          },
        };
      } catch {
        return null;
      }
    }

    if (matchType === C.MATCH_TYPES.WHOLE_WORD) {
      try {
        const regex = buildWholeWordRegex(raw, flags);
        return {
          rule,
          target,
          test(text) {
            return Boolean(text) && regex.test(text);
          },
        };
      } catch {
        return null;
      }
    }

    const needle = caseSensitive ? raw : raw.toLowerCase();
    return {
      rule,
      target,
      test(text) {
        if (!text) return false;
        const haystack = caseSensitive ? text : text.toLowerCase();
        return haystack.includes(needle);
      },
    };
  }

  /**
   * Compile an array of rules, skipping disabled or invalid entries.
   * @param {Array<object>} rules
   * @returns {Array<{ rule: object, target: string, test: (text: string) => boolean }>}
   */
  function compileRules(rules) {
    if (!Array.isArray(rules) || rules.length === 0) return [];
    const compiled = [];
    for (const rule of rules) {
      const entry = compileRule(rule);
      if (entry) compiled.push(entry);
    }
    return compiled;
  }

  /**
   * Build the list of normalized author strings to check for a post.
   * Includes Display Name, full @handle, and handle without leading '@'.
   * @param {Array<{ displayName?: string, handle?: string }>} authors
   * @returns {string[]}
   */
  function collectAuthorCandidates(authors) {
    if (!Array.isArray(authors) || authors.length === 0) return [];
    const out = [];
    for (const author of authors) {
      if (!author || typeof author !== 'object') continue;
      const displayName = normalizeText(author.displayName);
      if (displayName) out.push(displayName);

      const handle = normalizeText(author.handle);
      if (handle) {
        out.push(handle);
        if (handle.startsWith('@') && handle.length > 1) {
          out.push(handle.slice(1));
        }
      }
    }
    return out;
  }

  /**
   * Evaluate extracted post data against compiled rules.
   * Returns the first match `{ reason: 'author' | 'content', rule }` or null.
   * @param {{ texts?: string[], authors?: Array<{ displayName?: string, handle?: string }> }} post
   * @param {Array<{ rule: object, target: string, test: (text: string) => boolean }>} compiledRules
   * @returns {{ reason: 'author' | 'content', rule: object } | null}
   */
  function evaluatePost(post, compiledRules) {
    if (!post || !Array.isArray(compiledRules) || compiledRules.length === 0) {
      return null;
    }

    const authorCandidates = collectAuthorCandidates(post.authors);
    const contentCandidates = Array.isArray(post.texts)
      ? post.texts.map(normalizeText).filter(Boolean)
      : [];

    for (const entry of compiledRules) {
      const checkAuthor =
        entry.target === C.TARGETS.AUTHOR || entry.target === C.TARGETS.BOTH;
      if (checkAuthor && authorCandidates.length > 0) {
        for (const candidate of authorCandidates) {
          if (entry.test(candidate)) {
            return { reason: C.TARGETS.AUTHOR, rule: entry.rule };
          }
        }
      }

      const checkContent =
        entry.target === C.TARGETS.CONTENT || entry.target === C.TARGETS.BOTH;
      if (checkContent && contentCandidates.length > 0) {
        for (const text of contentCandidates) {
          if (entry.test(text)) {
            return { reason: C.TARGETS.CONTENT, rule: entry.rule };
          }
        }
      }
    }

    return null;
  }

  root.XSM_MATCHER = Object.freeze({
    normalizeText,
    escapeRegex,
    buildWholeWordRegex,
    compileRule,
    compileRules,
    evaluatePost,
  });
})(globalThis);
