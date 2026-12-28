import { describe, expect, it } from 'vitest';
import '../tags/blacklistCore.js';
import '../tags/tag-store.js';

const { ITEM_LIMIT, isListKey, itemBytes, readList, toItems, parseTags, addTags } = globalThis.SMART_MUTE_TAGS;

const manyTags = (n) => Array.from({ length: n }, (_, i) => `sample_tag_number_${String(i).padStart(5, '0')}`);

describe('storing the tag list in sync items', () => {
  it('keeps a short list in the key BlackList Tags has always used', () => {
    expect(toItems('blacklist', ['b', 'a'])).toEqual({ blacklist: ['a', 'b'] });
  });

  it('reads a list saved by BlackList Tags', () => {
    expect(readList({ blacklist: ['sketch', 'comic'], enabled: true }, 'blacklist')).toEqual(['comic', 'sketch']);
  });

  it('splits a long list so every item stays under the Chrome limit', () => {
    const tags = manyTags(2000);
    const items = toItems('blacklist', tags);

    expect(Object.keys(items).length).toBeGreaterThan(1);
    for (const [key, value] of Object.entries(items)) {
      expect(itemBytes(key, value)).toBeLessThanOrEqual(ITEM_LIMIT);
    }
    expect(readList(items, 'blacklist')).toEqual(tags);
  });

  it('counts multi-byte characters and "<" the way Chrome stores them', () => {
    expect(itemBytes('k', ['é'])).toBe(1 + '["é"]'.length + 1);
    expect(itemBytes('k', ['<'])).toBe(1 + '["\\u003C"]'.length);
  });

  it('empties items that a shorter list no longer needs', () => {
    const before = toItems('blacklist', manyTags(2000));
    const after = { ...before, ...toItems('blacklist', ['only_one'], before) };

    expect(readList(after, 'blacklist')).toEqual(['only_one']);
  });

  it('does not write unrelated sync keys', () => {
    const items = toItems('blacklist', ['a'], { enabled: false, blacklist_1: ['b'], blacklist_extra: 1 });
    expect(items).toEqual({ blacklist: ['a'], blacklist_1: [] });
  });

  it('reads an empty list when nothing is stored', () => {
    expect(readList({}, 'blacklist')).toEqual([]);
    expect(readList({ blacklist: 'broken' }, 'blacklist')).toEqual([]);
  });

  it('recognises only list keys', () => {
    expect(['blacklist', 'blacklist_1', 'blacklist_12', 'whitelist', 'whitelist_3'].every(isListKey)).toBe(true);
    expect(['enabled', 'blacklist_x', 'my_blacklist', 'whitelists'].some(isListKey)).toBe(false);
  });

  it('keeps the whitelist apart from the blacklist', () => {
    const items = { blacklist: ['comic'], blacklist_1: ['sketch'], whitelist: ['solo'], whitelist_1: ['1girl'] };

    expect(readList(items, 'blacklist')).toEqual(['comic', 'sketch']);
    expect(readList(items, 'whitelist')).toEqual(['1girl', 'solo']);
    expect(toItems('whitelist', ['solo'], items)).toEqual({ whitelist: ['solo'], whitelist_1: [] });
  });

  it('repairs tags that were saved with HTML entities', () => {
    expect(readList({ blacklist: ['don&#039;t_look', "don't_look"] }, 'blacklist')).toEqual(["don't_look"]);
  });
});

describe('typing and importing tags', () => {
  it('splits on new lines and commas, and normalises each tag', () => {
    expect(parseTags('Blue Eyes\nsketch, comic\r\n\n')).toEqual(['blue_eyes', 'sketch', 'comic']);
  });

  it('keeps a comma that belongs to the tag', () => {
    expect(parseTags("please_don't_bully_me,_nagatoro")).toEqual(["please_don't_bully_me,_nagatoro"]);
  });

  it('reports what was added and what was already there', () => {
    expect(addTags(['comic'], ['Comic', 'sketch', 'sketch'])).toEqual({ list: ['comic', 'sketch'], added: 1, skipped: 1 });
  });
});
