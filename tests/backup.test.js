import { describe, expect, it } from 'vitest';
import '../shared/constants.js';
import '../tags/blacklistCore.js';
import '../tags/tag-store.js';
import '../x/rules-store.js';
import '../shared/backup.js';

const { exportBackup, importFile } = globalThis.SMART_MUTE_BACKUP;
const { addRule } = globalThis.XSM_RULES_STORE;

const oneRule = addRule([], { pattern: 'crypto', target: 'author', matchType: 'whole_word' }).rules;
const empty = { rules: [], blacklist: [], whitelist: [] };

describe('backup file', () => {
  it('restores every list into an empty extension', () => {
    const file = exportBackup({ rules: oneRule, blacklist: ['comic', 'sketch'], whitelist: ['solo'] });
    const res = importFile(empty, 'smart-mute.json', file);

    expect(JSON.parse(file).app).toBe('Smart Mute');
    expect(res.blacklist).toEqual(['comic', 'sketch']);
    expect(res.whitelist).toEqual(['solo']);
    expect(res.rules).toMatchObject([{ pattern: 'crypto', target: 'author', matchType: 'whole_word' }]);
    expect(res.counts).toEqual({
      blacklist: { added: 2, skipped: 0, invalid: 0 },
      whitelist: { added: 1, skipped: 0, invalid: 0 },
      x: { added: 1, skipped: 0, invalid: 0 },
    });
  });

  it('adds a BlackList Tags export to the blacklist only', () => {
    const res = importFile({ rules: oneRule, blacklist: ['comic'], whitelist: ['solo'] }, 'old.json', JSON.stringify({ blacklist: ['comic', 'Blue Eyes'], enabled: false }));

    expect(res.blacklist).toEqual(['blue_eyes', 'comic']);
    expect(res.whitelist).toEqual(['solo']);
    expect(res.rules).toBe(oneRule);
    expect(res.counts).toEqual({ blacklist: { added: 1, skipped: 1, invalid: 0 }, whitelist: null, x: null });
  });

  it('adds an X Smart Mute export to the X rules only', () => {
    const res = importFile({ rules: oneRule, blacklist: ['comic'], whitelist: [] }, 'x.json', JSON.stringify({ app: 'X Smart Mute', rules: [{ pattern: 'nft' }, { pattern: '(', matchType: 'regex' }] }));

    expect(res.rules.map((r) => r.pattern)).toEqual(['crypto', 'nft']);
    expect(res.blacklist).toEqual(['comic']);
    expect(res.counts).toEqual({ blacklist: null, whitelist: null, x: { added: 1, skipped: 0, invalid: 1 } });
  });

  it('puts the lines of a TXT file into the chosen list', () => {
    expect(importFile(empty, 'a.txt', 'comic\nsketch', 'blacklist').blacklist).toEqual(['comic', 'sketch']);
    expect(importFile(empty, 'a.txt', 'Solo', 'whitelist')).toMatchObject({ blacklist: [], whitelist: ['solo'] });
    expect(importFile(empty, 'a.txt', 'nft\n@spam', 'x').rules).toHaveLength(2);
    expect(importFile(empty, 'a.txt', '2024', 'blacklist').blacklist).toEqual(['2024']);
  });

  it('explains a file it cannot use', () => {
    expect(importFile(empty, 'a.json', '{broken').error).toBe('This JSON file cannot be read.');
    expect(importFile(empty, 'a.json', '{"blacklist":[],"whitelist":[]}').error).toBe('No X rules or image tags found in this file.');
    expect(importFile(empty, 'a.json', '{"theme":"dark"}').error).toBe('No X rules or image tags found in this file.');
  });
});
