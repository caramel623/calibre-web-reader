import { createCoverCache } from './covers'
import { deleteLocalBook, downloadBook, fetchBlobWithAuth, readBookBlob } from './download'
import { fetchOpds, type Credentials, type OpdsEntry, type OpdsFeed } from './opds'
import {
  assignBookShelf,
  booksOnShelf,
  createShelf,
  deleteShelf,
  getBook,
  getBooks,
  loadShelves,
  loadSettings,
  renameShelf,
  saveShelves,
  updateBooks,
  type BookRecord,
  type Shelf,
} from './store'
import { app, closeOverlay, esc, openOverlay } from './ui'

export interface ShelfDeps {
  openReader(blob: Blob, bookId: string, format: 'epub' | 'pdf'): Promise<void>
  showSettings(): void
  takeNotice(): { text: string; error?: boolean } | null
  setFeedDepth(depth: number): void
}

let coverFetcher: (url: string) => Promise<Blob> = () => Promise.reject(new Error('no server'))
const covers = createCoverCache((url) => coverFetcher(url))
let coverCacheKey = ''

function resolveUrl(href: string, base: string): string {
  try {
    return new URL(href, base).toString()
  } catch {
    return href
  }
}

async function loadCovers(base: string) {
  const imgs = [...app.querySelectorAll<HTMLImageElement>('img[data-cover]')]
  await Promise.all(
    imgs.map(async (img) => {
      const url = resolveUrl(img.dataset.cover!, base)
      delete img.dataset.cover
      const src = await covers.get(url)
      if (src) img.src = src
      else img.remove()
    }),
  )
}

// Guards against stale async work from a previous shelf screen overwriting the current one.
let shelfSession = 0

export async function showShelf(deps: ShelfDeps) {
  const session = ++shelfSession
  deps.setFeedDepth(0)
  closeOverlay()
  const settings = await loadSettings()
  if (session !== shelfSession) return
  const creds: Credentials = { username: settings.username, password: settings.password }
  const base = settings.serverUrl
  const cacheKey = `${base}|${settings.username}`
  if (cacheKey !== coverCacheKey) {
    covers.clear()
    coverCacheKey = cacheKey
  }
  coverFetcher = (url) => fetchBlobWithAuth(url, creds, base)
  app.innerHTML = `
    <main class="screen">
      <header class="ios-bar">
        <button class="ios-back" id="feed-back" hidden>‹ 返回</button>
        <h1 class="ios-title" id="shelf-title">書庫</h1>
        <button class="ios-action" id="goto-settings">設定</button>
      </header>
      <div class="search-row">
        <input id="search-input" type="search" placeholder="搜尋書名、作者…" enterkeyhint="search" />
        <button id="search-btn" class="primary">搜尋</button>
      </div>
      <p class="status" id="shelf-status" role="status"></p>
      <div id="local-section"></div>
      <h2 class="section-title">線上書庫</h2>
      <div class="book-grid" id="online-list"></div>
      <div class="actions"><button id="more-btn" hidden>載入更多</button></div>
    </main>
  `
  const status = app.querySelector<HTMLElement>('#shelf-status')!
  const setStatus = (text: string, kind: '' | 'ok' | 'error' = '') => {
    status.className = 'status ' + kind
    status.textContent = text
  }
  const notice = deps.takeNotice()
  if (notice) setStatus(notice.text, notice.error ? 'error' : '')

  app.querySelector('#goto-settings')!.addEventListener('click', () => deps.showSettings())
  // Per-screen state: never shared across shelf instances.
  let shelfNextUrl: string | undefined
  let shelfSearchUrl: string | undefined
  let feedSeq = 0
  let loadingMore = false
  let opening = false
  let currentFeedUrl = base
  let feedTitle = ''
  const feedStack: string[] = []
  const updateBar = () => {
    app.querySelector<HTMLButtonElement>('#feed-back')!.hidden = feedStack.length === 0
    deps.setFeedDepth(feedStack.length)
    app.querySelector<HTMLElement>('#shelf-title')!.textContent = feedTitle || '書庫'
  }
  let selectedShelf: string | null = null

  const coverCell = (title: string, authorText: string, coverUrl?: string, short = false) =>
    `<span class="cover-wrap${short ? ' cover-short' : ''}">` +
    `<span class="cover-text"><span class="cover-title">${esc(title)}</span>` +
    (authorText ? `<span class="cover-author">${esc(authorText)}</span>` : '') +
    `</span>` +
    (coverUrl ? `<img class="cover-img" data-cover="${esc(resolveUrl(coverUrl, base))}" alt="" />` : '') +
    `</span>`

  const openRecord = async (id: string, filePath: string, entry?: OpdsEntry) => {
    if (opening) return
    opening = true
    try {
      setStatus('開啟中…')
      const rec = await getBook(id)
      let format: 'epub' | 'pdf' = rec?.format ?? 'epub'
      let blob: Blob
      try {
        blob = await readBookBlob(filePath)
      } catch {
        const url = entry?.downloadUrl ?? rec?.downloadUrl
        if (!url) {
          setStatus('讀不到這本書的本機檔案，請到線上書庫重新下載。', 'error')
          return
        }
        setStatus('本機檔案讀不到，重新下載中…')
        try {
          const fresh = await downloadBook(
            {
              id,
              title: entry?.title ?? rec?.title ?? id,
              authors: entry?.authors ?? rec?.authors ?? [],
              downloadUrl: url,
              coverUrl: entry?.coverUrl ?? rec?.coverUrl,
            },
            creds,
          )
          await renderLocal()
          if (!fresh.filePath) throw new Error('重新下載後找不到檔案')
          blob = await readBookBlob(fresh.filePath)
          format = fresh.format ?? 'epub'
        } catch (err) {
          setStatus(`重新下載失敗：${err instanceof Error ? err.message : String(err)}`, 'error')
          return
        }
      }
      setStatus('')
      await deps.openReader(blob, id, format)
    } finally {
      opening = false
    }
  }

  const showAssignOverlay = (bookId: string, bookTitle: string) => {
    openOverlay(`加入書架`, (body) => {
      const render = async () => {
        const [shelves, rec] = await Promise.all([loadShelves(), getBook(bookId)])
        const has = new Set(rec?.shelfIds ?? [])
        body.innerHTML =
          `<p class="hint">${esc(bookTitle)}</p>` +
          (shelves.length
            ? shelves
                .map(
                  (s) =>
                    `<label class="check-row"><input type="checkbox" data-shelf="${esc(s.id)}" ${has.has(s.id) ? 'checked' : ''}/><span>${esc(s.name)}</span></label>`,
                )
                .join('')
            : '<p class="hint">還沒有書架，先新增一個。</p>') +
          `<div class="field"><input id="assign-new-shelf" placeholder="新書架名稱" /></div>
           <div class="actions"><button id="assign-new-btn" class="primary">新增書架並加入</button></div>`
        body.querySelectorAll<HTMLInputElement>('input[data-shelf]').forEach((cb) =>
          cb.addEventListener('change', async () => {
            await assignBookShelf(bookId, cb.dataset.shelf!, cb.checked)
            await renderLocal()
          }),
        )
        body.querySelector('#assign-new-btn')?.addEventListener('click', async () => {
          const input = body.querySelector<HTMLInputElement>('#assign-new-shelf')!
          const name = input.value.trim()
          if (!name) return
          const shelvesNow = await loadShelves()
          const shelf: Shelf = { id: 's-' + Date.now(), name }
          await saveShelves(createShelf(shelvesNow, name, shelf.id))
          await assignBookShelf(bookId, shelf.id, true)
          await render()
          await renderLocal()
        })
      }
      void render()
    })
  }

  const showShelfManager = () => {
    openOverlay('自訂書架', (body) => {
      let renameId: string | null = null
      const render = async () => {
        const shelves = await loadShelves()
        body.innerHTML =
          (shelves.length
            ? shelves
                .map(
                  (s) =>
                    `<div class="overlay-row"><span class="grow">${esc(s.name)}</span><button data-rename="${esc(s.id)}">更名</button><button data-del="${esc(s.id)}">刪除</button></div>`,
                )
                .join('')
            : '<p class="hint">還沒有書架。</p>') +
          `<div class="field"><label for="shelf-name-input">${renameId ? '新名稱' : '新書架名稱'}</label><input id="shelf-name-input" /></div>
           <div class="actions"><button class="primary" id="shelf-save-btn">${renameId ? '儲存更名' : '新增書架'}</button></div>`
        body.querySelectorAll<HTMLButtonElement>('button[data-rename]').forEach((btn) =>
          btn.addEventListener('click', () => {
            renameId = btn.dataset.rename!
            void render()
          }),
        )
        body.querySelectorAll<HTMLButtonElement>('button[data-del]').forEach((btn) =>
          btn.addEventListener('click', async () => {
            const id = btn.dataset.del!
            await saveShelves(deleteShelf(shelves, id))
            // One bulk write: drop the deleted shelf from every book at once.
            await updateBooks((books) =>
              books.some((b) => b.shelfIds?.includes(id))
                ? books.map((b) => ({
                    ...b,
                    shelfIds: b.shelfIds?.filter((s) => s !== id),
                  }))
                : books,
            )
            if (selectedShelf === id) selectedShelf = null
            renameId = null
            await render()
            await renderLocal()
          }),
        )
        body.querySelector('#shelf-save-btn')?.addEventListener('click', async () => {
          const input = body.querySelector<HTMLInputElement>('#shelf-name-input')!
          const name = input.value.trim()
          if (!name) return
          let shelvesNow = await loadShelves()
          if (renameId) {
            shelvesNow = renameShelf(shelvesNow, renameId, name)
            renameId = null
          } else {
            shelvesNow = createShelf(shelvesNow, name, 's-' + Date.now())
          }
          await saveShelves(shelvesNow)
          await render()
          await renderLocal()
        })
      }
      void render()
    })
  }

  const removeLocal = async (rec: BookRecord) => {
    const label = rec.title ?? rec.id
    if (!window.confirm(`移除《${label}》？這會刪除本機檔案。`)) return
    setStatus('')
    try {
      await deleteLocalBook(rec)
    } catch (err) {
      setStatus(`移除失敗：${err instanceof Error ? err.message : String(err)}`, 'error')
      return
    }
    await renderLocal()
  }

  const renderLocal = async () => {
    const [all, shelves] = await Promise.all([getBooks(), loadShelves()])
    if (session !== shelfSession) return
    const downloaded = all
      .filter((b) => b.filePath)
      .sort((a, b) => (b.updatedAt ?? 0) - (a.updatedAt ?? 0))
    const local = booksOnShelf(downloaded, selectedShelf)
    const section = app.querySelector<HTMLElement>('#local-section')!
    const chips =
      `<div class="shelf-chips">` +
      `<button class="chip${selectedShelf === null ? ' active' : ''}" data-shelf-filter="">全部</button>` +
      shelves
        .map(
          (s) =>
            `<button class="chip${selectedShelf === s.id ? ' active' : ''}" data-shelf-filter="${esc(s.id)}">${esc(s.name)}</button>`,
        )
        .join('') +
      `<button class="chip" id="shelf-manage-btn">管理書架</button>` +
      `</div>`
    section.innerHTML =
      `<h2 class="section-title">本機書庫</h2>` +
      chips +
      (local.length
        ? `<div class="book-grid">` +
          local
            .map(
              (b) => `
            <div class="book-row">
              <button class="book-main" data-local-id="${esc(b.id)}">
                ${coverCell(b.title ?? b.id, (b.authors ?? []).join('、'), b.coverUrl, false)}
                <span class="meta">
                  <span class="title">${esc(b.title ?? b.id)}</span>
                  <span class="authors">${b.format === 'pdf' ? 'PDF · ' : ''}${esc((b.authors ?? []).join('、'))}${b.fraction != null ? ` · ${Math.round(b.fraction * 100)}%` : ''}</span>
                </span>
              </button>
              <div class="book-actions">
                <button class="chip" data-assign="${esc(b.id)}">書架</button>
                <button class="chip" data-remove="${esc(b.id)}">移除</button>
              </div>
            </div>`,
            )
            .join('') +
          `</div>`
        : `<p class="hint">${selectedShelf ? '這個書架上還沒有書。' : '尚無本機書籍：從線上書庫下載，或在設定頁新增書籍。'}</p>`)
    section.querySelectorAll<HTMLButtonElement>('button[data-local-id]').forEach((btn) =>
      btn.addEventListener('click', async () => {
        const rec = local.find((b) => b.id === btn.dataset.localId)
        if (rec?.filePath) await openRecord(rec.id, rec.filePath)
      }),
    )
    section.querySelectorAll<HTMLButtonElement>('button[data-assign]').forEach((btn) =>
      btn.addEventListener('click', () => {
        const rec = local.find((b) => b.id === btn.dataset.assign)
        if (rec) showAssignOverlay(rec.id, rec.title ?? rec.id)
      }),
    )
    section.querySelectorAll<HTMLButtonElement>('button[data-remove]').forEach((btn) =>
      btn.addEventListener('click', async () => {
        const rec = local.find((b) => b.id === btn.dataset.remove)
        if (rec) await removeLocal(rec)
      }),
    )
    section.querySelectorAll<HTMLButtonElement>('button[data-shelf-filter]').forEach((btn) =>
      btn.addEventListener('click', async () => {
        selectedShelf = btn.dataset.shelfFilter || null
        await renderLocal()
      }),
    )
    section.querySelector('#shelf-manage-btn')?.addEventListener('click', () => showShelfManager())
    void loadCovers(base)
  }

  let onlineEntries: OpdsEntry[] = []
  const renderOnline = async () => {
    const downloaded = new Set((await getBooks()).filter((b) => b.filePath).map((b) => b.id))
    if (session !== shelfSession) return
    const list = app.querySelector<HTMLElement>('#online-list')!
    list.innerHTML = onlineEntries
      .map(
        (e, i) => `
      <button class="book-row" data-idx="${i}">
        ${coverCell(e.title, e.authors.join('、'), e.coverUrl, Boolean(e.navUrl && !e.downloadUrl))}
        <span class="meta">
          <span class="title">${esc(e.title)}</span>
          <span class="authors">${esc(e.authors.join('、'))}</span>
        </span>
        <span class="badge">${e.navUrl && !e.downloadUrl ? '瀏覽' : downloaded.has(e.id) ? '讀取' : '下載'}</span>
      </button>`,
      )
      .join('')
    list.querySelectorAll('button[data-idx]').forEach((btn) =>
      btn.addEventListener('click', async () => {
        const entry = onlineEntries[Number((btn as HTMLElement).dataset.idx)]
        if (!entry) return
        if (entry.navUrl && !entry.downloadUrl) {
          feedStack.push(currentFeedUrl)
          updateBar()
          try {
            await loadFeed(entry.navUrl, true)
          } catch (err) {
            feedStack.pop()
            updateBar()
            setStatus(`載入失敗：${err instanceof Error ? err.message : String(err)}`, 'error')
          }
          return
        }
        const existing = await getBook(entry.id)
        if (existing?.filePath) {
          await openRecord(entry.id, existing.filePath, entry)
          return
        }
        if (!entry.downloadUrl) {
          setStatus('這個條目沒有可下載的 EPUB 連結。', 'error')
          return
        }
        setStatus(`下載中：${entry.title}…`)
        try {
          const rec = await downloadBook(
            { ...entry, downloadUrl: resolveUrl(entry.downloadUrl, base) },
            creds,
          )
          setStatus('', '')
          await renderLocal()
          if (rec.filePath) await openRecord(rec.id, rec.filePath)
        } catch (err) {
          setStatus(`下載失敗：${err instanceof Error ? err.message : String(err)}`, 'error')
        }
      }),
    )
    void loadCovers(base)
  }

  const loadFeed = async (url: string, replace: boolean) => {
    const mySeq = ++feedSeq
    setStatus('連線中…')
    const feed: OpdsFeed = await fetchOpds(resolveUrl(url, base), creds, base)
    if (session !== shelfSession || mySeq !== feedSeq) return
    currentFeedUrl = url
    feedTitle = feedStack.length ? feed.title : ''
    updateBar()
    shelfNextUrl = feed.nextUrl
    shelfSearchUrl = feed.searchUrl
    onlineEntries = replace ? feed.entries : [...onlineEntries, ...feed.entries]
    await renderOnline()
    if (session !== shelfSession || mySeq !== feedSeq) return
    app.querySelector<HTMLButtonElement>('#more-btn')!.hidden = !shelfNextUrl
    setStatus('')
  }

  app.querySelector('#feed-back')!.addEventListener('click', async () => {
    const prev = feedStack.pop()
    if (!prev) return
    updateBar()
    try {
      await loadFeed(prev, true)
    } catch (err) {
      setStatus(`載入失敗：${err instanceof Error ? err.message : String(err)}`, 'error')
    }
  })

  app.querySelector('#more-btn')!.addEventListener('click', async () => {
    const btn = app.querySelector<HTMLButtonElement>('#more-btn')!
    if (loadingMore || !shelfNextUrl) return
    loadingMore = true
    btn.disabled = true
    try {
      await loadFeed(shelfNextUrl, false)
    } catch (err) {
      setStatus(`載入失敗：${err instanceof Error ? err.message : String(err)}`, 'error')
    } finally {
      loadingMore = false
      btn.disabled = false
    }
  })

  const doSearch = async () => {
    const q = app.querySelector<HTMLInputElement>('#search-input')!.value.trim()
    if (!q) return
    if (!shelfSearchUrl) {
      setStatus('伺服器未提供搜尋功能。', 'error')
      return
    }
    feedStack.length = 0
    try {
      await loadFeed(shelfSearchUrl.replace('{searchTerms}', encodeURIComponent(q)), true)
    } catch (err) {
      setStatus(`搜尋失敗：${err instanceof Error ? err.message : String(err)}`, 'error')
    }
  }
  app.querySelector('#search-btn')!.addEventListener('click', () => void doSearch())
  app.querySelector<HTMLInputElement>('#search-input')!.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') void doSearch()
  })

  await renderLocal()
  try {
    await loadFeed(base, true)
  } catch (err) {
    setStatus(`連線失敗：${err instanceof Error ? err.message : String(err)}`, 'error')
  }
}
