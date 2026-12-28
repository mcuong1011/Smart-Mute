import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import '../shared/sites.js';

const { BOARD_HOSTS, moduleForUrl } = globalThis.SMART_MUTE_SITES;
const manifest = JSON.parse(readFileSync(new URL('../manifest.json', import.meta.url), 'utf8'));

describe('moduleForUrl', () => {
  it('finds the list that belongs to a page', () => {
    expect(moduleForUrl('https://x.com/home')).toBe('x');
    expect(moduleForUrl('https://twitter.com/home')).toBe('x');
    expect(moduleForUrl('https://danbooru.donmai.us/posts')).toBe('tags');
    expect(moduleForUrl('http://www.gelbooru.com/index.php')).toBe('tags');
  });

  it('returns null where no content script runs', () => {
    for (const url of ['https://example.com/', 'https://notx.com/', 'https://help.x.com/', 'https://nothe621.net/', 'chrome://extensions', '', undefined]) {
      expect(moduleForUrl(url)).toBe(null);
    }
  });
});

describe('manifest', () => {
  const tagScript = manifest.content_scripts.find((s) => s.js.includes('tags/content-script.js'));

  it('runs the tag script on exactly the listed boards', () => {
    const hosts = tagScript.matches.map((m) => m.match(/^\*:\/\/(?:\*\.)?([^/*]+)\/\*$/)[1]);
    expect([...new Set(hosts)].sort()).toEqual([...BOARD_HOSTS].sort());
  });

  it('points only at files that exist', () => {
    const files = [
      manifest.background.service_worker,
      manifest.action.default_popup,
      manifest.options_ui.page,
      ...Object.values(manifest.icons),
      ...manifest.content_scripts.flatMap((s) => [...s.js, ...(s.css || [])]),
    ];
    for (const file of files) {
      expect(() => readFileSync(new URL(`../${file}`, import.meta.url)), file).not.toThrow();
    }
  });
});
