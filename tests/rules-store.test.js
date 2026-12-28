import { test } from 'vitest';
import assert from 'node:assert/strict';

import '../shared/constants.js';
import '../x/rules-store.js';

const {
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
} = globalThis.XSM_RULES_STORE;

test('normalizeState returns safe defaults for empty or corrupt input', () => {
  const fromNull = normalizeState(null);
  assert.equal(fromNull.enabled, true);
  assert.deepEqual(fromNull.rules, []);
  assert.equal(fromNull.stats.totalHidden, 0);
  assert.equal(fromNull.lastSyncAt, null);

  const fromPartial = normalizeState({
    enabled: false,
    rules: [
      { id: 'r1', pattern: 'spam', target: 'invalid_target', matchType: 'bad' },
      { id: 'r2', pattern: '   ' },
    ],
    stats: { totalHidden: 12, byReason: { content: 7, author: 5 } },
  });
  assert.equal(fromPartial.enabled, false);
  assert.equal(fromPartial.rules.length, 1);
  assert.equal(fromPartial.rules[0].target, 'both');
  assert.equal(fromPartial.rules[0].matchType, 'substring');
  assert.equal(fromPartial.stats.totalHidden, 12);
});

test('validateRuleInput rejects empty patterns and invalid regex', () => {
  const emptyResult = validateRuleInput({ pattern: '   ' });
  assert.equal(emptyResult.valid, false);

  const badRegex = validateRuleInput({ pattern: '(unclosed', matchType: 'regex' });
  assert.equal(badRegex.valid, false);
  assert.match(badRegex.error, /regex/i);

  const goodRegex = validateRuleInput({
    pattern: '^bot\\d+$',
    target: 'author',
    matchType: 'regex',
    caseSensitive: true,
  });
  assert.equal(goodRegex.valid, true);
});

test('addRule, updateRule, and deleteRule operate immutably and prevent duplicates', () => {
  const initial = normalizeState(null);
  const first = addRule(initial.rules, { pattern: 'Crypto', target: 'both' });
  assert.equal(first.ok, true);
  assert.equal(first.rules.length, 1);
  assert.equal(initial.rules.length, 0);

  const dup = addRule(first.rules, { pattern: 'crypto', target: 'both' });
  assert.equal(dup.ok, false);
  assert.match(dup.error, /already exists/i);

  const ruleId = first.rule.id;
  const updated = updateRule(first.rules, ruleId, {
    target: 'author',
    matchType: 'whole_word',
    enabled: false,
  });
  assert.equal(updated.ok, true);
  assert.equal(updated.rules[0].target, 'author');
  assert.equal(updated.rules[0].matchType, 'whole_word');
  assert.equal(updated.rules[0].enabled, false);

  const afterDelete = deleteRule(updated.rules, ruleId);
  assert.equal(afterDelete.length, 0);
});

test('addBulkRules adds unique lines and skips blanks and duplicates', () => {
  const start = addRule([], { pattern: 'existing', target: 'both' }).rules;
  const result = addBulkRules(start, 'alpha\n\n  \nEXISTING\nbeta\nbeta', {
    target: 'both',
    matchType: 'substring',
    caseSensitive: false,
  });

  assert.equal(result.added, 2);
  assert.equal(result.skipped, 2);
  assert.equal(result.errors.length, 0);
  assert.equal(result.rules.length, 3);
});

test('mergeSyncedKeywords defaults X-synced rules to target both and preserves manual rules', () => {
  const manualRules = addRule([], {
    pattern: 'manual_only',
    target: 'author',
    source: 'manual',
  }).rules;

  const firstSync = mergeSyncedKeywords(manualRules, ['Spoiler', 'crypto', 'spoiler'], 'merge');
  assert.equal(firstSync.added, 2);
  assert.equal(firstSync.skipped, 1);
  assert.equal(firstSync.rules.length, 3);

  const syncedRules = firstSync.rules.filter((r) => r.source === 'x-sync');
  assert.equal(syncedRules.length, 2);
  assert.ok(syncedRules.every((r) => r.target === 'both'));
  assert.ok(syncedRules.every((r) => r.matchType === 'substring'));

  // Replace mode drops stale x-sync rules but keeps manual rules intact
  const secondSync = mergeSyncedKeywords(firstSync.rules, ['crypto', 'new_word'], 'replace');
  assert.equal(secondSync.added, 1);
  assert.equal(secondSync.removed, 1);
  assert.equal(secondSync.rules.some((r) => r.pattern === 'manual_only' && r.source === 'manual'), true);
  assert.equal(secondSync.rules.some((r) => r.pattern === 'Spoiler'), false);
  assert.equal(secondSync.rules.some((r) => r.pattern === 'new_word' && r.target === 'both'), true);
});

test('JSON and TXT export/import round-trip cleanly and skip duplicates', () => {
  let rules = [];
  rules = addRule(rules, { pattern: '★', target: 'author', matchType: 'substring' }).rules;
  rules = addRule(rules, {
    pattern: '^ad_\\d+',
    target: 'content',
    matchType: 'regex',
    caseSensitive: true,
  }).rules;

  const json = JSON.stringify({ rules: exportRules(rules) });
  const reimportedJson = importRulesFromJson([], json);
  assert.equal(reimportedJson.ok, true);
  assert.equal(reimportedJson.added, 2);
  assert.equal(reimportedJson.rules[0].pattern, '^ad_\\d+');
  assert.equal(reimportedJson.rules[0].matchType, 'regex');
  assert.equal(reimportedJson.rules[0].caseSensitive, true);
  assert.equal(reimportedJson.rules[1].pattern, '★');
  assert.equal(reimportedJson.rules[1].target, 'author');

  const badJson = importRulesFromJson([], '{not json');
  assert.equal(badJson.ok, false);

  const txt = exportRulesToText(rules);
  assert.equal(txt, '^ad_\\d+\n★');
  const reimportedTxt = importRulesFromText(rules, '★\nfresh_word');
  assert.equal(reimportedTxt.added, 1);
  assert.equal(reimportedTxt.skipped, 1);
});

test('importRulesFromJson supports plain string arrays and mutedWords/keywords wrappers', () => {
  const fromStrings = importRulesFromJson([], JSON.stringify(['Tim Sweeney', 'NVIDIA AI', 'tim sweeney', '  ']));
  assert.equal(fromStrings.ok, true);
  assert.equal(fromStrings.added, 2);
  assert.equal(fromStrings.skipped, 1);
  assert.equal(fromStrings.rules[0].pattern, 'Tim Sweeney');
  assert.equal(fromStrings.rules[0].target, 'both');
  assert.equal(fromStrings.rules[0].matchType, 'substring');

  const fromWrapper = importRulesFromJson(
    fromStrings.rules,
    JSON.stringify({ mutedWords: ['NVIDIA AI', 'DLSS AI', { pattern: '🔥', target: 'author' }] })
  );
  assert.equal(fromWrapper.ok, true);
  assert.equal(fromWrapper.added, 2);
  assert.equal(fromWrapper.skipped, 1);
  assert.equal(fromWrapper.rules.some((r) => r.pattern === 'DLSS AI' && r.target === 'both'), true);
  assert.equal(fromWrapper.rules.some((r) => r.pattern === '🔥' && r.target === 'author'), true);
});
