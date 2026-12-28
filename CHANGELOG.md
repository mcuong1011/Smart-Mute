# Changelog

All notable changes to **Smart Mute** (`smart-mute`) will be documented in this file.

Every change to this extension must bump `version` in `manifest.json` and `package.json` and add a corresponding entry here.

## [2.0.0] - 2026-12-23

### Added
- Unified extension combining X (Twitter) word/author muting with image board tag blurring (Danbooru, e621, Gelbooru, Rule34, Safebooru, Konachan, Yande.re).
- Tag whitelist support to override blacklisted tags when needed.
- Backup/restore JSON import & export and X mute list synchronization.
- Comprehensive Vitest suite covering rule matching, tag storage, DOM extraction, X sync, and backups.
