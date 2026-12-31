import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'

let activeRenders = 0
let maxActive = 0
const NUM_PAGES = 3

vi.mock('pdfjs-dist', () => ({
  GlobalWorkerOptions: {},
  getDocument: vi.fn(() => ({
    promise: Promise.resolve({
      numPages: NUM_PAGES,
      getPage: vi.fn(async () => ({
        getViewport: ({ scale }: { scale: number }) => ({ width: 100 * scale, height: 200 * scale }),
        render: () => {
          activeRenders++
          maxActive = Math.max(maxActive, activeRenders)
          return {
            cancel: () => {},
            promise: new Promise((resolve) =>
              setTimeout(() => {
                activeRenders--
                resolve(undefined)
              }, 5),
            ),
          }
        },
      })),
      cleanup: vi.fn(async () => {}),
    }),
  })),
}))
vi.mock('pdfjs-dist/build/pdf.worker.min.mjs?url', () => ({ default: 'worker-url' }))

import { openPdf } from '../src/pdf'

let container: HTMLDivElement
let getContextSpy: { mockRestore(): void }

beforeEach(() => {
  activeRenders = 0
  maxActive = 0
  container = document.createElement('div')
  document.body.append(container)
  getContextSpy = vi
    .spyOn(HTMLCanvasElement.prototype, 'getContext')
    .mockReturnValue({} as unknown as CanvasRenderingContext2D)
})

afterEach(() => {
  getContextSpy.mockRestore()
  container.remove()
})

describe('openPdf', () => {
  test('reports the first page, clamps at both ends', async () => {
    const seen: number[] = []
    const h = await openPdf(container, new Blob(['pdf']), { onPage: (p) => seen.push(p) })
    expect(seen).toEqual([1])
    await h.prev()
    expect(seen).toEqual([1])
    await h.next()
    await h.next()
    await h.next()
    await h.next()
    expect(seen).toEqual([1, 2, 3])
    h.destroy()
  })

  test('serialises overlapping next() calls and reports only the final page', async () => {
    const seen: number[] = []
    const h = await openPdf(container, new Blob(['pdf']), { onPage: (p) => seen.push(p) })
    await Promise.all([h.next(), h.next()])
    expect(maxActive).toBe(1)
    expect(seen).toEqual([1, 3])
    h.destroy()
  })

  test('starts at a clamped initial page', async () => {
    const seen: number[] = []
    const h = await openPdf(container, new Blob(['pdf']), {
      initialPage: 99,
      onPage: (p) => seen.push(p),
    })
    expect(seen).toEqual([3])
    h.destroy()
  })

  test('redraws the current page after a window resize (rotation)', async () => {
    const wait = () => new Promise((r) => setTimeout(r, 400)) // > the 200ms debounce
    const seen: number[] = []
    const h = await openPdf(container, new Blob(['pdf']), { onPage: (p) => seen.push(p) })
    expect(seen).toEqual([1])
    await h.next()
    window.dispatchEvent(new Event('resize'))
    await wait()
    // the current page (2) is rendered once more at the new size
    expect(seen).toEqual([1, 2, 2])
    h.destroy()
    // after destroy the listener is gone: further resizes draw nothing
    window.dispatchEvent(new Event('resize'))
    await wait()
    expect(seen).toEqual([1, 2, 2])
  })
})
