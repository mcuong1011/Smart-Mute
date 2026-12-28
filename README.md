# Smart Mute

A Chromium extension (Chrome, Edge, Brave 120 or later) with two lists:

- **X posts**: hides posts on x.com by word, emoji, author name or @handle.
- **Image tags**: blurs posts on image boards by tag, with a whitelist for exceptions.

It replaces two older extensions, BlackList Tags and X Smart Mute.

## Features

### X posts

- Match by substring, whole word or regex, with optional case sensitivity.
- Check the post text, the author, or both. Quoted posts and emoji are included.
- Matching posts disappear without leaving a gap.
- Import the muted words you already have on X with **Sync from X**.
- Add many rules at once, then search, filter, edit or switch them off one by one.

### Image tags

- Blurs posts with a blacklisted tag. Hover to see them more clearly.
- A post with a whitelisted tag is never blurred, even if it also has blacklisted tags.
- Matches the whole tag: `cat` does not match `cat_ears`.
- Works on danbooru.donmai.us, e621.net, gelbooru.com, rule34.xxx, safebooru.org, konachan.com and yande.re.

### Both lists

- Changes apply to open pages at once, including posts loaded while scrolling.
- The toolbar badge shows how many posts are hidden or blurred on the page.
- Each list has its own switch, and one backup file holds everything.

## Install

1. Open `chrome://extensions` (`brave://extensions` in Brave, `edge://extensions` in Edge).
2. Turn on **Developer mode**.
3. Click **Load unpacked** and select the `smart-mute` folder.
4. Reload the X and image board pages that are already open.

After changing or updating the code, click the reload icon on the extension's card and reload open pages.

### Moving from BlackList Tags or X Smart Mute

The browser treats Smart Mute as a new extension, so the old lists do not appear by themselves.

1. In each old extension, export a JSON file. **Do this before removing it**, because removing an extension deletes its lists.
2. In Smart Mute, open **⋯ → Import JSON** and choose the file. Repeat for each file.
3. Remove the old extensions. Two of them running on the same page work against each other.

## Use

Click the toolbar icon. The popup opens on the list that belongs to the current page.

- **Add**: type a word or tag and press Enter. For image tags, choose **Blacklist** or **Whitelist** first.
- **Gear icon**: opens the full manager, with bulk add, rule editing, statistics and backup.
- **⋯**: exports or imports a backup.

**Sync from X** opens your muted words page on X and reads it, so you must be signed in. *Merge* only adds words. *Replace* also deletes earlier synced words that are no longer on X. Rules you added yourself are always kept.

### Hide image posts instead of blurring them

Add this with a user style extension such as Stylebot:

```css
.blacklist-tags-hidden {
  display: none !important;
}
```

## Backup files

**Export JSON** saves every list:

```json
{
  "app": "Smart Mute",
  "version": 1,
  "exportedAt": "2026-01-01T00:00:00.000Z",
  "rules": [
    { "pattern": "crypto", "target": "both", "matchType": "whole_word", "caseSensitive": false, "enabled": true, "source": "manual" }
  ],
  "blacklist": ["comic"],
  "whitelist": ["favourite_artist"]
}
```

- `target` is `both`, `content` or `author`.
- `matchType` is `substring`, `whole_word` or `regex`.

Import also accepts exports from the two older extensions, and TXT files with one entry per line. Importing only adds entries and skips the ones you already have.

## Permissions and data

- `storage` keeps your lists. `tabs` lets the popup see which page is open, and lets Sync from X open the X settings page.
- The extension runs only on X and the image boards listed above.
- It has no server and sends nothing anywhere. Tags are in the browser's sync storage. X rules and statistics stay on this computer.

## Development

```bash
npm install
npm test
```

| Folder | Contents |
|---|---|
| `background/` | Service worker: badge, statistics, X sync |
| `x/` | X posts: matching, reading the page, rules, X sync |
| `tags/` | Image tags: matching, reading the page, list storage |
| `shared/` | Constants, site list, storage, backup files |
| `ui/`, `popup/`, `options/` | Shared look and helpers, popup, options page |
| `tests/` | Unit tests (Vitest) |

`key` in `manifest.json` gives the extension the same ID wherever the folder is. Removing or changing it makes the browser treat Smart Mute as a new extension with empty lists.

### Adding an image board

1. Add the host to `content_scripts` in `manifest.json` and to `BOARD_HOSTS` in `shared/sites.js`. A test fails if the two differ.
2. Add an entry to `SITE_CONFIGS` in `tags/content-script.js` with the selector for a post and where its tags are.
3. Update the number of image boards shown in `popup/popup.html`.

## License

MIT
