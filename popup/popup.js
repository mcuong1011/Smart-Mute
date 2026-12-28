/*
 * Popup: opens on the list that belongs to the current page, with quick add,
 * search and per-list switches.
 */
(function () {
  'use strict';

  const C = globalThis.XSM_CONSTANTS;
  const { moduleForUrl } = globalThis.SMART_MUTE_SITES;
  const { normalizeTag } = globalThis.BlackListTagsCore;
  const UI = globalThis.SMART_MUTE_UI;
  const { $, all, el } = UI;

  const page = { tabId: null, module: null, count: null }; // count stays null until the page answers
  let picked = 'x';
  let tagList = 'blacklist';
  let state = null;

  function drawRules() {
    const query = $('pop-x-find').value.trim().toLowerCase();
    const shown = state.x.rules.filter((rule) => rule.pattern.toLowerCase().includes(query));
    $('pop-x-shown').textContent = UI.plural(shown.length, 'rule');

    const rows = shown.map((rule) => {
      const remove = el('button', { type: 'button', className: 'x', textContent: '×', ariaLabel: `Delete rule ${rule.pattern}` });
      remove.addEventListener('click', () => UI.removeRule(rule, 'pop-x-msg'));
      return el('li', { className: `rule${rule.enabled ? '' : ' off'}` }, UI.ruleSwitch(rule, 'pop-x-msg'), UI.ruleText(rule), remove);
    });
    if (!rows.length) {
      rows.push(state.x.rules.length
        ? UI.empty('No matching rules', 'Try another word.')
        : UI.empty('No mute rules yet', 'Add a word, emoji or @handle above, or sync from X.'));
    }
    UI.fill($('pop-rules'), rows);
  }

  function drawTags() {
    const query = normalizeTag($('pop-tag-find').value);
    const list = state.tags[tagList];
    const shown = list.filter((tag) => tag.includes(query));
    $('pop-tag-shown').textContent = UI.plural(shown.length, 'tag');

    const chips = shown.map((tag) => UI.tagChip(tag, 'pop-tag-msg', tagList));
    if (!chips.length) chips.push(UI.noTags(tagList, list));
    UI.fill($('pop-tags'), chips);
  }

  function drawTagList() {
    for (const button of all('[data-list]')) button.ariaPressed = String(button.dataset.list === tagList);
    $('pop-tag-hint').textContent = tagList === 'blacklist' ? 'Blurred until you hover' : 'Never blurred';
    $('pop-tag-input').ariaLabel = `Tag to ${tagList}`;
    $('pop-tag-find').placeholder = `Search ${tagList}...`;
    $('pop-tag-find').ariaLabel = `Search ${tagList}`;
  }

  function noteText() {
    if (!page.module) return 'Smart Mute does not run on this page. You can still edit your lists.';
    if (!state[picked].enabled) return `Paused. ${picked === 'x' ? 'X posts are' : 'Image board posts are'} shown as normal.`;
    if (page.module === picked && page.count === null) return 'Reload this page once so Smart Mute can run on it.';
    return '';
  }

  function drawPage() {
    $('pop-tab').textContent = page.module === picked && page.count !== null ? UI.num(page.count) : '–';
    const note = noteText();
    $('pop-note').textContent = note;
    $('pop-note').hidden = !note;
  }

  function draw() {
    const isX = picked === 'x';
    for (const card of all('.mod')) {
      card.classList.toggle('sel', card.dataset.mod === picked);
      card.querySelector('button').ariaPressed = String(card.dataset.mod === picked);
    }
    for (const panel of all('[data-panel]')) panel.hidden = panel.dataset.panel !== picked;
    for (const box of all('[data-enable]')) box.checked = state[box.dataset.enable].enabled;

    $('pop-total').textContent = UI.num(isX ? state.x.stats.totalHidden : state.tags.totalHidden);
    $('pop-count-label').textContent = isX ? 'Active rules' : 'Blacklisted';
    $('pop-count').textContent = UI.num(isX ? state.x.rules.filter((rule) => rule.enabled).length : state.tags.blacklist.length);
    $('pop-manage').href = `../options/options.html#${picked}`;
    $('pop-sync').title = UI.lastSynced(state.x.lastSyncAt);
    drawPage();

    if (UI.changed('rules', state.x.rules)) drawRules();
    drawTagList();
    if (UI.changed('tags', [tagList, state.tags[tagList]])) drawTags();
  }

  async function findPage() {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    page.module = moduleForUrl(tab?.url);
    if (!page.module) return;
    page.tabId = tab.id;
    picked = page.module;
    try {
      const res = await chrome.tabs.sendMessage(tab.id, { type: C.MESSAGES.GET_TAB_STATS });
      if (Number.isFinite(res?.count)) page.count = res.count;
    } catch {
      // The page was opened before the extension was installed or reloaded
    }
  }

  // Pages report a new count to the service worker; the popup hears the same message
  chrome.runtime.onMessage.addListener((message, sender) => {
    if (message?.type !== C.MESSAGES.TAB_STATS_UPDATE || page.tabId === null || sender.tab?.id !== page.tabId) return;
    page.count = message.count;
    if (state) drawPage();
  });

  function bindMenu() {
    const button = $('more');
    const menu = $('more-menu');
    const items = [...menu.children];
    const toggle = (open, focus) => {
      menu.hidden = !open;
      button.ariaExpanded = String(open);
      focus?.focus();
    };

    button.addEventListener('click', () => (menu.hidden ? toggle(true, items[0]) : toggle(false)));
    button.addEventListener('keydown', (event) => {
      if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
      event.preventDefault();
      toggle(true, items.at(event.key === 'ArrowDown' ? 0 : -1));
    });
    menu.addEventListener('click', () => toggle(false, button));
    menu.addEventListener('keydown', (event) => {
      const i = items.indexOf(document.activeElement);
      const target = {
        ArrowDown: (i + 1) % items.length,
        ArrowUp: (i - 1 + items.length) % items.length,
        Home: 0,
        End: items.length - 1,
      }[event.key];
      if (target !== undefined) {
        event.preventDefault();
        items[target].focus();
      }
      if (event.key === 'Escape') {
        event.preventDefault(); // Escape would also close the popup
        toggle(false, button);
      }
      if (event.key === 'Tab') toggle(false);
    });
    document.addEventListener('pointerdown', (event) => {
      if (!event.target.closest('.tools')) toggle(false);
    });
  }

  function bind() {
    bindMenu();
    for (const button of all('[data-pick]')) {
      button.addEventListener('click', () => {
        picked = button.dataset.pick;
        draw();
      });
    }

    for (const button of all('[data-list]')) {
      button.addEventListener('click', () => {
        tagList = button.dataset.list;
        draw();
      });
    }

    const targets = [...$('pop-target').children];
    for (const button of targets) {
      button.addEventListener('click', () => targets.forEach((other) => { other.ariaPressed = String(other === button); }));
    }
    $('pop-case').addEventListener('click', () => { $('pop-case').ariaPressed = String($('pop-case').ariaPressed !== 'true'); });

    UI.onSubmit('pop-x-form', () => UI.addRule($('pop-x-input'), 'pop-x-msg', {
      target: targets.find((button) => button.ariaPressed === 'true').dataset.v,
      matchType: $('pop-type').value,
      caseSensitive: $('pop-case').ariaPressed === 'true',
    }));
    UI.onSubmit('pop-tag-form', () => UI.addTagsFrom($('pop-tag-input'), 'pop-tag-msg', tagList, state.tags));
    $('pop-x-find').addEventListener('input', drawRules);
    $('pop-tag-find').addEventListener('input', drawTags);

    $('pop-sync').addEventListener('click', () => UI.syncFromX($('pop-sync'), C.SYNC_MODES.MERGE, 'pop-x-msg'));
    $('pop-export').addEventListener('click', () => UI.downloadBackup(state));
    // A file dialog closes the popup before the file arrives, so importing happens in the options page
    $('pop-import').addEventListener('click', () => chrome.tabs.create({ url: chrome.runtime.getURL('options/options.html#backup') }));
  }

  async function init() {
    await findPage();
    await UI.watch((next) => {
      state = next;
      draw();
    });
    bind();
  }

  init();
})();
