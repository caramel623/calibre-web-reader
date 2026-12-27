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
body {
  writing-mode: ${prefs.vertical ? 'vertical-rl' : 'horizontal-tb'};
  text-orientation: mixed;
  font-family: "${prefs.fontFamily}", "Noto Serif TC", "Noto Serif CJK TC", serif;
  font-size: ${prefs.fontSize}px;
  line-height: 1.9;
  color: ${t.fg};
  background: ${t.bg};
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

  const flattenToc = (items: { label?: string; href?: string; subitems?: unknown[] }[] = []): { label: string; href: string }[] =>
    items.flatMap((item) => {
      const out: { label: string; href: string }[] = []
      if (item.href) out.push({ label: item.label ?? '', href: item.href })
      if (Array.isArray(item.subitems)) out.push(...flattenToc(item.subitems as typeof items))
      return out
    })

  async function mount(initialCfi?: string) {
    const el = document.createElement('foliate-view') as unknown as View
    view = el
    container.replaceChildren(el)
    el.addEventListener('relocate', (e) => {
      const d = (e as CustomEvent<{ cfi?: string; fraction?: number }>).detail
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
        if (ratio < 1 / 3) void (currentPrefs.vertical ? view.next() : view.prev())
        else if (ratio > 2 / 3) void (currentPrefs.vertical ? view.prev() : view.next())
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

  const handle: ReaderHandle = {
    async prev() {
      await view?.prev()
    },
    async next() {
      await view?.next()
    },
    async goTo(href: string) {
      await view?.goTo(href)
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
      view?.close()
      view = null
      container.replaceChildren()
    },
  }
  return handle
}
