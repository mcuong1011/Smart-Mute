/*
 * Which list applies to a page. The manifest needs its own copy of these hosts;
 * tests/sites.test.js fails when the two differ.
 */
(function (root) {
  'use strict';

  const X_HOSTS = ['x.com', 'twitter.com'];
  const BOARD_HOSTS = [
    'danbooru.donmai.us',
    'e621.net',
    'gelbooru.com',
    'rule34.xxx',
    'safebooru.org',
    'konachan.com',
    'yande.re',
  ];

  /** @returns {'x' | 'tags' | null} */
  function moduleForUrl(url) {
    if (!URL.canParse(url)) return null;
    const { protocol, hostname } = new URL(url);
    if (protocol === 'https:' && X_HOSTS.includes(hostname)) return 'x';
    if (BOARD_HOSTS.some((host) => hostname === host || hostname.endsWith(`.${host}`))) return 'tags';
    return null;
  }

  root.SMART_MUTE_SITES = Object.freeze({ BOARD_HOSTS, moduleForUrl });
})(globalThis);
