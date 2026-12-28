/*
 * Building blocks shared by the popup and the options page: DOM helpers, rule and
 * tag elements, list edits, X sync and file downloads.
 */
(function (root) {
  'use strict';

  const C = root.XSM_CONSTANTS;
  const Rules = root.XSM_RULES_STORE;
  const Tags = root.SMART_MUTE_TAGS;
  const Storage = root.SMART_MUTE_STORAGE;
  const { exportBackup } = root.SMART_MUTE_BACKUP;

  const TARGET_LABELS = { both: 'Both', content: 'Content', author: 'Author' };
  const MATCH_LABELS = { substring: 'Substring', whole_word: 'Whole word', regex: 'Regex' };
  const TAG_LISTS = {
    blacklist: { done: 'blacklisted', other: 'whitelist', emptyHint: 'Add a tag, or import a backup.' },
    whitelist: { done: 'whitelisted', other: 'blacklist', emptyHint: 'Posts with a whitelisted tag are never blurred.' },
  };

  // ---------- DOM ----------
  const $ = (id) => document.getElementById(id);
  const all = (selector) => document.querySelectorAll(selector);

  function el(tag, props = {}, ...children) {
    const { key, ...rest } = props;
    const node = Object.assign(document.createElement(tag), rest);
    if (key) node.dataset.key = key;
    node.append(...children);
    return node;
  }

  /** Replace a list, keeping keyboard focus on the control that was just used. */
  function fill(container, nodes) {
    const active = document.activeElement;
    const key = container.contains(active) ? active.dataset.key : null;
    container.replaceChildren(...nodes);
    if (key) container.querySelector(`[data-key="${CSS.escape(key)}"]`)?.focus({ preventScroll: true });
  }

  const messageTimers = {};
  function say(id, text, bad = false) {
    const node = $(id);
    node.textContent = text;
    node.classList.toggle('bad', bad);
    node.hidden = false;
    clearTimeout(messageTimers[id]);
    messageTimers[id] = setTimeout(() => { node.hidden = true; }, 6000);
  }

  function onSubmit(id, run) {
    $(id).addEventListener('submit', (event) => {
      event.preventDefault();
      run();
    });
  }

  /** Ask for a second click before a destructive action. */
  function confirmClick(button, armedLabel, run) {
    const label = button.textContent;
    const disarm = () => {
      button.classList.remove('armed');
      button.textContent = label;
    };
    button.addEventListener('blur', disarm);
    button.addEventListener('click', () => {
      if (!button.classList.contains('armed')) {
        button.classList.add('armed');
        button.textContent = armedLabel();
        return;
      }
      disarm();
      run();
    });
  }

  // ---------- Text ----------
  const num = (n) => n.toLocaleString('en');
  const plural = (n, word) => `${num(n)} ${word}${n === 1 ? '' : 's'}`;

  function tally({ added, skipped, invalid = 0 }, noun) {
    const extra = [skipped && `skipped ${num(skipped)} already listed`, invalid && `${num(invalid)} not valid`].filter(Boolean);
    return `${[`Added ${plural(added, noun)}`, ...extra].join(', ')}.`;
  }

  function lastSynced(ts) {
    if (!ts) return 'Never synced from X';
    return `Last synced from X ${new Date(ts).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })}`;
  }

  // ---------- List edits ----------
  const saveError = () => 'Could not save. The browser storage may be full.';

  /**
   * Run a rules-store function on the current rules and save the outcome.
   * @returns {Promise<object>} the rules-store result, or `{ ok: false, error }` when saving fails
   */
  async function changeRules(run) {
    let result;
    try {
      await Storage.updateX((state) => {
        result = run(state.rules);
        return result.ok === false ? null : { ...state, rules: result.rules };
      });
      return result;
    } catch (error) {
      console.error('[Smart Mute] Saving rules failed:', error);
      return { ok: false, error: saveError() };
    }
  }

  /** Same as changeRules, for a function that maps the named tag list to `{ list, ... }`. */
  async function changeTags(name, run) {
    let result;
    try {
      await Storage.updateTags(name, (list) => {
        result = run(list);
        return result.list;
      });
      return result;
    } catch (error) {
      console.error('[Smart Mute] Saving tags failed:', error);
      return { ok: false, error: saveError() };
    }
  }

  async function addRule(input, messageId, fields) {
    const pattern = input.value; // read now: the edit runs once earlier saves are done
    const res = await changeRules((rules) => Rules.addRule(rules, { pattern, ...fields }));
    if (!res.ok) return say(messageId, res.error, true);
    input.value = '';
    input.focus();
    return say(messageId, `Added "${res.rule.pattern}".`);
  }

  /**
   * @param {'blacklist' | 'whitelist'} name list that receives the tags
   * @param {{ blacklist: string[], whitelist: string[] }} lists saved lists, to point out tags that end up in both
   */
  async function addTagsFrom(input, messageId, name, lists) {
    const { done, other } = TAG_LISTS[name];
    const names = Tags.parseTags(input.value);
    if (!names.length) return say(messageId, 'Enter a tag name.', true);
    const res = await changeTags(name, (list) => Tags.addTags(list, names));
    if (res.error) return say(messageId, res.error, true);
    input.value = '';
    input.focus();

    const inBoth = names.filter((tag) => lists[other].includes(tag));
    const subject = inBoth.length === 1 ? `${inBoth[0]} is` : `${num(inBoth.length)} tags are`;
    const note = inBoth.length ? ` ${subject} also ${TAG_LISTS[other].done}, and the whitelist wins.` : '';
    if (!res.added) return say(messageId, `${names.length === 1 ? `${names[0]} is` : 'All of these are'} already ${done}.${note}`, true);
    return say(messageId, tally(res, 'tag') + note);
  }

  // ---------- Elements ----------
  /** @param {string} messageId where a failed save is reported */
  function ruleSwitch(rule, messageId) {
    const box = el('input', { type: 'checkbox', checked: rule.enabled, ariaLabel: `Enable rule ${rule.pattern}`, key: `switch-${rule.id}` });
    box.addEventListener('change', async () => {
      const res = await changeRules((rules) => Rules.updateRule(rules, rule.id, { enabled: box.checked }));
      if (!res.ok) say(messageId, res.error, true);
    });
    return box;
  }

  function ruleText(rule) {
    const badges = el('div', {},
      el('small', { className: 't', textContent: TARGET_LABELS[rule.target] }),
      el('small', { textContent: MATCH_LABELS[rule.matchType] }));
    if (rule.caseSensitive) badges.append(el('small', { textContent: 'Aa' }));
    if (rule.source === C.RULE_SOURCES.X_SYNC) badges.append(el('small', { className: 's', textContent: 'X synced' }));
    const pattern = el('b', { textContent: rule.pattern, title: rule.pattern, className: rule.matchType === C.MATCH_TYPES.REGEX ? 're' : '' });
    return el('div', { className: 'what' }, pattern, badges);
  }

  async function removeRule(rule, messageId) {
    const res = await changeRules((rules) => ({ rules: Rules.deleteRule(rules, rule.id) }));
    if (res.error) say(messageId, res.error, true);
  }

  function tagChip(tag, messageId, name) {
    const remove = el('button', { type: 'button', className: 'x', textContent: '×', ariaLabel: `Remove ${tag}` });
    remove.addEventListener('click', async () => {
      const res = await changeTags(name, (list) => ({ list: list.filter((t) => t !== tag) }));
      if (res.error) say(messageId, res.error, true);
    });
    return el('span', { className: `tag ${name}` }, tag, remove);
  }

  function noTags(name, list) {
    return list.length
      ? empty('No matching tags', 'Try another word.')
      : empty(`No tags ${TAG_LISTS[name].done} yet`, TAG_LISTS[name].emptyHint);
  }

  const empty = (title, hint) => el('div', { className: 'empty' }, el('b', { textContent: title }), hint);

  // ---------- Page state ----------
  /** Draw now and after every change made here, in another window or by the service worker. */
  async function watch(draw) {
    let latest = 0;
    const refresh = async () => {
      const turn = ++latest;
      const state = await Storage.load();
      if (turn === latest) draw(state);
    };
    chrome.storage.onChanged.addListener(refresh);
    for (const box of all('[data-enable]')) {
      box.addEventListener('change', () => Storage.setEnabled(box.dataset.enable, box.checked).catch(refresh));
    }
    await refresh();
  }

  // Stats change every few seconds while X is open. Redrawing the lists then would
  // throw away an edit in progress, so each list is redrawn only when it changed.
  const drawn = {};
  function changed(name, value) {
    const json = JSON.stringify(value);
    if (drawn[name] === json) return false;
    drawn[name] = json;
    return true;
  }

  // ---------- Sync and files ----------
  async function syncFromX(button, mode, messageId) {
    const label = button.querySelector('span') || button;
    const text = label.textContent;
    button.style.minWidth = `${button.offsetWidth}px`;
    button.disabled = true;
    label.textContent = 'Syncing...';
    try {
      const res = await chrome.runtime.sendMessage({ type: C.MESSAGES.START_X_SYNC, mode });
      if (!res?.ok) return say(messageId, res?.error || 'Failed to sync from X.', true);
      const removed = res.removed ? `, removed ${num(res.removed)}` : '';
      return say(messageId, `Synced ${plural(res.added, 'new word')} (${num(res.totalFound)} on X)${removed}.`);
    } catch {
      return say(messageId, 'Could not reach the background worker.', true);
    } finally {
      button.style.minWidth = '';
      button.disabled = false;
      label.textContent = text;
    }
  }

  function download(name, extension, text) {
    const type = extension === 'json' ? 'application/json' : 'text/plain';
    const url = URL.createObjectURL(new Blob([text], { type }));
    el('a', { href: url, download: `${name}-${new Date().toISOString().slice(0, 10)}.${extension}` }).click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  const downloadBackup = (state) => download('smart-mute-backup', 'json', exportBackup({
    rules: state.x.rules,
    blacklist: state.tags.blacklist,
    whitelist: state.tags.whitelist,
  }));

  root.SMART_MUTE_UI = Object.freeze({
    TARGET_LABELS, MATCH_LABELS,
    $, all, el, fill, say, onSubmit, confirmClick, num, plural, tally, lastSynced,
    changeRules, changeTags, addRule, addTagsFrom, removeRule,
    ruleSwitch, ruleText, tagChip, noTags, empty,
    watch, changed, syncFromX, download, downloadBackup,
  });
})(globalThis);
