/*
 * One backup file for all lists. Import also accepts the files exported by
 * BlackList Tags and X Smart Mute before the merge. Pure functions, no chrome APIs.
 */
(function (root) {
  'use strict';

  const Rules = root.XSM_RULES_STORE;
  const Tags = root.SMART_MUTE_TAGS;

  const TAG_LISTS = ['blacklist', 'whitelist'];

  function exportBackup({ rules, blacklist, whitelist }) {
    return JSON.stringify(
      { app: 'Smart Mute', version: 1, exportedAt: new Date().toISOString(), rules: Rules.exportRules(rules), blacklist, whitelist },
      null,
      2
    );
  }

  const count = (res) => ({ added: res.added, skipped: res.skipped, invalid: res.errors ? res.errors.length : 0 });

  function parseJson(text) {
    try {
      const data = JSON.parse(text);
      return data && typeof data === 'object' ? data : null; // "2024" alone is a line of text
    } catch {
      return null;
    }
  }

  /**
   * Add the contents of a file to the current lists. Never removes anything.
   * @param {{ rules: object[], blacklist: string[], whitelist: string[] }} current
   * @param {string} fileName
   * @param {string} text
   * @param {'x' | 'blacklist' | 'whitelist'} textTarget list that receives the lines of a plain text file
   * @returns {{ error?: string, rules: object[], blacklist: string[], whitelist: string[], counts: object }}
   *   `counts` has an entry for each list, null when the file has nothing for that list
   */
  function importFile(current, fileName, text, textTarget) {
    const result = {
      rules: current.rules,
      blacklist: current.blacklist,
      whitelist: current.whitelist,
      counts: { x: null, blacklist: null, whitelist: null },
    };
    const useRules = (res) => {
      result.rules = res.rules;
      result.counts.x = count(res);
    };
    const useTags = (list, names) => {
      const res = Tags.addTags(current[list], names);
      result[list] = res.list;
      result.counts[list] = count(res);
    };

    const data = parseJson(text);
    if (!data) {
      if (/\.json$/i.test(fileName)) return { ...result, error: 'This JSON file cannot be read.' };
      if (textTarget === 'x') useRules(Rules.importRulesFromText(current.rules, text));
      else useTags(textTarget, Tags.parseTags(text));
      return result;
    }

    for (const list of TAG_LISTS) {
      if (Array.isArray(data[list]) && data[list].length) useTags(list, data[list].map(String));
    }
    const rules = Rules.importRulesFromJson(current.rules, text);
    if (rules.ok) useRules(rules);
    if (!Object.values(result.counts).some(Boolean)) {
      return { ...result, error: 'No X rules or image tags found in this file.' };
    }
    return result;
  }

  root.SMART_MUTE_BACKUP = Object.freeze({ exportBackup, importFile });
})(globalThis);
