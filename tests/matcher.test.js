import { test } from 'vitest';
import assert from 'node:assert/strict';

import '../shared/constants.js';
import '../x/matcher.js';

const { compileRules, evaluatePost } = globalThis.XSM_MATCHER;

function makeRule(overrides) {
  return {
    id: 'rule_1',
    pattern: 'crypto',
    target: 'both',
    matchType: 'substring',
    caseSensitive: false,
    enabled: true,
    source: 'manual',
    createdAt: 1700000000000,
    ...overrides,
  };
}

function makePost(overrides = {}) {
  return {
    texts: ['Hello world'],
    authors: [{ displayName: 'Alice', handle: '@alice' }],
    ...overrides,
  };
}

test('substring match is case-insensitive by default and matches post text', () => {
  const compiled = compileRules([makeRule({ pattern: 'crypto', target: 'content' })]);
  const hit = evaluatePost(makePost({ texts: ['Best CRYPTO giveaway!'] }), compiled);

  assert.ok(hit);
  assert.equal(hit.reason, 'content');
  assert.equal(hit.rule.id, 'rule_1');
});

test('substring match respects caseSensitive when enabled', () => {
  const compiled = compileRules([
    makeRule({ pattern: 'VIP', target: 'content', caseSensitive: true }),
  ]);

  assert.equal(evaluatePost(makePost({ texts: ['vip access'] }), compiled), null);
  const hit = evaluatePost(makePost({ texts: ['Join VIP now'] }), compiled);
  assert.ok(hit);
  assert.equal(hit.reason, 'content');
});

test('author target matches special symbols, characters, and emojis in displayName', () => {
  const compiled = compileRules([
    makeRule({ id: 'r_star', pattern: '★', target: 'author' }),
    makeRule({ id: 'r_fire', pattern: '🔥', target: 'author' }),
    makeRule({ id: 'r_flag', pattern: '🇺🇸', target: 'author' }),
  ]);

  const starHit = evaluatePost(
    makePost({ authors: [{ displayName: 'News ★ Daily', handle: '@newsdaily' }] }),
    compiled
  );
  assert.equal(starHit?.reason, 'author');
  assert.equal(starHit?.rule.id, 'r_star');

  const fireHit = evaluatePost(
    makePost({ authors: [{ displayName: 'Hot Deals 🔥', handle: '@deals' }] }),
    compiled
  );
  assert.equal(fireHit?.reason, 'author');
  assert.equal(fireHit?.rule.id, 'r_fire');

  const flagHit = evaluatePost(
    makePost({ authors: [{ displayName: 'Patriot 🇺🇸', handle: '@patriot' }] }),
    compiled
  );
  assert.equal(flagHit?.reason, 'author');
  assert.equal(flagHit?.rule.id, 'r_flag');
});

test('author target matches @handle both with and without leading @', () => {
  const compiledWithoutAt = compileRules([
    makeRule({ id: 'r1', pattern: 'spam_bot', target: 'author' }),
  ]);
  const compiledWithAt = compileRules([
    makeRule({ id: 'r2', pattern: '@spam_bot', target: 'author' }),
  ]);

  const post = makePost({
    authors: [{ displayName: 'Regular Name', handle: '@Spam_Bot_99' }],
  });

  assert.equal(evaluatePost(post, compiledWithoutAt)?.rule.id, 'r1');
  assert.equal(evaluatePost(post, compiledWithAt)?.rule.id, 'r2');
});

test('author target ignores post content and content target ignores author', () => {
  const authorOnly = compileRules([makeRule({ pattern: 'promo', target: 'author' })]);
  const contentOnly = compileRules([makeRule({ pattern: 'promo', target: 'content' })]);

  const postWithPromoInText = makePost({
    texts: ['Big promo today'],
    authors: [{ displayName: 'Alice', handle: '@alice' }],
  });
  const postWithPromoInAuthor = makePost({
    texts: ['Just saying hi'],
    authors: [{ displayName: 'Promo Bot', handle: '@alice' }],
  });

  assert.equal(evaluatePost(postWithPromoInText, authorOnly), null);
  assert.equal(evaluatePost(postWithPromoInAuthor, contentOnly), null);
});

test('normalizes Unicode NFC vs NFD for Vietnamese diacritics', () => {
  const nfcWord = 'tiếng việt'.normalize('NFC');
  const nfdText = 'Học tiếng việt mỗi ngày'.normalize('NFD');
  const compiled = compileRules([makeRule({ pattern: nfcWord, target: 'content' })]);

  const hit = evaluatePost(makePost({ texts: [nfdText] }), compiled);
  assert.ok(hit);
  assert.equal(hit.reason, 'content');
});

test('whole_word matches ASCII and Vietnamese words with Unicode word boundaries', () => {
  const compiled = compileRules([
    makeRule({ id: 'ascii', pattern: 'cat', target: 'content', matchType: 'whole_word' }),
    makeRule({ id: 'vi', pattern: 'ăn', target: 'content', matchType: 'whole_word' }),
    makeRule({ id: 'tag', pattern: '#btc', target: 'content', matchType: 'whole_word' }),
  ]);

  assert.equal(evaluatePost(makePost({ texts: ['Check this category'] }), compiled), null);
  assert.equal(evaluatePost(makePost({ texts: ['Văn học và căn nhà'] }), compiled), null);
  assert.equal(evaluatePost(makePost({ texts: ['Look at #btcusd'] }), compiled), null);

  assert.equal(evaluatePost(makePost({ texts: ['My cat!'] }), compiled)?.rule.id, 'ascii');
  assert.equal(evaluatePost(makePost({ texts: ['Đang ăn tối'] }), compiled)?.rule.id, 'vi');
  assert.equal(evaluatePost(makePost({ texts: ['Buy #BTC now'] }), compiled)?.rule.id, 'tag');
});

test('regex match supports Unicode property escapes and safely ignores invalid regex', () => {
  const compiled = compileRules([
    makeRule({ id: 'bad', pattern: '[unclosed', target: 'both', matchType: 'regex' }),
    makeRule({
      id: 'cyrillic',
      pattern: '\\p{Script=Cyrillic}',
      target: 'author',
      matchType: 'regex',
    }),
  ]);

  assert.equal(compiled.length, 1);
  assert.equal(evaluatePost(makePost(), compiled), null);

  const hit = evaluatePost(
    makePost({ authors: [{ displayName: 'Иван', handle: '@ivan' }] }),
    compiled
  );
  assert.equal(hit?.rule.id, 'cyrillic');
  assert.equal(hit?.reason, 'author');
});

test('disabled rules are not compiled and never match', () => {
  const compiled = compileRules([
    makeRule({ pattern: 'hello', target: 'both', enabled: false }),
  ]);
  assert.equal(compiled.length, 0);
  assert.equal(evaluatePost(makePost({ texts: ['hello world'] }), compiled), null);
});

test('quote tweet secondary author and secondary text are evaluated', () => {
  const compiled = compileRules([
    makeRule({ id: 'r_author', pattern: 'scammer', target: 'author' }),
    makeRule({ id: 'r_text', pattern: 'airdrop', target: 'content' }),
  ]);

  const postQuotingBadAuthor = makePost({
    texts: ['Look at this!', 'Normal quoted text'],
    authors: [
      { displayName: 'Friend', handle: '@friend' },
      { displayName: 'Real Scammer', handle: '@bad' },
    ],
  });
  assert.equal(evaluatePost(postQuotingBadAuthor, compiled)?.rule.id, 'r_author');

  const postQuotingBadText = makePost({
    texts: ['Interesting take', 'Claim your free airdrop now'],
    authors: [
      { displayName: 'Friend', handle: '@friend' },
      { displayName: 'Someone', handle: '@someone' },
    ],
  });
  assert.equal(evaluatePost(postQuotingBadText, compiled)?.rule.id, 'r_text');
});
