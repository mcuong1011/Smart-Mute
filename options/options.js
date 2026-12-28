/*
 * Options page: full management of X rules and image tags, plus backup and restore.
 */
(function () {
  'use strict';

  const Rules = globalThis.XSM_RULES_STORE;
  const Storage = globalThis.SMART_MUTE_STORAGE;
  const { BOARD_HOSTS } = globalThis.SMART_MUTE_SITES;
  const { normalizeTag } = globalThis.BlackListTagsCore;
  const { importFile } = globalThis.SMART_MUTE_BACKUP;
  const UI = globalThis.SMART_MUTE_UI;
  const { $, all, el } = UI;

  const FILTERS = [['all', 'All'], ['both', 'Both'], ['content', 'Content'], ['author', 'Author'], ['x-sync', 'X synced']];
  const SECTIONS = ['x', 'tags', 'backup'];
  const TAG_LISTS = [['blacklist', 'Blacklist'], ['whitelist', 'Whitelist']];

  let state = null;
  let section = 'x';
  let filter = 'all';
  let tagList = 'blacklist';
  let editing = null;

  // ---------- X rules ----------
  function stopEditing() {
    editing = null;
    drawRules();
  }

  function select(label, options, value) {
    const node = el('select', { ariaLabel: label }, ...Object.entries(options).map(([v, text]) => el('option', { value: v, textContent: text })));
    node.value = value;
    return node;
  }

  function editForm(rule) {
    const pattern = el('input', { type: 'text', value: rule.pattern, ariaLabel: 'Pattern' });
    const target = select('Target', UI.TARGET_LABELS, rule.target);
    const matchType = select('Match type', UI.MATCH_LABELS, rule.matchType);
    const caseSensitive = el('input', { type: 'checkbox', checked: rule.caseSensitive });
    const error = el('p', { className: 'msg bad', role: 'alert', hidden: true });
    const cancel = el('button', { type: 'button', className: 'btn alt', textContent: 'Cancel' });
    cancel.addEventListener('click', stopEditing);

    const form = el('form', { className: 'edit', noValidate: true }, pattern, target, matchType,
      el('div', { className: 'line wrap' },
        el('label', { className: 'check' }, caseSensitive, 'Case-sensitive (Aa)'),
        el('button', { className: 'btn main', textContent: 'Save' }),
        cancel),
      error);
    form.addEventListener('keydown', (event) => { if (event.key === 'Escape') stopEditing(); });
    form.addEventListener('submit', async (event) => {
      event.preventDefault();
      const res = await UI.changeRules((rules) => Rules.updateRule(rules, rule.id, {
        pattern: pattern.value,
        target: target.value,
        matchType: matchType.value,
        caseSensitive: caseSensitive.checked,
      }));
      if (res.ok) {
        state.x.rules = res.rules;
        stopEditing();
      } else {
        error.textContent = res.error;
        error.hidden = false;
      }
    });
    return form;
  }

  function ruleRow(rule) {
    if (editing === rule.id) return el('li', { className: 'rule' }, editForm(rule));
    const edit = el('button', { type: 'button', className: 'act', textContent: 'Edit', ariaLabel: `Edit rule ${rule.pattern}` });
    const remove = el('button', { type: 'button', className: 'act del', textContent: 'Delete', ariaLabel: `Delete rule ${rule.pattern}` });
    edit.addEventListener('click', () => {
      editing = rule.id;
      drawRules();
      $('opt-rules').querySelector('.edit input').focus();
    });
    remove.addEventListener('click', () => UI.removeRule(rule, 'one-msg'));
    return el('li', { className: `rule${rule.enabled ? '' : ' off'}` }, UI.ruleSwitch(rule, 'one-msg'), UI.ruleText(rule), edit, remove);
  }

  function drawRules() {
    const { rules } = state.x;
    const inFilter = (kind) => (rule) => kind === 'all' || rule.target === kind || rule.source === kind;
    const query = $('opt-x-find').value.trim().toLowerCase();

    UI.fill($('opt-filters'), FILTERS.map(([kind, label]) => {
      const button = el('button', { type: 'button', textContent: `${label} ${rules.filter(inFilter(kind)).length}`, ariaPressed: String(kind === filter), key: kind });
      button.addEventListener('click', () => {
        filter = kind;
        drawRules();
      });
      return button;
    }));

    const rows = rules.filter(inFilter(filter)).filter((rule) => rule.pattern.toLowerCase().includes(query)).map(ruleRow);
    if (!rows.length) {
      rows.push(rules.length
        ? UI.empty('No matching rules', 'Try another search or filter.')
        : UI.empty('No mute rules yet', 'Add your first rule, or sync your muted words from X.'));
    }
    UI.fill($('opt-rules'), rows);
  }

  // ---------- Image tags ----------
  function showTagList(name) {
    tagList = name;
    draw();
  }

  function drawTagList() {
    UI.fill($('opt-lists'), TAG_LISTS.map(([name, label]) => {
      const button = el('button', { type: 'button', textContent: `${label} ${UI.num(state.tags[name].length)}`, ariaPressed: String(name === tagList), key: name });
      button.addEventListener('click', () => showTagList(name));
      return button;
    }));
    $('tags-to').value = tagList;
    $('opt-tag-find').placeholder = `Search ${tagList}...`;
    $('opt-tag-find').ariaLabel = `Search ${tagList}`;
  }

  function drawTags() {
    const list = state.tags[tagList];
    const query = normalizeTag($('opt-tag-find').value);
    const groups = new Map();
    for (const tag of list.filter((t) => t.includes(query))) {
      const letter = /^[a-z]/.test(tag) ? tag[0].toUpperCase() : '#';
      if (!groups.has(letter)) groups.set(letter, []);
      groups.get(letter).push(tag);
    }

    const sections = [...groups].map(([letter, tags]) => el('section', {},
      el('h3', { textContent: letter }),
      el('div', { className: 'chips' }, ...tags.map((tag) => UI.tagChip(tag, 'tags-msg', tagList)))));
    if (!sections.length) sections.push(UI.noTags(tagList, list));
    UI.fill($('opt-tags'), sections);
    $('clear-tags').hidden = !list.length;
  }

  // ---------- Page ----------
  function drawSection() {
    for (const tab of all('[role=tab]')) {
      const on = tab.dataset.sec === section;
      tab.ariaSelected = String(on);
      tab.tabIndex = on ? 0 : -1;
      $(`sec-${tab.dataset.sec}`).hidden = !on;
    }
  }

  function draw() {
    const { x, tags } = state;
    for (const box of all('[data-enable]')) box.checked = state[box.dataset.enable].enabled;
    $('nav-x').textContent = x.enabled ? UI.num(x.rules.length) : 'Paused';
    $('nav-tags').textContent = tags.enabled ? UI.num(tags.blacklist.length) : 'Paused';
    $('opt-hidden').textContent = UI.num(x.stats.totalHidden);
    $('opt-content').textContent = UI.num(x.stats.byReason.content);
    $('opt-author').textContent = UI.num(x.stats.byReason.author);
    $('opt-active').textContent = UI.num(x.rules.filter((rule) => rule.enabled).length);
    $('opt-blurred').textContent = UI.num(tags.totalHidden);
    $('opt-blacklist').textContent = UI.num(tags.blacklist.length);
    $('opt-whitelist').textContent = UI.num(tags.whitelist.length);
    $('exp-x').textContent = UI.plural(x.rules.length, 'X rule');
    $('exp-blacklist').textContent = UI.plural(tags.blacklist.length, 'blacklisted tag');
    $('exp-whitelist').textContent = UI.plural(tags.whitelist.length, 'whitelisted tag');
    $('sync-status').textContent = UI.lastSynced(x.lastSyncAt);

    if (UI.changed('rules', x.rules)) drawRules();
    drawTagList();
    if (UI.changed('tags', [tagList, tags[tagList]])) drawTags();
  }

  async function runImport(file) {
    if (!file) return;
    const text = await file.text();
    // Runs again on the saved lists while they are locked, so an edit made meanwhile is kept
    const read = (current) => importFile({ rules: [], blacklist: [], whitelist: [], ...current }, file.name, text, $('txt-to').value);

    const { error, counts } = read({});
    if (error) {
      UI.say('io-msg', error, true);
      return;
    }
    const report = [];
    for (const [name, noun] of [['blacklist', 'blacklisted tag'], ['whitelist', 'whitelisted tag']]) {
      if (!counts[name]) continue;
      const res = await UI.changeTags(name, (list) => {
        const next = read({ [name]: list });
        return { list: next[name], ...next.counts[name] };
      });
      report.push(res.error || UI.tally(res, noun));
    }
    if (counts.x) {
      const res = await UI.changeRules((rules) => {
        const next = read({ rules });
        return { rules: next.rules, ...next.counts.x };
      });
      report.push(res.error || UI.tally(res, 'X rule'));
    }
    UI.say('io-msg', report.join(' '), report.some((line) => line.startsWith('Could not save')));
  }

  function showSectionFromUrl() {
    const wanted = location.hash.slice(1);
    section = SECTIONS.includes(wanted) ? wanted : 'x';
    drawSection();
  }

  function bindTabs() {
    const tabs = [...all('[role=tab]')];
    tabs.forEach((tab, i) => {
      tab.addEventListener('click', () => {
        history.replaceState(null, '', `#${tab.dataset.sec}`);
        showSectionFromUrl();
      });
      tab.addEventListener('keydown', (event) => {
        const step = { ArrowRight: 1, ArrowLeft: -1 }[event.key];
        if (!step) return;
        const next = tabs[(i + step + tabs.length) % tabs.length];
        next.click();
        next.focus();
      });
    });
    window.addEventListener('hashchange', showSectionFromUrl);
  }

  function bindX() {
    UI.onSubmit('one-form', () => UI.addRule($('one-pattern'), 'one-msg', {
      target: $('one-target').value,
      matchType: $('one-type').value,
      caseSensitive: $('one-case').checked,
    }));
    UI.onSubmit('bulk-form', async () => {
      const text = $('bulk-text').value;
      if (!text.trim()) return UI.say('bulk-msg', 'Enter at least one pattern.', true);
      const fields = { target: $('bulk-target').value, matchType: $('bulk-type').value, caseSensitive: $('bulk-case').checked };
      const res = await UI.changeRules((rules) => Rules.addBulkRules(rules, text, fields));
      if (res.error) return UI.say('bulk-msg', res.error, true);
      if (res.added) $('bulk-text').value = '';
      const nothingUsable = !res.added && res.errors.length > 0;
      return UI.say('bulk-msg', nothingUsable ? res.errors[0].error : UI.tally({ ...res, invalid: res.errors.length }, 'rule'), nothingUsable);
    });
    $('opt-sync').addEventListener('click', () => UI.syncFromX($('opt-sync'), $('sync-mode').value, 'sync-msg'));
    $('opt-x-find').addEventListener('input', drawRules);
    UI.confirmClick($('reset-x'), () => 'Confirm reset', () => Storage.updateX((x) => ({ ...x, stats: null })));
  }

  function bindTags() {
    $('sites').append(...BOARD_HOSTS.map((host) => el('li', { textContent: host })));
    UI.onSubmit('tags-form', () => UI.addTagsFrom($('tags-text'), 'tags-msg', tagList, state.tags));
    $('tags-to').addEventListener('change', () => showTagList($('tags-to').value));
    $('opt-tag-find').addEventListener('input', drawTags);
    UI.confirmClick($('reset-tags'), () => 'Confirm reset', Storage.resetBlurred);
    UI.confirmClick($('clear-tags'), () => `Delete ${UI.plural(state.tags[tagList].length, 'tag')}?`, async () => {
      const res = await UI.changeTags(tagList, () => ({ list: [] }));
      if (res.error) UI.say('tags-msg', res.error, true);
    });
  }

  function bindBackup() {
    $('export-json').addEventListener('click', () => UI.downloadBackup(state));
    $('export-x').addEventListener('click', () => UI.download('smart-mute-x-rules', 'txt', Rules.exportRulesToText(state.x.rules)));
    for (const button of all('[data-export]')) {
      const name = button.dataset.export;
      button.addEventListener('click', () => UI.download(`smart-mute-${name}`, 'txt', state.tags[name].join('\n')));
    }

    const drop = $('drop');
    drop.addEventListener('click', () => $('file').click());
    $('file').addEventListener('change', () => {
      runImport($('file').files[0]);
      $('file').value = '';
    });
    drop.addEventListener('dragover', (event) => {
      event.preventDefault();
      drop.classList.add('over');
    });
    drop.addEventListener('dragleave', () => drop.classList.remove('over'));
    drop.addEventListener('drop', (event) => {
      event.preventDefault();
      drop.classList.remove('over');
      runImport(event.dataTransfer.files[0]);
    });
  }

  async function init() {
    bindTabs();
    showSectionFromUrl();
    await UI.watch((next) => {
      state = next;
      draw();
    });
    bindX();
    bindTags();
    bindBackup();
  }

  init();
})();
