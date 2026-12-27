import * as pdfjs from 'pdfjs-dist'
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url'
pdfjs.GlobalWorkerOptions.workerSrc = workerUrl

export interface PdfHandle {
  next(): Promise<void>
  prev(): Promise<void>
  goToPage(page: number): Promise<void>
  setZoom?(z: number): void
  destroy(): void
}

export async function openPdf(
  container: HTMLElement,
  blob: Blob,
  opts: { initialPage?: number; onPage?: (page: number, total: number) => void },
): Promise<PdfHandle> {
  const doc = await pdfjs.getDocument({ data: new Uint8Array(await blob.arrayBuffer()) }).promise
  const canvas = document.createElement('canvas')
  canvas.className = 'pdf-page'
  container.replaceChildren(canvas)
  let page = Math.min(Math.max(1, opts.initialPage ?? 1), doc.numPages)
  let destroyed = false
  let renderTask: { cancel(): void } | null = null

  async function render() {
    if (destroyed) return
    renderTask?.cancel()
    const p = await doc.getPage(page)
    const base = p.getViewport({ scale: 1 })
    const host = container.parentElement ?? container
    const width = Math.max(1, container.clientWidth || host.clientWidth)
    const height = Math.max(1, container.clientHeight || host.clientHeight)
    const scale = Math.min(width / base.width, height / base.height)
    const viewport = p.getViewport({ scale: scale * (window.devicePixelRatio || 1) })
    canvas.width = Math.floor(viewport.width)
    canvas.height = Math.floor(viewport.height)
    canvas.style.width = `${Math.floor(base.width * scale)}px`
    canvas.style.height = `${Math.floor(base.height * scale)}px`
    const ctx = canvas.getContext('2d')!
    const task = p.render({ canvasContext: ctx, viewport, canvas })
    renderTask = task as unknown as { cancel(): void }
    try {
      await task.promise
    } catch {
      return
    }
    opts.onPage?.(page, doc.numPages)
  }

  container.onclick = (ev) => {
    const ratio = ev.clientX / Math.max(1, container.clientWidth)
    if (ratio < 1 / 3) void handle.prev()
    else if (ratio > 2 / 3) void handle.next()
  }

  const handle: PdfHandle = {
    async next() {
      if (page >= doc.numPages) return
      page++
      await render()
    },
    async prev() {
      if (page <= 1) return
      page--
      await render()
    },
    async goToPage(target: number) {
      page = Math.min(Math.max(1, target), doc.numPages)
      await render()
    },
    destroy() {
      destroyed = true
      try {
        renderTask?.cancel()
      } catch {
        // task already finished
      }
      container.onclick = null
      container.replaceChildren()
      const d = doc as unknown as {
        destroy?: () => Promise<void>
        cleanup?: () => Promise<void>
        loadingTask?: { destroy?: () => Promise<void> }
      }
      try {
        if (typeof d.destroy === 'function') void d.destroy()
        else if (typeof d.loadingTask?.destroy === 'function') void d.loadingTask.destroy()
        else if (typeof d.cleanup === 'function') void d.cleanup()
      } catch {
        // nothing else to release
      }
    },
  }
  await render()
  return handle
}
