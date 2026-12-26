# Phase-0 spike findings (2026-12-26)

Method: headless Chrome 900x1100, vite dev server, spike page opens each
`testbook/` EPUB (copied to gitignored `public/spike/`, deleted after)
in foliate-js 1.0.1 with `flow=paginated`, calls
`view.renderer.setStyles("body { writing-mode: vertical-rl; text-orientation: mixed; }")`
**before** `view.init({showTextStart:true})`, then records outcomes.

## Results — all 4 books GO

| Book | Sections | TOC | writing-mode computed | CFI advances on next() | Errors |
|---|---|---|---|---|---|
| 一覺醒來坐擁神裝和飛船… 第9卷 | 37 | 36 | vertical-rl | yes | none |
| 我和女友的妹妹接吻了。4 | 24 | 24 | vertical-rl | yes | none |
| 騎士＆魔法11 | 16 | 6 | vertical-rl | yes | none |
| 魔法科高中的劣等生 Appendix 1 | 12 | 11 | vertical-rl | yes | none |

First displayed section is the cover in 3 books, so deep body layout was
verified programmatically (computed style + CFI paging), not by eye.
Owner eyeballs punctuation/illustrations on device in Task 4/5 checks.

## API facts that shape Task 4/5

- `makeBook` needs a **File** (uses `file.name`): a raw `Blob` throws
  `Cannot read properties of undefined (reading 'endsWith')` in `isCBZ`.
  Reader must wrap downloads: `new File([blob], 'book.epub', {type:'application/epub+zip'})`.
- Direction detection: paginator computes vertical/rtl from the section
  doc **after** `setStyles` content is injected during section load, so
  `setStyles(...)` before `init()` is the correct hook; styles then
  re-apply on every section load.
- Restore position: `view.init({ lastLocation: cfi, showTextStart: true })`
  resolves CFI strings (`resolveNavigation` handles CFI). `relocate`
  event detail carries `cfi` (in `view.lastLocation`).
- Prev/next: `view.prev()` / `view.next()`; TOC: `view.book.toc`
  (`[{label, href, subitems}]`); jump: `view.goTo(href)`.
- Toggling vertical<->horizontal at runtime: paginator's per-section
  direction is fixed at section load, so Task 4 reopens the book at the
  saved CFI with the new stylesheet instead of live-flipping styles.
- Approach A (existing OPDS apps): not tested — no device in this
  environment; foliate-js path already satisfies the requirements, and
  the owner can still try KOReader/Moon+ against `/opds` anytime.
