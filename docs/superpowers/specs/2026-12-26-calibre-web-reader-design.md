# Calibre-Web Android Reader — Design

Date: 2026-12-26
Status: Approved by owner (personal use, public GitHub repo)

## Intent

The owner runs a personal Calibre-Web site (`https://book.caramel623.uk/`).
The web reader cannot do two things on an e-book tablet: page-turn with
hardware volume keys, and traditional vertical (top-to-bottom, right-to-left)
Chinese typesetting. This project is an Android app that connects to that
server over OPDS, downloads EPUBs for offline reading, and provides both.

## Goals

- Android app, minimum Android 8 (API 26), primarily tested on Android 11.
- Connect to Calibre-Web via its OPDS feed (`/opds`): browse/search shelves,
  show covers, download EPUBs to app-private storage, read offline.
- Paginated EPUB reader with:
  - Vertical mode default (`writing-mode: vertical-rl`), horizontal toggle.
  - Tap zones for page turn (direction follows writing mode).
  - Volume-key page turn, consumed so system volume does not change.
  - Volume-key direction setting: default volume-up = previous page,
    volume-down = next page; a settings toggle reverses the mapping.
  - Font size, line-height/spacing, margins, background theme.
  - Table of contents navigation.
  - Reading progress remembered locally per book (EPUB CFI + fraction).
- Google Fonts (Traditional Chinese) for typography:
  - Body default `Noto Serif TC` (400/600).
  - UI `Noto Sans TC`.
  - Optional body alternative `LXGW WenKai TC`.
  - Loaded from Google Fonts CSS2 with `display=swap`; system
    `Noto Serif/CJK TC` fallback when offline. No bundled font files in v1.
- Public GitHub repository, MIT licensed. No personal server URL, account,
  or password hardcoded; the user enters them in the app's server settings.
  `testbook/` (copyrighted sample EPUBs) is gitignored and never committed.

## Non-goals

- Changing the Calibre-Web server or scraping its web UI.
- Editing/uploading books, library management, metadata editing.
- Multi-device progress sync (local progress only in v1).
- iOS (hardware volume-key interception is not legitimately available there).
- Polyfills for very old WebViews (see Risks).

## Constraints

- Single user (the owner), sideloaded APK, no Play Store target requirements
  beyond a sane `targetSdk`.
- Book corpus is Traditional Chinese light novels in reflowable EPUB form.
  Verified samples in `testbook/` (local only, not committed):
  4 books, 200 KB–5 MB, ~100k–190k characters each, `zh-Hant`/`zh-TW`,
  no fixed layout, minimal or no CSS, no inline styles. One book embeds
  fonts (`DFPHeiBold-B5` etc. via `@font-face`) and heading classes that
  must survive the vertical-mode override.
- Server is reached over HTTPS with HTTP Basic auth (OPDS standard).
  Optional cleartext (`http://` LAN servers) support via Android network
  security config.

## Approaches considered

### A. Existing OPDS reader apps (KOReader / Moon+ / Librera)
Zero development; connect to `/opds` and test their volume-key and vertical
settings. Rejected as the final answer because vertical-mode quality and
Traditional Chinese typography control are at the mercy of each app, but
recommended as a 1-hour sanity check before building (phase 0).

### B. Capacitor + foliate-js + native volume-key plugin (chosen)
One TypeScript web app packaged by Capacitor for Android; foliate-js does
EPUB pagination, TOC, and CFI progress; vertical layout is injected CSS
(`writing-mode: vertical-rl; text-orientation: mixed`); a small Java
Capacitor plugin intercepts `KEYCODE_VOLUME_UP/DOWN` in the reading
activity and forwards page-turn events to JS. Fastest path to full control
of vertical typesetting; iOS could reuse the web app later (without
volume keys).

### C. Native Kotlin + Readium
Most standards-complete EPUB engine, Android-only, and vertical-mode still
needs custom CSS injection into Readium's renderer. Highest cost for no
benefit at this corpus size. Rejected.

## Design details

### Screens
1. **Server settings** — base URL, username, password; "test connection"
   fetches the OPDS root. Stored in app-private preferences.
2. **Bookshelf** — OPDS acquisition feed entries (title, author, cover,
   download link), search box using the feed's search link, pagination.
   Downloaded books listed with local progress.
3. **Reader** — foliate-js paginated view; tap left/right thirds to turn
   (sides swap in vertical mode); centre tap toggles the reader toolbar
   (TOC, font/spacing/theme, vertical/horizontal, volume-key invert,
   back). Progress saved on every relocate event.
4. **Reader settings** may live inside the reader toolbar (v1) to avoid
   extra screens.

### OPDS client
- Fetch XML with `Authorization: Basic ...` header; parse with `DOMParser`.
- Respect feed links (`next`, `search`); extract entry id, title, authors,
  cover link thumbnail, EPUB acquisition link.
- Book identity for progress/cache: OPDS entry id if present, else hash of
  the download URL.

### Storage
- Downloaded EPUBs: app-private files directory via Capacitor Filesystem.
- Index (book id → file path, title, cover cache path, CFI, fraction,
  settings): a JSON file / Capacitor Preferences. No database in v1.
- Credentials: app-private storage only; never logged, never in repo.

### Reader / vertical typesetting
- Renderer flow: paginated. Injected user stylesheet overrides body font,
  margins, and line-height for vertical comfort; original book CSS stays
  underneath so embedded-font headings keep working.
- Vertical: `writing-mode: vertical-rl`, `text-orientation: mixed`
  (latin/digits sideways, CJK upright). Horizontal: `writing-mode: horizontal-tb`.
- Images (chapter illustrations): constrain to page width in horizontal,
  page height in vertical; phase 0 spike verifies with the illustrated
  sample book.
- Theming via CSS variables: paper / sepia / night backgrounds.

### Volume keys
- Capacitor plugin (Java): overrides key dispatch in the host activity.
  When the reader enables it (JS call), `KEYCODE_VOLUME_UP` /
  `KEYCODE_VOLUME_DOWN` are consumed (return true — system volume
  untouched) and forwarded to JS as `prev`/`next` page events.
- Mapping setting `invertVolumeKeys` (default false):
  - false → volume-up = previous page, volume-down = next page.
  - true → volume-up = next page, volume-down = previous page.
- Plugin disabled automatically outside the reader screen.

### Platform compatibility
- `minSdk 26` (Android 8), `targetSdk` latest stable at build time.
- Capacitor 7 supports API 26+. App-private storage needs no runtime
  permissions on API 26+.
- Requires a reasonably modern WebView (Chrome 90+ equivalent JS support)
  for foliate-js; not polyfilled in v1.

## Phases

- **Phase 0 — Spike (exit criteria before real build)**
  1. Try one existing OPDS app (approach A) for 1 hour; note gaps.
  2. foliate-js renders each sample book; vertical mode checked by eye:
     punctuation, latin runs, illustrations, the embedded-font book.
  3. Volume-key plugin prototype turns a page on the Android 11 device
     and an API 26 emulator.
- **Phase 1 — MVP**:Capacitor project, server settings + OPDS shelf/search,
  download + offline cache, reader (vertical default, tap zones, volume
  keys with invert setting, TOC, themes, fonts, local CFI progress),
  `testbook/` gitignored, README with sideload instructions.
- **Phase 2 — Polish (only if requested)**: progress sync, shelf/favorites,
  bundled subset fonts for offline, Android 8 real-device tuning.

## Risks

- Vertical breakage in individual books (embedded fonts, rigid CSS):
  mitigated by phase 0 spike on all 4 sample books; per-book horizontal
  toggle is the escape hatch.
- Old WebView on Android 8 e-ink devices without updates: foliate-js may
  not run. Accept for v1; revisit with a fallback renderer only if needed.
- Google Fonts needs network on first load; offline falls back to system
  fonts (cosmetic, not blocking).
- OPDS auth/session quirks per Calibre-Web config: validate against the
  owner's live server in phase 0.

## Builder's discretion (settled here, not blocking)

- Exact foliate-js vendoring (pinned npm/git source) and version.
- Cover thumbnail caching strategy (Filesystem cache dir).
- `targetSdk` exact value at scaffold time.
