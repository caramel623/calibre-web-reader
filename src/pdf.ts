import * as pdfjs from 'pdfjs-dist'
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url'
pdfjs.GlobalWorkerOptions.workerSrc = workerUrl

export interface PdfHandle {
  next(): Promise<void>
  prev(): Promise<void>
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
  const total = doc.numPages
  let page = Math.min(Math.max(1, opts.initialPage ?? 1), total)
  let destroyed = false
  let renderTask: { cancel(): void } | null = null
  // Renders run one at a time: two quick taps may not draw on the same canvas together.
  let queue: Promise<void> = Promise.resolve()

  async function draw(target: number) {
    if (destroyed) return
    const p = await doc.getPage(target)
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
    const ctx = canvas.getContext('2d')
    if (!ctx) return
    const task = p.render({ canvasContext: ctx, viewport, canvas })
    renderTask = task as unknown as { cancel(): void }
    try {
      await task.promise
    } catch {
      return
    }
    // Only report the page the reader is still on (skip stale queued renders).
    if (!destroyed && target === page) opts.onPage?.(target, total)
  }

  const show = (target: number) => {
    queue = queue.then(() => draw(target)).catch(() => {})
    return queue
  }

  // Rotation/resize changes the container box; repaint the current page at the
  // new scale (debounced so continuous resizes do not thrash the renderer).
  let resizeTimer: ReturnType<typeof setTimeout> | undefined
  const onResize = () => {
    clearTimeout(resizeTimer)
    resizeTimer = setTimeout(() => {
      if (!destroyed) void show(page)
    }, 200)
  }
  window.addEventListener('resize', onResize)

  const handle: PdfHandle = {
    async next() {
      if (page >= total) return
      page++
      await show(page)
    },
    async prev() {
      if (page <= 1) return
      page--
      await show(page)
    },
    destroy() {
      destroyed = true
      clearTimeout(resizeTimer)
      window.removeEventListener('resize', onResize)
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

  container.onclick = (ev) => {
    const ratio = ev.clientX / Math.max(1, container.clientWidth)
    if (ratio < 1 / 3) void handle.prev()
    else if (ratio > 2 / 3) void handle.next()
  }

  await show(page)
  return handle
}
