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

export function buildBookCss(prefs: ReaderPrefs): string {
  const t = THEMES[prefs.theme]
  return `${FONT_IMPORT}
html { background: ${t.bg} !important; }
body {
  writing-mode: ${prefs.vertical ? 'vertical-rl' : 'horizontal-tb'};
  text-orientation: mixed;
  font-family: "${prefs.fontFamily}", "Noto Serif TC", "Noto Serif CJK TC", serif;
  font-size: ${prefs.fontSize}px;
  line-height: 1.9;
  color: ${t.fg};
  /* !important beats foliate's inline body.style.background='none',
     which otherwise leaves the WebView canvas white (breaks night theme). */
  background: ${t.bg} !important;
}
p { text-align: justify; }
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
  setVertical(on: boolean): Promise<void>
  applyPrefs(p: ReaderPrefs): Promise<void>
  toc(): { label: string; href: string }[]
  destroy(): void
}

export interface OpenBookInput {
  blob: Blob
  id: string
  initialCfi?: string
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
  const armWatchdog = () => {
    if (turnTimer) clearTimeout(turnTimer)
    turnBaseCfi = view?.lastLocation?.cfi
    turnTimer = setTimeout(() => {
      turnTimer = undefined
      if (destroyed || !view) return
      const cfi = view.lastLocation?.cfi
      console.log('[reader] turn watchdog remount at', cfi)
      view.close()
      void mount(cfi)
    }, 5000)
  }
  const disarmIfMoved = (cfi?: string) => {
    if (turnTimer && cfi && cfi !== turnBaseCfi) {
      clearTimeout(turnTimer)
      turnTimer = undefined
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
        if (ratio < 1 / 3) {
          armWatchdog()
          void (currentPrefs.vertical ? view.next() : view.prev())
        } else if (ratio > 2 / 3) {
          armWatchdog()
          void (currentPrefs.vertical ? view.prev() : view.next())
        }
        else opts?.onToggleToolbar?.()
      })
    })
    const file = new File([book.blob], 'book.epub', { type: 'application/epub+zip' })
    await el.open(file)
    el.renderer.setAttribute('flow', 'paginated')
    // One full screen = one page: foliate's vertical default packs 2 columns
    // per screen height (half-height columns); force a single full-height column.
    el.renderer.setAttribute('max-column-count', '1')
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
      armWatchdog()
      await view?.prev()
    },
    async next() {
      armWatchdog()
      await view?.next()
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
    async setVertical(on: boolean) {
      if (currentPrefs.vertical === on || !view) return
      const cfi = view.lastLocation?.cfi
      currentPrefs = { ...currentPrefs, vertical: on }
      view.close()
      await mount(cfi)
    },
    async applyPrefs(p: ReaderPrefs) {
      const verticalChanged = p.vertical !== currentPrefs.vertical
      currentPrefs = { ...p }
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
      if (turnTimer) clearTimeout(turnTimer)
      view?.close()
      view = null
      container.replaceChildren()
    },
  }
  return handle
}
