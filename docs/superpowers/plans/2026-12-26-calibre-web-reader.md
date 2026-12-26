# Calibre-Web Android Reader Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Android app that browses/downloads EPUBs from a personal Calibre-Web OPDS feed and reads them offline with vertical Chinese typesetting and volume-key page turns.

**Architecture:** Capacitor 7 wraps a vanilla-TypeScript/Vite web app. foliate-js renders paginated EPUBs; vertical layout is an injected stylesheet. OPDS XML is parsed in TS, books cache to app-private storage, progress is local CFI. A small Java Capacitor plugin consumes volume-key events in the reading activity and forwards them to JS.

**Tech Stack:** Capacitor 7, TypeScript, Vite, foliate-js (pinned vendored source), Capacitor Filesystem/Preferences, Vitest, Google Fonts CSS2 (Noto Serif TC / Noto Sans TC / LXGW WenKai TC).

**Spec:** `docs/superpowers/specs/2026-12-26-calibre-web-reader-design.md`

## Global Constraints

- `minSdk 26` (Android 8); primary test device Android 11 (API 30).
- Volume-key mapping setting `invertVolumeKeys`, default `false`:
  volume-up = previous page, volume-down = next page; `true` reverses.
- Vertical mode default ON: `writing-mode: vertical-rl`, `text-orientation: mixed`.
- No hardcoded server URL/credentials anywhere in source; user enters them in-app.
- `testbook/` and downloaded books are gitignored; MIT license; public repo.
- No server changes, no book upload/edit, no multi-device sync, no iOS.
- Fonts load from Google Fonts (`display=swap`); system font fallback offline.

## Review Focus

- Embedded-font book (sample: `testbook/我和女友的妹妹接吻了。 4 - 海空りく.epub`): vertical override must not blank its styled headings — Task 4 spike/manual check + stylesheet must not set `* { font-family }`.
- Download returns an HTML login/error page instead of an EPUB: downloader must reject non-ZIP payloads (Task 3 test with stubbed fetch).
- OPDS entries missing id/cover/download link: parser falls back to URL-hash id, omits absent fields (Task 2 tests).
- Volume keys pressed outside the reader, or while disabled: must reach the system normally (Task 5 manual check); invert mapping is unit-tested pure logic (Task 5).
- Book opened offline after download: reader opens from Filesystem cache without network (Task 6 manual check).
- Rapid relocate events during fast paging: progress saves are debounced (Task 4 test).

## File Structure

- `package.json`, `vite.config.ts`, `capacitor.config.ts` — build + Capacitor config (appId `uk.caramel623.calibrewebreader`, appName `Calibre Reader`).
- `index.html`, `src/main.ts` — single-page shell hosting three screens (settings / shelf / reader); screen switching only, no router.
- `src/opds.ts` — OPDS fetch (Basic auth) + XML parsing. Pure parser exported for tests.
- `src/store.ts` — settings + book index (Preferences-backed JSON), debounced progress writes.
- `src/download.ts` — EPUB download to Filesystem cache with ZIP-magic validation.
- `src/reader.ts` — foliate-js wrapper: open, vertical/horizontal stylesheet, themes, tap zones, TOC, CFI progress callbacks.
- `src/fonts.css` — Google Fonts imports + CSS variables for themes/fonts.
- `src/volume.ts` — JS side of the volume plugin: pure key-mapping function + Capacitor bridge calls.
- `android/app/src/main/java/uk/caramel623/calibrewebreader/VolumeKeysPlugin.java` — native plugin; `MainActivity.java` registers it.
- `tests/opds.test.ts`, `tests/download.test.ts`, `tests/volume.test.ts`, `tests/fixtures/opds-feed.xml` — Vitest unit tests (sanitized synthetic fixture, no real server data).
- `.gitignore` — `testbook/`, `node_modules/`, Android build output, local books.
- `README.md` — setup, sideload build instructions.

---

### Task 1: Phase-0 spike + Capacitor scaffold

**Files:**
- Create: `package.json`, `vite.config.ts`, `capacitor.config.ts`, `index.html`, `src/main.ts`, `.gitignore`, `SPIKE.md`
- Create (generated): `android/` via `npx cap add android`

**Interfaces:**
- Produces: buildable web shell served by Vite; `android/` project with `minSdk 26`; spike verdicts in `SPIKE.md`.

- [ ] **Step 1: Scaffold** Capacitor 7 + Vite vanilla-TS; `npx cap add android`; set `minSdk 26` in `android/variables.gradle` (or app `build.gradle`); `targetSdk` = latest stable.
- [ ] **Step 2: Spike vertical** — minimal page loads a local sample EPUB (from gitignored `testbook/`) into foliate-js, applies `writing-mode: vertical-rl; text-orientation: mixed` stylesheet; open all 4 sample books, eyeball punctuation, latin runs, illustrations, embedded-font headings. Also confirm the pinned foliate-js build's CFI restore API (`goTo` with a saved CFI from a `relocate` event) and record the exact call in `SPIKE.md` for Task 4. Record per-book verdict in `SPIKE.md`.
- [ ] **Step 3: Spike device** — if an existing OPDS app is handy, 1-hour check per spec; record gaps in `SPIKE.md`.
- [ ] **Step 4: Verify** `npm run build` succeeds; `npx cap sync android` succeeds.
- [ ] **Step 5: Commit** `git add` scaffold files only (confirm `git status` shows no `testbook/`); `feat: scaffold Capacitor Android app + spike notes`.

**Exit criteria:** `SPIKE.md` says go/no-go per sample book for vertical mode. No-go on a book → it stays readable via horizontal toggle; no-go on all → stop and revisit spec.

### Task 2: OPDS parser + client

**Files:**
- Create: `src/opds.ts`, `tests/fixtures/opds-feed.xml`, `tests/opds.test.ts`
- Modify: `package.json` (add `vitest`, `test` script)

**Interfaces:**
- Produces: `interface OpdsEntry { id: string; title: string; authors: string[]; coverUrl?: string; downloadUrl?: string }`
- Produces: `interface OpdsFeed { title: string; nextUrl?: string; searchUrl?: string; entries: OpdsEntry[] }`
- Produces: `parseOpdsFeed(xml: string): OpdsFeed` — entry `id` falls back to hash of download URL when `<id>` absent; entries without download link kept with `downloadUrl` undefined.
- Produces: `fetchOpds(url: string, creds: {username: string; password: string}): Promise<OpdsFeed>` — Basic auth header, throws on non-2xx.

- [ ] **Step 1: Failing test** — fixture feed with 2 entries (one missing `<id>` and cover, one full, one `rel="next"` link, one search link); assert parsed fields and fallback id.
- [ ] **Step 2: Run** `npm test` — expect FAIL (module missing).
- [ ] **Step 3: Implement** `src/opds.ts` with `DOMParser`; link selection by `rel` (`next`, `search`, acquisition `application/epub+zip`, thumbnail `http://opds-spec.org/image/thumbnail`).
- [ ] **Step 4: Run** `npm test` — PASS.
- [ ] **Step 5: Commit** `feat: OPDS feed parser and client`.

### Task 3: Settings/book store + downloader

**Files:**
- Create: `src/store.ts`, `src/download.ts`, `tests/download.test.ts`
- Modify: `src/main.ts` (server-settings screen wired to store)

**Interfaces:**
- Consumes: `OpdsEntry` from Task 2.
- Produces: `interface Settings { serverUrl: string; username: string; password: string }`; `loadSettings(): Promise<Settings>`; `saveSettings(s: Settings): Promise<void>`.
- Produces: `interface BookRecord { id: string; title: string; authors: string[]; filePath?: string; cfi?: string; fraction?: number }`
- Produces: `upsertProgress(id: string, cfi: string, fraction: number): Promise<void>` (debounced 500 ms internally via `scheduleProgressSave`).
- Produces: `downloadBook(entry: OpdsEntry, creds): Promise<BookRecord>` — fetches `entry.downloadUrl`, rejects payloads whose first bytes are not `PK\x03\x04`, writes to Filesystem `books/<id>.epub`, upserts record.

- [ ] **Step 1: Failing tests** — stubbed fetch returning HTML bytes (`<html>…`) → `downloadBook` rejects; stubbed fetch returning `PK\x03\x04…` bytes → resolves and record has `filePath`; `upsertProgress` twice quickly → one write with latest CFI.
- [ ] **Step 2: Run** `npm test` — FAIL (modules missing).
- [ ] **Step 3: Implement** `src/store.ts` (Preferences JSON) and `src/download.ts` (Filesystem + magic check). Settings screen in `main.ts`: three inputs + save + test-connection (fetch OPDS root).
- [ ] **Step 4: Run** `npm test` — PASS.
- [ ] **Step 5: Commit** `feat: settings store and validated EPUB downloader`.

### Task 4: Reader (foliate-js, vertical CSS, tap zones, TOC, progress)

**Files:**
- Create: `src/reader.ts`, `src/fonts.css`
- Modify: `src/main.ts` (reader screen + toolbar), `index.html` (font links)

**Interfaces:**
- Consumes: `BookRecord`, `upsertProgress` from Task 3; foliate-js `<foliate-view>` (pinned vendored build from Task 1 spike).
- Produces: `interface ReaderPrefs { vertical: boolean; fontFamily: string; fontSize: number; theme: 'paper'|'sepia'|'night'; invertVolumeKeys: boolean }` (defaults: vertical `true`, `Noto Serif TC`, 18, `paper`, `false`).
- Produces: `openBook(container: HTMLElement, book: { blob: Blob; id: string }, prefs: ReaderPrefs, onProgress: (cfi: string, fraction: number) => void): Promise<ReaderHandle>`
- Produces: `ReaderHandle { prev(): void; next(): void; setVertical(on: boolean): void; applyPrefs(p: ReaderPrefs): void; toc(): {label: string; href: string}[]; destroy(): void }`
- Vertical stylesheet (exact core): `body { writing-mode: vertical-rl; text-orientation: mixed; font-family: var(--reader-font); line-height: 1.9; }` — never a universal `*` font rule (Review Focus #1).

- [ ] **Step 1: Manual spike check** — reopen each `testbook/` sample in the new reader at default prefs; confirm embedded-font headings still render (screenshot-free eyeball log in commit message).
- [ ] **Step 2: Implement** `openBook` (open blob, paginated flow, restore `cfi` via `goTo`), relocate listener → `onProgress` (store debounces), tap zones on container (left/right thirds; swapped when vertical), centre-tap toggles toolbar.
- [ ] **Step 3: Implement** themes via CSS variables in `fonts.css`; Google Fonts `<link>`s in `index.html` (Noto Serif TC 400/600, Noto Sans TC 400/600, LXGW WenKai TC 400).
- [ ] **Step 4: Verify** in browser (`npm run dev`) with a `testbook/` file via file-picker fallback if needed: vertical default, tap turns, TOC jump, progress restored after reload.
- [ ] **Step 5: Commit** `feat: foliate-js reader with vertical typesetting`.

### Task 5: Volume-key plugin (native + JS mapping)

**Files:**
- Create: `android/app/src/main/java/uk/caramel623/calibrewebreader/VolumeKeysPlugin.java`, `src/volume.ts`, `tests/volume.test.ts`
- Modify: `android/.../MainActivity.java` (register plugin), `src/main.ts` (reader enables/disables; toolbar toggle for `invertVolumeKeys`)

**Interfaces:**
- Produces (pure): `mapVolumeKey(key: 'up'|'down', invert: boolean): 'prev'|'next'` — `invert=false`: up→`prev`, down→`next`; `invert=true`: up→`next`, down→`prev`.
- Produces: `setVolumeKeysEnabled(enabled: boolean): Promise<void>` — Capacitor bridge to plugin method `setEnabled({enabled})`.
- Plugin contract: when enabled, activity consumes `KEYCODE_VOLUME_UP/DOWN` (returns true from `dispatchKeyEvent`, system volume untouched) and notifies JS event `volumeKey` with `{key: 'up'|'down'}`; disabled → events pass through untouched.

- [ ] **Step 1: Failing test** — assert all four `mapVolumeKey` combinations.
- [ ] **Step 2: Run** `npm test` — FAIL.
- [ ] **Step 3: Implement** pure mapping in `src/volume.ts`, then the Java plugin (extend `Plugin`, `@CapacitorPlugin(name="VolumeKeys")`, override activity key dispatch via plugin/bridge handling, listener notify), register in `MainActivity`.
- [ ] **Step 4: Run** `npm test` — PASS. Build: `npx cap sync android && cd android && ./gradlew assembleDebug` — APK produced.
- [ ] **Step 5: Manual check (Android 11 device + API 26 emulator)** — in reader: volume keys turn pages per mapping, system volume unchanged; toggle invert in toolbar → mapping flips; outside reader → volume keys adjust volume normally.
- [ ] **Step 6: Commit** `feat: volume-key page turn with invert setting`.

### Task 6: Bookshelf/search UI + offline finish

**Files:**
- Modify: `src/main.ts` (shelf screen: entry list, covers, download button/state, search box, next-page), `src/reader.ts` only if wiring requires
- Modify: `README.md`

**Interfaces:**
- Consumes: `fetchOpds`, `parseOpdsFeed` (Task 2), `downloadBook`/`loadSettings` (Task 3), `openBook` (Task 4).
- Produces: shelf lists feed entries; tapping undownloaded entry downloads then opens; downloaded entries open from cache and show saved fraction; search uses feed `searchUrl` template (`{searchTerms}` substitution).

- [ ] **Step 1: Implement** shelf screen (list, cover `<img>` with auth caveat: if cover fetch needs auth header, load via blob fetch — builder's call from spike), search, pagination via `nextUrl`, download state per entry.
- [ ] **Step 2: Wire** entry tap → cached file exists? open : download → open; reader back returns to shelf with progress shown.
- [ ] **Step 3: Manual checks** — (a) full flow against owner's… no: against a local/owner-provided test server during execution; (b) airplane-mode: downloaded book opens (Review Focus #5); (c) wrong password → readable error, no crash.
- [ ] **Step 4: README** — requirements (Android 8+, WebView note), build (`npm ci`, `npm run build`, `npx cap sync`, `./gradlew assembleDebug`), sideload install, OPDS server setup pointer, license.
- [ ] **Step 5: Verify** `npm test` PASS; `./gradlew assembleDebug` PASS; fresh-clone build in a temp dir PASS.
- [ ] **Step 6: Commit** `feat: bookshelf UI, search, offline reading` + `docs: README`.

## Self-review notes

- Spec coverage: OPDS browse/search/download (T2/T3/T6) · offline reader (T4) · vertical default + toggle (T4) · tap zones (T4) · volume keys + invert setting default up=prev (T5) · TOC (T4) · CFI progress (T3/T4) · Google Fonts + fallback (T4) · Android 8/API 26 (T1) · public repo/gitignore/no secrets (T1/T6) · cleartext LAN option: capacitor config `server.cleartext` only if owner asks during T1 — skipped deliberately (HTTPS server confirmed).
- All five Review Focus items map to Tasks 2–6 above.
