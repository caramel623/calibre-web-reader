import './style.css'
import './fonts.css'
import { App } from '@capacitor/app'
import { Capacitor } from '@capacitor/core'
import { resolveBack, type NavScreen } from './back'
import {
  downloadBook,
  fetchBlobWithAuth,
  importBookFile,
  readBookBlob,
  scanCustomLibrary,
} from './download'
import {
  fetchOpds,
  normalizeOpdsUrl,
  type Credentials,
  type OpdsEntry,
  type OpdsFeed,
} from './opds'
import type { PdfHandle } from './pdf'
import { openBook, type ReaderHandle, type ReaderPrefs } from './reader'
import {
  createExportFile,
  pickDirectory,
  pickFiles,
  pickImportFile,
  readTextFile,
  writeTextFile,
} from './storageDir'
import { bindVolumeKeys, setVolumeKeysEnabled } from './volume'
import {
  addBookmark,
  assignBookShelf,
  booksOnShelf,
  createShelf,
  deleteShelf,
  exportRecords,
  flushProgressSave,
  getBook,
  getBooks,
  importRecords,
  loadReaderPrefs,
  loadSettings,
  loadShelves,
  removeBookmark,
  renameShelf,
  saveReaderPrefs,
  saveSettings,
  saveShelves,
  upsertBook,
  upsertProgress,
  type BookRecord,
  type ReaderTheme,
  type Shelf,
} from './store'

const app = document.querySelector('#app')!
const FONTS = ['Noto Serif TC', 'LXGW WenKai TC', 'Noto Sans TC']
const THEMES: ReaderTheme[] = ['paper', 'sepia', 'night']

function esc(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
}

function normalizeServerUrl(raw: string): string {
  return normalizeOpdsUrl(raw)
}

let currentReader: ReaderHandle | null = null
let currentPdf: PdfHandle | null = null
let currentPager: { prev(): Promise<void>; next(): Promise<void> } | null = null
let currentPrefs: ReaderPrefs | null = null
let navScreen: NavScreen = 'settings'
let shelfFeedDepth = 0

function closeOverlay() {
  app.querySelectorAll('.overlay').forEach((o) => o.remove())
}

async function closeReader() {
  closeOverlay()
  try {
    await setVolumeKeysEnabled(false)
  } catch {
    // native bridge unavailable
  }
  try {
    await flushProgressSave()
  } catch {
    // keep closing even if progress write failed
  }
  try {
    currentReader?.destroy()
  } catch {
    // teardown best effort
  }
  try {
    currentPdf?.destroy()
  } catch {
    // teardown best effort
  }
  currentReader = null
  currentPdf = null
  currentPager = null
  await showShelfOrSettings()
}

async function applyPrefs(p: ReaderPrefs) {
  currentPrefs = p
  await saveReaderPrefs(p)
  document.querySelector<HTMLElement>('.reader-root')?.setAttribute('data-theme', p.theme)
  updateReaderBar()
  await currentReader?.applyPrefs(p)
}

function updateReaderBar() {
  const p = currentPrefs
  if (!p) return
  const set = (id: string, text: string) => {
    const el = document.querySelector<HTMLElement>(id)
    if (el) el.textContent = text
  }
  set('#btn-direction', p.vertical ? '直式' : '橫式')
  set('#btn-font', p.fontFamily.replace(' TC', ''))
  set('#btn-theme', { paper: '紙色', sepia: '米色', night: '夜間' }[p.theme])
  set('#btn-volume', p.invertVolumeKeys ? '音量鍵反轉：開' : '音量鍵反轉：關')
}

function openOverlay(title: string, render: (body: HTMLElement) => void, opts?: { readerTheme?: boolean }) {
  closeOverlay()
  const ov = document.createElement('div')
  ov.className = 'overlay' + (opts?.readerTheme ? ' reader-overlay' : '')
  if (opts?.readerTheme) ov.dataset.theme = currentPrefs?.theme ?? 'paper'
  ov.innerHTML = `
    <header class="ios-bar">
      <button class="ios-back" data-close>‹ 返回</button>
      <h1 class="ios-title">${esc(title)}</h1>
      <span></span>
    </header>
    <div class="overlay-list" id="overlay-body"></div>
  `
  ov.querySelector('[data-close]')!.addEventListener('click', () => ov.remove())
  render(ov.querySelector('#overlay-body') as HTMLElement)
  app.append(ov)
}

async function showReader(blob: Blob, bookId: string, format: 'epub' | 'pdf' = 'epub') {
  navScreen = 'reader'
  const prefs = await loadReaderPrefs()
  currentPrefs = prefs
  const record = await getBook(bookId)
  const title = record?.title ?? bookId

  if (format === 'pdf') {
    app.innerHTML = `
      <div class="reader-root" data-theme="${prefs.theme}">
        <div class="reader-chrome" id="reader-chrome" style="display:none">
          <header class="ios-bar">
            <button class="ios-back" id="btn-back">‹ 返回</button>
            <h1 class="ios-title">${esc(title)}</h1>
            <span></span>
          </header>
          <div class="reader-bar" id="reader-bar">
            <button id="btn-pdf-prev">上一頁</button>
            <button id="btn-pdf-next">下一頁</button>
            <span class="spacer"></span>
            <span id="pdf-page-label"></span>
          </div>
        </div>
        <div class="reader-host" id="reader-host"></div>
      </div>
    `
    const host = app.querySelector<HTMLElement>('#reader-host')!
    const chrome = app.querySelector<HTMLElement>('#reader-chrome')!
    const label = app.querySelector<HTMLElement>('#pdf-page-label')!
    const { openPdf } = await import('./pdf')
    currentPdf = await openPdf(host, blob, {
      initialPage: record?.pdfPage,
      onPage: (page, total) => {
        label.textContent = `${page} / ${total}`
        void upsertBook({
          id: bookId,
          pdfPage: page,
          fraction: total > 1 ? (page - 1) / (total - 1) : 0,
          updatedAt: Date.now(),
        })
      },
    })
    currentPager = currentPdf
    host.addEventListener('click', (ev) => {
      const ratio = ev.clientX / Math.max(1, host.clientWidth)
      if (ratio >= 1 / 3 && ratio <= 2 / 3) {
        chrome.style.display = chrome.style.display === 'none' ? '' : 'none'
      }
    })
    app.querySelector('#btn-back')!.addEventListener('click', () => void closeReader())
    app.querySelector('#btn-pdf-prev')!.addEventListener('click', () => void currentPdf?.prev())
    app.querySelector('#btn-pdf-next')!.addEventListener('click', () => void currentPdf?.next())
    await bindVolumeKeys({
      isInverted: () => currentPrefs?.invertVolumeKeys ?? false,
      onPage: (turn) => void (turn === 'prev' ? currentPager?.prev() : currentPager?.next()),
    })
    await setVolumeKeysEnabled(true)
    return
  }

  app.innerHTML = `
    <div class="reader-root" data-theme="${prefs.theme}">
      <div class="reader-chrome" id="reader-chrome" style="display:none">
        <header class="ios-bar">
          <button class="ios-back" id="btn-back">‹ 返回</button>
          <h1 class="ios-title">${esc(title)}</h1>
          <span></span>
        </header>
        <div class="reader-bar" id="reader-bar">
          <button id="btn-toc">目錄</button>
          <button id="btn-prev-chapter">上一章</button>
          <button id="btn-next-chapter">下一章</button>
          <button id="btn-add-bookmark">＋書籤</button>
          <button id="btn-bookmarks">書籤</button>
          <button id="btn-direction"></button>
          <button id="btn-font"></button>
          <button id="btn-font-minus" aria-label="減小字體">A−</button>
          <button id="btn-font-plus" aria-label="放大字體">A+</button>
          <button id="btn-theme"></button>
          <button id="btn-volume"></button>
        </div>
      </div>
      <div class="reader-host" id="reader-host"></div>
    </div>
  `
  const host = app.querySelector<HTMLElement>('#reader-host')!
  const chrome = app.querySelector<HTMLElement>('#reader-chrome')!
  updateReaderBar()

  const toggleChrome = () => {
    chrome.style.display = chrome.style.display === 'none' ? '' : 'none'
  }
  currentReader = await openBook(
    host,
    { blob, id: bookId, initialCfi: record?.cfi },
    prefs,
    (cfi, fraction) => void upsertProgress(bookId, cfi, fraction),
    { onToggleToolbar: toggleChrome },
  )
  currentPager = currentReader
  await bindVolumeKeys({
    isInverted: () => currentPrefs?.invertVolumeKeys ?? false,
    onPage: (turn) => void (turn === 'prev' ? currentPager?.prev() : currentPager?.next()),
  })
  await setVolumeKeysEnabled(true)

  const on = (id: string, fn: () => void | Promise<void>) =>
    app.querySelector(id)?.addEventListener('click', () => void fn())

  on('#btn-back', () => closeReader())
  on('#btn-toc', () => {
    const items = currentReader?.toc() ?? []
    openOverlay(
      '目錄',
      (body) => {
        body.innerHTML = items
          .map((t, i) => `<button data-idx="${i}">${esc(t.label || t.href)}</button>`)
          .join('')
        body.querySelectorAll('button').forEach((b) =>
          b.addEventListener('click', async () => {
            closeOverlay()
            const item = items[Number((b as HTMLElement).dataset.idx)]
            if (item) await currentReader?.goTo(item.href)
          }),
        )
      },
      { readerTheme: true },
    )
  })
  on('#btn-prev-chapter', () => currentReader?.prevChapter())
  on('#btn-next-chapter', () => currentReader?.nextChapter())
  on('#btn-add-bookmark', async () => {
    const cfi = currentReader?.currentCfi()
    if (!cfi) return
    await addBookmark(bookId, {
      cfi,
      label: currentReader?.currentChapterLabel() || '書籤',
      createdAt: Date.now(),
    })
    const btn = app.querySelector<HTMLElement>('#btn-add-bookmark')!
    const old = btn.textContent
    btn.textContent = '已存'
    setTimeout(() => (btn.textContent = old), 1200)
  })
  on('#btn-bookmarks', async () => {
    const show = async () => {
      const items = (await getBook(bookId))?.bookmarks ?? []
      openOverlay(
        '書籤',
        (body) => {
          body.innerHTML = items.length
            ? items
                .map(
                  (b, i) =>
                    `<div class="bm-row"><button data-bm="${i}">${esc(b.label)} · ${new Date(b.createdAt).toLocaleDateString()}</button><button class="bm-del" data-del="${i}" aria-label="刪除書籤">×</button></div>`,
                )
                .join('')
            : '<p class="hint">尚無書籤，按「＋書籤」加入目前頁面。</p>'
          body.querySelectorAll('button[data-bm]').forEach((btn) =>
            btn.addEventListener('click', async () => {
              closeOverlay()
              const b = items[Number((btn as HTMLElement).dataset.bm)]
              if (b) await currentReader?.goTo(b.cfi)
            }),
          )
          body.querySelectorAll('button[data-del]').forEach((btn) =>
            btn.addEventListener('click', async () => {
              const b = items[Number((btn as HTMLElement).dataset.del)]
              if (b) {
                await removeBookmark(bookId, b.cfi)
                await show()
              }
            }),
          )
        },
        { readerTheme: true },
      )
    }
    await show()
  })
  on('#btn-direction', async () => {
    if (currentPrefs) await applyPrefs({ ...currentPrefs, vertical: !currentPrefs.vertical })
  })
  on('#btn-font', async () => {
    if (!currentPrefs) return
    const next = FONTS[(FONTS.indexOf(currentPrefs.fontFamily) + 1) % FONTS.length]
    await applyPrefs({ ...currentPrefs, fontFamily: next })
  })
  on('#btn-font-minus', async () => {
    if (currentPrefs) await applyPrefs({ ...currentPrefs, fontSize: Math.max(14, currentPrefs.fontSize - 2) })
  })
  on('#btn-font-plus', async () => {
    if (currentPrefs) await applyPrefs({ ...currentPrefs, fontSize: Math.min(32, currentPrefs.fontSize + 2) })
  })
  on('#btn-theme', async () => {
    if (!currentPrefs) return
    const next = THEMES[(THEMES.indexOf(currentPrefs.theme) + 1) % THEMES.length]
    await applyPrefs({ ...currentPrefs, theme: next })
  })
  on('#btn-volume', async () => {
    if (currentPrefs) await applyPrefs({ ...currentPrefs, invertVolumeKeys: !currentPrefs.invertVolumeKeys })
  })
}

let shelfNextUrl: string | undefined
let shelfSearchUrl: string | undefined

function resolveUrl(href: string, base: string): string {
  try {
    return new URL(href, base).toString()
  } catch {
    return href
  }
}

async function loadCovers(creds: Credentials, base: string) {
  for (const img of app.querySelectorAll<HTMLImageElement>('img[data-cover]')) {
    try {
      const blob = await fetchBlobWithAuth(resolveUrl(img.dataset.cover!, base), creds)
      img.src = URL.createObjectURL(blob)
    } catch {
      img.remove()
    }
  }
}

async function showShelfOrSettings() {
  const s = await loadSettings()
  if (s.serverUrl) void showShelf()
  else void showSettingsScreen()
}

async function showShelf() {
  navScreen = 'shelf'
  closeOverlay()
  const settings = await loadSettings()
  const creds: Credentials = { username: settings.username, password: settings.password }
  const base = settings.serverUrl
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
  app.querySelector('#goto-settings')!.addEventListener('click', () => void showSettingsScreen())
  let currentFeedUrl = base
  let feedTitle = ''
  const feedStack: string[] = []
  const updateBar = () => {
    app.querySelector<HTMLButtonElement>('#feed-back')!.hidden = feedStack.length === 0
    shelfFeedDepth = feedStack.length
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
    setStatus('開啟中…')
    const rec0 = await getBook(id)
    try {
      const blob = await readBookBlob(filePath)
      setStatus('')
      await showReader(blob, id, rec0?.format ?? 'epub')
      return
    } catch {
      const rec = rec0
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
        const blob = await readBookBlob(fresh.filePath)
        setStatus('')
        await showReader(blob, id, fresh.format ?? 'epub')
      } catch (err) {
        setStatus(`重新下載失敗：${err instanceof Error ? err.message : String(err)}`, 'error')
      }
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
            let shelvesNow = deleteShelf(shelves, id)
            await saveShelves(shelvesNow)
            for (const b of await getBooks()) {
              if (b.shelfIds?.includes(id)) await assignBookShelf(b.id, id, false)
            }
            if (selectedShelf === id) selectedShelf = null
            renameId = null
            await render()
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

  const renderLocal = async () => {
    const [all, shelves] = await Promise.all([getBooks(), loadShelves()])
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
                <span class="badge local">已下載</span>
                <button class="chip" data-assign="${esc(b.id)}">書架</button>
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
    section.querySelectorAll<HTMLButtonElement>('button[data-shelf-filter]').forEach((btn) =>
      btn.addEventListener('click', async () => {
        selectedShelf = btn.dataset.shelfFilter || null
        await renderLocal()
      }),
    )
    section.querySelector('#shelf-manage-btn')?.addEventListener('click', () => showShelfManager())
    void loadCovers(creds, base)
  }

  let onlineEntries: OpdsEntry[] = []
  const renderOnline = async () => {
    const downloaded = new Set((await getBooks()).filter((b) => b.filePath).map((b) => b.id))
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
    void loadCovers(creds, base)
  }

  const loadFeed = async (url: string, replace: boolean) => {
    setStatus('連線中…')
    const feed: OpdsFeed = await fetchOpds(resolveUrl(url, base), creds)
    currentFeedUrl = url
    feedTitle = feedStack.length ? feed.title : ''
    updateBar()
    shelfNextUrl = feed.nextUrl
    shelfSearchUrl = feed.searchUrl
    onlineEntries = replace ? feed.entries : [...onlineEntries, ...feed.entries]
    await renderOnline()
    app.querySelector<HTMLButtonElement>('#more-btn')!.hidden = !shelfNextUrl
    setStatus('')
  }

  app.querySelector('#feed-back')!.addEventListener('click', async () => {
    const prev = feedStack.pop()
    if (!prev) return
    try {
      await loadFeed(prev, true)
    } catch (err) {
      setStatus(`載入失敗：${err instanceof Error ? err.message : String(err)}`, 'error')
    }
  })

  app.querySelector('#more-btn')!.addEventListener('click', async () => {
    if (!shelfNextUrl) return
    try {
      await loadFeed(shelfNextUrl, false)
    } catch (err) {
      setStatus(`載入失敗：${err instanceof Error ? err.message : String(err)}`, 'error')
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

async function showSettingsScreen() {
  navScreen = 'settings'
  closeOverlay()
  const s = await loadSettings()
  app.innerHTML = `
    <main class="screen">
      <header class="ios-bar">
        <button class="ios-back" id="settings-back" ${s.serverUrl ? '' : 'hidden'}>‹ 返回</button>
        <h1 class="ios-title">設定</h1>
        <span></span>
      </header>
      <p class="hint">填寫你的 Calibre-Web OPDS 網址與帳號密碼，本機書庫將由此同步。</p>
      <form id="settings-form">
        <div class="field">
          <label for="serverUrl">伺服器網址</label>
          <input id="serverUrl" inputmode="url" placeholder="https://example.com/opds" autocomplete="off" value="${esc(s.serverUrl)}" />
        </div>
        <div class="field">
          <label for="username">使用者名稱</label>
          <input id="username" autocomplete="username" value="${esc(s.username)}" />
        </div>
        <div class="field">
          <label for="password">密碼</label>
          <input id="password" type="password" autocomplete="current-password" value="${esc(s.password)}" />
        </div>
        <div class="field">
          <label for="downloadDir">下載目錄（兼本地書庫）</label>
          <input id="downloadDir" readonly placeholder="App 內部目錄（預設）" value="${esc(s.downloadDirPath ?? '')}" />
          <div class="actions">
            <button type="button" id="pick-dir-btn">選擇目錄</button>
            <button type="button" id="clear-dir-btn" ${s.downloadDirUri ? '' : 'hidden'}>清除（改用內部目錄）</button>
          </div>
        </div>
        <div class="actions">
          <button type="submit" class="primary">儲存設定</button>
          <button type="button" id="test-btn">測試連線</button>
        </div>
        <p class="status" id="status" role="status"></p>
      </form>
      <div class="field">
        <label>本機書庫</label>
        <div class="actions">
          <button type="button" id="add-books-btn">新增書籍</button>
          <button type="button" id="scan-dir-btn">掃描下載目錄</button>
        </div>
        <p class="hint">支援 EPUB、PDF、TXT（TXT 會自動轉成 EPUB；中英文檔名皆可）。掃描會把下載目錄裡的 EPUB/PDF/TXT 加入本機書庫。</p>
      </div>
      <div class="field">
        <label>閱讀紀錄（進度與書籤）</label>
        <div class="actions">
          <button type="button" id="export-btn">匯出紀錄</button>
          <button type="button" id="import-btn">匯入紀錄</button>
        </div>
        <p class="hint">匯出成 JSON 檔，可在另一台裝置匯入還原進度與書籤。</p>
      </div>
      <div class="field">
        <label>版本與更新</label>
        <p class="hint">目前版本：v${esc(__APP_VERSION__)}</p>
        <div class="actions">
          <a class="link-btn primary" id="github-link" href="https://github.com/caramel623/calibre-web-reader/releases" target="_blank" rel="noopener">GitHub 專案／下載最新版</a>
        </div>
        <p class="hint">在 GitHub Releases 下載新版 APK；安裝新版前不必移除舊版（同一簽章可直接覆蓋）。</p>
      </div>
      <div class="field">
        <label for="local-epub">開啟本機 EPUB（測試用）</label>
        <input id="local-epub" type="file" accept=".epub,application/epub+zip" />
      </div>
    </main>
  `

  const form = app.querySelector<HTMLFormElement>('#settings-form')!
  const status = app.querySelector<HTMLElement>('#status')!
  let pendingDir: { uri: string; path: string } | null = s.downloadDirUri
    ? { uri: s.downloadDirUri, path: s.downloadDirPath ?? '' }
    : null
  const readForm = () => ({
    serverUrl: normalizeServerUrl(app.querySelector<HTMLInputElement>('#serverUrl')!.value),
    username: app.querySelector<HTMLInputElement>('#username')!.value.trim(),
    password: app.querySelector<HTMLInputElement>('#password')!.value,
    downloadDirUri: pendingDir?.uri,
    downloadDirPath: pendingDir?.path,
  })

  app.querySelector('#settings-back')?.addEventListener('click', () => void showShelf())

  app.querySelector('#pick-dir-btn')?.addEventListener('click', async () => {
    const picked = await pickDirectory()
    if (!picked) {
      status.className = 'status'
      status.textContent = '未選擇目錄（或目前平台不支援）。'
      return
    }
    pendingDir = picked
    app.querySelector<HTMLInputElement>('#downloadDir')!.value = picked.path
    app.querySelector<HTMLButtonElement>('#clear-dir-btn')!.hidden = false
    status.className = 'status ok'
    status.textContent = '已選擇目錄，記得按「儲存設定」。'
  })
  app.querySelector('#clear-dir-btn')?.addEventListener('click', () => {
    pendingDir = null
    app.querySelector<HTMLInputElement>('#downloadDir')!.value = ''
    app.querySelector<HTMLButtonElement>('#clear-dir-btn')!.hidden = true
  })

  form.addEventListener('submit', async (e) => {
    e.preventDefault()
    await saveSettings(readForm())
    app.querySelector<HTMLButtonElement>('#settings-back')!.hidden = false
    status.className = 'status ok'
    status.textContent = '已儲存。'
  })

  app.querySelector('#test-btn')!.addEventListener('click', async () => {
    const settings = readForm()
    if (!settings.serverUrl) {
      status.className = 'status error'
      status.textContent = '請先填寫伺服器網址。'
      return
    }
    status.className = 'status'
    status.textContent = '連線中…'
    try {
      const feed = await fetchOpds(settings.serverUrl, settings)
      status.className = 'status ok'
      status.textContent = `連線成功：${feed.title || settings.serverUrl}`
    } catch (err) {
      status.className = 'status error'
      status.textContent = `連線失敗：${err instanceof Error ? err.message : String(err)}（已填內容保留，可直接修正重試）`
    }
  })

  app.querySelector('#add-books-btn')?.addEventListener('click', async () => {
    const files = await pickFiles()
    if (!files) return
    if (!files.length) {
      status.className = 'status'
      status.textContent = '未選擇檔案。'
      return
    }
    const ok: string[] = []
    const bad: string[] = []
    for (const f of files) {
      try {
        const rec = await importBookFile(f.uri, f.name)
        ok.push(rec.title ?? f.name)
      } catch (err) {
        bad.push(f.name)
      }
      status.className = 'status'
      status.textContent = `匯入中… ${ok.length + bad.length}/${files.length}`
    }
    status.className = bad.length ? 'status error' : 'status ok'
    status.textContent = `已新增 ${ok.length} 本${ok.length ? '：' + ok.join('、') : ''}${bad.length ? `；失敗 ${bad.length} 個（${bad.join('、')}）` : ''}`
  })

  app.querySelector('#scan-dir-btn')?.addEventListener('click', async () => {
    status.className = 'status'
    status.textContent = '掃描中…'
    try {
      const added = await scanCustomLibrary()
      status.className = 'status ok'
      status.textContent = added.length
        ? `新增 ${added.length} 本：${added.map((b) => b.title).join('、')}`
        : '沒有新書（或尚未設定下載目錄）。'
    } catch (err) {
      status.className = 'status error'
      status.textContent = `掃描失敗：${err instanceof Error ? err.message : String(err)}`
    }
  })

  app.querySelector('#export-btn')?.addEventListener('click', async () => {
    const created = await createExportFile('calibre-reader-records.json')
    if (!created) {
      status.className = 'status'
      status.textContent = '已取消匯出。'
      return
    }
    try {
      await writeTextFile(created.uri, await exportRecords())
      status.className = 'status ok'
      status.textContent = `已匯出到 ${created.path}`
    } catch (err) {
      status.className = 'status error'
      status.textContent = `匯出失敗：${err instanceof Error ? err.message : String(err)}`
    }
  })

  app.querySelector('#import-btn')?.addEventListener('click', async () => {
    const picked = await pickImportFile()
    if (!picked) {
      status.className = 'status'
      status.textContent = '已取消匯入。'
      return
    }
    try {
      const count = await importRecords(await readTextFile(picked.uri))
      status.className = 'status ok'
      status.textContent = `已匯入 ${count} 本書的紀錄。`
    } catch (err) {
      status.className = 'status error'
      status.textContent = `匯入失敗：${err instanceof Error ? err.message : String(err)}`
    }
  })

  app.querySelector<HTMLInputElement>('#local-epub')!.addEventListener('change', async (e) => {
    const file = (e.target as HTMLInputElement).files?.[0]
    if (file) await showReader(file, 'local:' + file.name + ':' + file.size)
  })
}

void App.addListener('backButton', async () => {
  const overlay = app.querySelector('.overlay')
  if (overlay) {
    closeOverlay()
    return
  }
  const settings = await loadSettings()
  const action = resolveBack(navScreen, {
    hasServer: Boolean(settings.serverUrl),
    feedDepth: shelfFeedDepth,
  })
  switch (action) {
    case 'close-reader':
      await closeReader()
      break
    case 'pop-feed':
      app.querySelector<HTMLButtonElement>('#feed-back')?.click()
      break
    case 'to-shelf':
      void showShelf()
      break
    case 'exit':
      if (Capacitor.isNativePlatform()) await App.exitApp()
      break
  }
})

void showShelfOrSettings()
