import { beforeEach, describe, expect, it } from 'vitest';
import '../shared/constants.js';
import '../tags/blacklistCore.js';
import '../tags/tag-store.js';
import '../x/rules-store.js';
import '../shared/storage.js';

const Storage = globalThis.SMART_MUTE_STORAGE;

// In-memory chrome.storage area that answers asynchronously like the real one
function fakeArea() {
  const data = {};
  const later = (value) => new Promise((resolve) => setTimeout(() => resolve(structuredClone(value)), 1));
  return {
    data,
    get: (keys) => later(keys === null ? data : Object.fromEntries([keys].flat().filter((k) => k in data).map((k) => [k, data[k]]))),
    set: (items) => later().then(() => { Object.assign(data, structuredClone(items)); }),
  };
}

beforeEach(() => {
  globalThis.chrome = { storage: { local: fakeArea(), sync: fakeArea() } };
});

describe('shared storage', () => {
  it('loads safe defaults on a fresh install', async () => {
    const state = await Storage.load();
    expect(state.x).toMatchObject({ enabled: true, rules: [] });
    expect(state.tags).toEqual({ enabled: true, blacklist: [], whitelist: [], totalHidden: 0 });
  });

  it('loads what BlackList Tags left behind', async () => {
    await chrome.storage.sync.set({ blacklist: ['sketch', 'comic'], enabled: false });
    expect((await Storage.load()).tags).toEqual({ enabled: false, blacklist: ['comic', 'sketch'], whitelist: [], totalHidden: 0 });
  });

  it('keeps a rule edit and a stats update that happen at the same time', async () => {
    await Promise.all([
      Storage.updateX((s) => ({ ...s, rules: [{ id: 'r1', pattern: 'crypto' }] })),
      Storage.updateX((s) => ({ ...s, stats: { totalHidden: 5, byReason: { content: 5, author: 0 } } })),
    ]);
    const { x } = await Storage.load();
    expect(x.rules).toHaveLength(1);
    expect(x.stats.totalHidden).toBe(5);
  });

  it('keeps two tag edits that happen at the same time', async () => {
    await Promise.all([Storage.updateTags('blacklist', (list) => [...list, 'comic']), Storage.updateTags('blacklist', (list) => [...list, 'sketch'])]);
    expect((await Storage.load()).tags.blacklist).toEqual(['comic', 'sketch']);
  });

  it('changes one tag list without touching the other', async () => {
    await Storage.updateTags('blacklist', () => ['comic']);
    await Storage.updateTags('whitelist', () => ['solo']);
    await Storage.updateTags('blacklist', () => []);
    expect((await Storage.load()).tags).toMatchObject({ blacklist: [], whitelist: ['solo'] });
  });

  it('writes nothing when an update returns null', async () => {
    await Storage.updateX(() => null);
    await Storage.updateTags('blacklist', () => null);
    expect(chrome.storage.local.data).toEqual({});
    expect(chrome.storage.sync.data).toEqual({});
  });

  it('adds to and resets the blurred post total', async () => {
    await Promise.all([Storage.addBlurred(3), Storage.addBlurred(4)]);
    expect((await Storage.load()).tags.totalHidden).toBe(7);
    await Storage.resetBlurred();
    expect((await Storage.load()).tags.totalHidden).toBe(0);
  });
});
