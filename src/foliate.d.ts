declare module 'foliate-js/view.js' {
  export interface FoliateTocItem {
    label?: string
    href?: string
    subitems?: FoliateTocItem[]
  }
  export interface FoliateLocation {
    cfi?: string
    fraction?: number
    index?: number
    tocItem?: { label?: string }
  }
  export class View extends HTMLElement {
    renderer: HTMLElement & {
      setStyles(styles: string): void
      setAttribute(name: string, value: string): void
      getContents(): { doc: Document }[]
    }
    book: {
      toc?: FoliateTocItem[]
      metadata?: { title?: string }
      sections: unknown[]
    }
    lastLocation?: FoliateLocation
    open(book: Blob | File | string): Promise<void>
    init(opts: { lastLocation?: string; showTextStart?: boolean }): Promise<void>
    prev(distance?: number): Promise<void>
    next(distance?: number): Promise<void>
    goTo(target: string): Promise<unknown>
    resolveNavigation(target: string): { index: number } | undefined
    close(): void
  }
}
