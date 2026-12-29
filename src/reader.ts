import 'foliate-js/view.js'
import type { View } from 'foliate-js/view.js'
import type { ReaderPrefs, ReaderTheme } from './store'

export type { ReaderPrefs, ReaderTheme }

const THEMES: Record<ReaderTheme, { bg: string; fg: string }> = {
  paper: { bg: '#fbfaf7', fg: '#16130f' },
  sepia: { bg: '#f0e3c8', fg: '#43302b' },
  night: { bg: '#1c1a17', fg: '#ddd6c9' },
}

const FONT_IMPORT =
  "@import url('https://fonts.googleapis.com/css2?family=LXGW+WenKai+TC&family=Noto+Sans+TC:wght@400;600&family=Noto+Serif+TC:wght@400;600&display=swap');"

const LINE_HEIGHT = 1.9
// Host-side blank plus foliate's own 1.5 × FOLIATE_MARGIN (16 grid + 8 pad)
// leaves ~one MoMoBook floating ball (40 CSS px) outside the safe area.
const FOLIATE_MARGIN = 16
const TOP_PAD = 13
const BOTTOM_PAD = 16
// Keep this much line-box blank on each side when snapping to whole lines.
const MIN_SIDE_PAD = 12

// Side blank is chosen so a whole number of lines fills the page; any
// fractional line would otherwise pile up on the left/bottom edge. The right
// side holds back one extra line (a vertical-rl column) for the floating ball.
export function sidePadding(viewportWidth: number, fontSize: number): { left: number; right: number } {
  const pitch = fontSize * LINE_HEIGHT
  const lines = Math.max(1, Math.floor((viewportWidth - MIN_SIDE_PAD * 2) / pitch))
  // Floor so the line count always fits even with fractional layout rounding.
  const left = Math.max(0, Math.floor((viewportWidth - lines * pitch) / 2))
  if (lines < 2) return { left, right: left }
  const right = Math.max(left, Math.floor(viewportWidth - left - (lines - 1) * pitch))
  return { left, right }
}

export function buildBookCss(prefs: ReaderPrefs): string {
  const t = THEMES[prefs.theme]
  return `${FONT_IMPORT}
html { background: ${t.bg} !important; }
body {
  writing-mode: ${prefs.vertical ? 'vertical-rl' : 'horizontal-tb'};
  text-orientation: mixed;
  font-family: "${prefs.fontFamily}", "Noto Serif TC", "Noto Serif CJK TC", serif;
  font-size: ${prefs.fontSize}px;
  line-height: ${LINE_HEIGHT};
  orphans: 1;
  widows: 1;
  color: ${t.fg};
  /* !important beats foliate's inline body.style.background='none',
     which otherwise leaves the WebView canvas white (breaks night theme). */
  background: ${t.bg} !important;
}
p { text-align: justify; orphans: 1; widows: 1; }
a { color: ${t.fg}; }
img { max-inline-size: 100%; max-block-size: 100%; }
`
}

export interface ReaderHandle {
  prev(): Promise<void>
  next(): Promise<void>
  goTo(href: string): Promise<void>
  prevChapter(): Promise<void>
  nextChapter(): Promise<void>
  currentCfi(): string | undefined
  currentChapterLabel(): string
  applyPrefs(p: ReaderPrefs): Promise<void>
  toc(): { label: string; href: string }[]
  destroy(): void
}

export interface OpenBookInput {
  blob: Blob
  initialCfi?: string
}

export function canTurn(dir: 'prev' | 'next', atStart: boolean, atEnd: boolean): boolean {
  return dir === 'next' ? !atEnd : !atStart
}

export function configureRenderer(renderer: { setAttribute(name: string, value: string): void }) {
  renderer.setAttribute('flow', 'paginated')
  // One full screen = one page: foliate's vertical default packs 2 columns
  // per screen height (half-height columns); force a single full-height column.
  renderer.setAttribute('max-column-count', '1')
  // foliate caps the text block at max-inline-size (720px default), leaving big
  // empty bands; lift the cap so the page fills the host.
  renderer.setAttribute('max-inline-size', '2000px')
  // Margins and safe areas are owned by the host padding in openBook. Keep a
  // small nonzero margin: col boxes must not touch the next page band, or
  // foliate's visible-range CFI picks up the previous page and progress drifts.
  renderer.setAttribute('margin', `${FOLIATE_MARGIN}px`)
  renderer.setAttribute('gap', '0%')
}

export async function openBook(
  container: HTMLElement,
  book: OpenBookInput,
  prefs: ReaderPrefs,
  onProgress: (cfi: string, fraction: number) => void,
  opts?: { onToggleToolbar?: () => void },
): Promise<ReaderHandle> {
  let currentPrefs = { ...prefs }
  let view: View | null = null
  let destroyed = false
  let lastIndex = 0
  let lastChapterLabel = ''

  const applyInsets = (fontSize: number) => {
    const width = Math.floor(container.getBoundingClientRect().width)
    const pad = sidePadding(width, fontSize)
    container.style.padding =
      `calc(${TOP_PAD}px + env(safe-area-inset-top)) ${pad.right}px ` +
      `calc(${BOTTOM_PAD}px + env(safe-area-inset-bottom)) ${pad.left}px`
  }
  const onResize = () => applyInsets(currentPrefs.fontSize)
  window.addEventListener('resize', onResize)
  applyInsets(currentPrefs.fontSize)

  const flattenToc = (items: { label?: string; href?: string; subitems?: unknown[] }[] = []): { label: string; href: string }[] =>
    items.flatMap((item) => {
      const out: { label: string; href: string }[] = []
      if (item.href) out.push({ label: item.label ?? '', href: item.href })
      if (Array.isArray(item.subitems)) out.push(...flattenToc(item.subitems as typeof items))
      return out
    })

  // foliate-js can wedge its internal lock when a turn races a slow section
  // load (observed on device: taps/volume keys stop turning pages). If a turn
  // produces no relocation within 5s, remount at the last known CFI.
  let turnTimer: ReturnType<typeof setTimeout> | undefined
  let turnBaseCfi: string | undefined
  const remountNow = () => {
    if (destroyed || !view) return
    if (turnTimer) {
      clearTimeout(turnTimer)
      turnTimer = undefined
    }
    const cfi = view.lastLocation?.cfi
    view.close()
    void mount(cfi)
  }
  const armWatchdog = () => {
    if (turnTimer) clearTimeout(turnTimer)
    turnBaseCfi = view?.lastLocation?.cfi
    turnTimer = setTimeout(() => {
      turnTimer = undefined
      console.log('[reader] turn watchdog remount at', view?.lastLocation?.cfi)
      remountNow()
    }, 5000)
  }
  const disarmIfMoved = (cfi?: string) => {
    if (turnTimer && cfi && cfi !== turnBaseCfi) {
      clearTimeout(turnTimer)
      turnTimer = undefined
    }
  }
  const pageBoundary = (dir: -1 | 1): boolean => {
    const r = view?.renderer as unknown as { atStart?: boolean; atEnd?: boolean } | undefined
    return dir === 1
      ? !canTurn('next', Boolean(r?.atStart), Boolean(r?.atEnd))
      : !canTurn('prev', Boolean(r?.atStart), Boolean(r?.atEnd))
  }
  const guardedTurn = async (dir: -1 | 1, run: () => Promise<void> | undefined) => {
    // Nothing moves at the first/last page; arming the watchdog there would
    // remount the whole chapter five seconds later for no reason.
    if (pageBoundary(dir)) return
    armWatchdog()
    try {
      await run()
    } catch {
      remountNow()
    }
  }

  async function mount(initialCfi?: string) {
    const el = document.createElement('foliate-view') as unknown as View
    view = el
    container.replaceChildren(el)
    el.addEventListener('relocate', (e) => {
      const d = (e as CustomEvent<{ cfi?: string; fraction?: number; index?: number; tocItem?: { label?: string } }>).detail
      disarmIfMoved(d?.cfi)
      if (typeof d?.index === 'number') lastIndex = d.index
      if (d?.tocItem?.label) lastChapterLabel = d.tocItem.label
      if (d?.cfi) onProgress(d.cfi, typeof d.fraction === 'number' ? d.fraction : 0)
    })
    el.addEventListener('load', (e) => {
      const doc = (e as CustomEvent<{ doc: Document }>).detail?.doc
      if (!doc) return
      doc.addEventListener('click', (ev) => {
        if (destroyed || !view) return
        const target = ev.target as HTMLElement | null
        if (target?.closest?.('a')) return
        const ratio = ev.clientX / Math.max(1, doc.documentElement.clientWidth)
        if (ratio < 1 / 3) void (currentPrefs.vertical ? handle.next() : handle.prev())
        else if (ratio > 2 / 3) void (currentPrefs.vertical ? handle.prev() : handle.next())
        else opts?.onToggleToolbar?.()
      })
    })
    const file = new File([book.blob], 'book.epub', { type: 'application/epub+zip' })
    await el.open(file)
    configureRenderer(el.renderer)
    el.renderer.setStyles(buildBookCss(currentPrefs))
    await el.init({ lastLocation: initialCfi, showTextStart: !initialCfi })
  }

  await mount(book.initialCfi)

  const chapterTargets = (): { label: string; href: string; index: number }[] => {
    if (!view) return []
    const seen = new Set<number>()
    const out: { label: string; href: string; index: number }[] = []
    for (const t of flattenToc(
      (view.book.toc ?? []) as { label?: string; href?: string; subitems?: unknown[] }[],
    )) {
      try {
        const r = view.resolveNavigation(t.href)
        if (r && !seen.has(r.index)) {
          seen.add(r.index)
          out.push({ label: t.label, href: t.href, index: r.index })
        }
      } catch {
        // skip unresolvable toc entries
      }
    }
    return out.sort((a, b) => a.index - b.index)
  }

  const handle: ReaderHandle = {
    async prev() {
      await guardedTurn(-1, () => view?.prev())
    },
    async next() {
      await guardedTurn(1, () => view?.next())
    },
    async goTo(href: string) {
      armWatchdog()
      await view?.goTo(href)
    },
    async prevChapter() {
      const target = chapterTargets().filter((c) => c.index < lastIndex).pop()
      if (target) {
        armWatchdog()
        await view?.goTo(target.href)
      }
    },
    async nextChapter() {
      const target = chapterTargets().find((c) => c.index > lastIndex)
      if (target) {
        armWatchdog()
        await view?.goTo(target.href)
      }
    },
    currentCfi() {
      return view?.lastLocation?.cfi
    },
    currentChapterLabel() {
      return lastChapterLabel
    },
    async applyPrefs(p: ReaderPrefs) {
      const verticalChanged = p.vertical !== currentPrefs.vertical
      currentPrefs = { ...p }
      applyInsets(p.fontSize)
      if (verticalChanged) {
        const cfi = view?.lastLocation?.cfi
        view?.close()
        await mount(cfi)
      } else {
        view?.renderer.setStyles(buildBookCss(currentPrefs))
      }
    },
    toc() {
      return flattenToc((view?.book.toc ?? []) as { label?: string; href?: string; subitems?: unknown[] }[])
    },
    destroy() {
      destroyed = true
      window.removeEventListener('resize', onResize)
      if (turnTimer) clearTimeout(turnTimer)
      view?.close()
      view = null
      container.replaceChildren()
    },
  }
  return handle
}
