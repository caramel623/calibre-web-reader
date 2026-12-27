import './style.css'
import './fonts.css'
import { App } from '@capacitor/app'
import { Capacitor } from '@capacitor/core'
import { resolveBack, type NavScreen } from './back'
import { downloadBook, fetchBlobWithAuth, readBookBlob } from './download'
import {
  fetchOpds,
  normalizeOpdsUrl,
  type Credentials,
  type OpdsEntry,
  type OpdsFeed,
} from './opds'
import { openBook, type ReaderHandle, type ReaderPrefs } from './reader'
import {
  createExportFile,
  pickDirectory,
  pickImportFile,
  readTextFile,
  writeTextFile,
} from './storageDir'
import { bindVolumeKeys, setVolumeKeysEnabled } from './volume'
import {
  addBookmark,
  exportRecords,
  flushProgressSave,
  getBook,
  getBooks,
  importRecords,
  removeBookmark,
  loadReaderPrefs,
  loadSettings,
  saveReaderPrefs,
  saveSettings,
  upsertProgress,
  type ReaderTheme,
} from './store'

const app = document.querySelector('#app')!
const FONTS = ['Noto Serif TC', 'LXGW WenKai TC', 'Noto Sans TC']
const THEMES: ReaderTheme[] = ['paper', 'sepia', 'night']

function esc(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;')
}

function normalizeServerUrl(raw: string): string {
  return normalizeOpdsUrl(raw)
}

let currentReader: ReaderHandle | null = null
let currentPrefs: ReaderPrefs | null = null
let navScreen: NavScreen = 'settings'
let shelfFeedDepth = 0

async function closeReader() {
  await setVolumeKeysEnabled(false)
  await flushProgressSave()
  currentReader?.destroy()
  currentReader = null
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

async function showReader(blob: Blob, bookId: string) {
  navScreen = 'reader'
  const prefs = await loadReaderPrefs()
  currentPrefs = prefs
  const record = await getBook(bookId)
  app.innerHTML = `
    <div class="reader-root" data-theme="${prefs.theme}">
      <div class="reader-bar" id="reader-bar">
        <button id="btn-back" class="primary">返回</button>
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
        <span class="spacer"></span>
        <button id="btn-volume"></button>
      </div>
      <div class="reader-host" id="reader-host"></div>
      <div class="reader-toc" id="reader-toc" hidden></div>
    </div>
  `
  const host = app.querySelector<HTMLElement>('#reader-host')!
  const bar = app.querySelector<HTMLElement>('#reader-bar')!
  const tocEl = app.querySelector<HTMLElement>('#reader-toc')!
  updateReaderBar()

  const toggleBar = () => {
    bar.style.display = bar.style.display === 'none' ? '' : 'none'
  }
  bar.style.display = 'none'
  currentReader = await openBook(
    host,
    { blob, id: bookId, initialCfi: record?.cfi },
    prefs,
    (cfi, fraction) => void upsertProgress(bookId, cfi, fraction),
    { onToggleToolbar: toggleBar },
  )
  await bindVolumeKeys({
    isInverted: () => currentPrefs?.invertVolumeKeys ?? false,
    onPage: (turn) => void (turn === 'prev' ? currentReader?.prev() : currentReader?.next()),
  })
  await setVolumeKeysEnabled(true)

  const on = (id: string, fn: () => void | Promise<void>) =>
    app.querySelector(id)?.addEventListener('click', () => void fn())

  on('#btn-back', () => closeReader())
  on('#btn-toc', () => {
    const items = currentReader?.toc() ?? []
    tocEl.innerHTML = items
      .map((t, i) => `<button data-idx="${i}">${esc(t.label || t.href)}</button>`)
      .join('')
    tocEl.hidden = false
    tocEl.querySelectorAll('button').forEach((b) =>
      b.addEventListener('click', async () => {
        tocEl.hidden = true
        const item = items[Number((b as HTMLElement).dataset.idx)]
        if (item) await currentReader?.goTo(item.href)
      }),
    )
    tocEl.onclick = (e) => {
      if (e.target === tocEl) tocEl.hidden = true
    }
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
    const items = (await getBook(bookId))?.bookmarks ?? []
    tocEl.innerHTML = items.length
      ? items
          .map(
            (b, i) =>
              `<div class="bm-row"><button data-bm="${i}">${esc(b.label)} · ${new Date(b.createdAt).toLocaleDateString()}</button><button class="bm-del" data-del="${i}" aria-label="刪除書籤">×</button></div>`,
          )
          .join('')
      : '<p class="hint">尚無書籤，按「＋書籤」加入目前頁面。</p>'
    tocEl.hidden = false
    tocEl.querySelectorAll('button[data-bm]').forEach((btn) =>
      btn.addEventListener('click', async () => {
        tocEl.hidden = true
        const b = items[Number((btn as HTMLElement).dataset.bm)]
        if (b) await currentReader?.goTo(b.cfi)
      }),
    )
    tocEl.querySelectorAll('button[data-del]').forEach((btn) =>
      btn.addEventListener('click', async () => {
        const b = items[Number((btn as HTMLElement).dataset.del)]
        if (b) {
          await removeBookmark(bookId, b.cfi)
          app.querySelector<HTMLElement>('#btn-bookmarks')?.click()
        }
      }),
    )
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
  const settings = await loadSettings()
  const creds: Credentials = { username: settings.username, password: settings.password }
  const base = settings.serverUrl
  app.innerHTML = `
    <main class="screen">
      <div class="topbar">
        <h1>書庫</h1>
        <span class="spacer"></span>
        <button id="feed-back" hidden>← 返回</button>
        <button id="goto-settings">設定</button>
      </div>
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
  const feedStack: string[] = []
  const updateBackButton = () => {
    app.querySelector<HTMLButtonElement>('#feed-back')!.hidden = feedStack.length === 0
    shelfFeedDepth = feedStack.length
  }

  const coverCell = (title: string, authorText: string, coverUrl?: string, short = false) =>
    `<span class="cover-wrap${short ? ' cover-short' : ''}">` +
    `<span class="cover-text"><span class="cover-title">${esc(title)}</span>` +
    (authorText ? `<span class="cover-author">${esc(authorText)}</span>` : '') +
    `</span>` +
    (coverUrl ? `<img class="cover-img" data-cover="${esc(resolveUrl(coverUrl, base))}" alt="" />` : '') +
    `</span>`

  const openRecord = async (id: string, filePath: string, entry?: OpdsEntry) => {
    setStatus('開啟中…')
    try {
      const blob = await readBookBlob(filePath)
      await showReader(blob, id)
      return
    } catch {
      const rec = await getBook(id)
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
        await showReader(blob, id)
      } catch (err) {
        setStatus(`重新下載失敗：${err instanceof Error ? err.message : String(err)}`, 'error')
      }
    }
  }

  const renderLocal = async () => {
    const local = (await getBooks())
      .filter((b) => b.filePath)
      .sort((a, b) => (b.updatedAt ?? 0) - (a.updatedAt ?? 0))
    const section = app.querySelector<HTMLElement>('#local-section')!
    if (!local.length) {
      section.innerHTML = ''
      return
    }
    section.innerHTML = `
      <h2 class="section-title">本機已下載</h2>
      <div class="book-grid">
        ${local
          .map(
            (b) => `
          <button class="book-row" data-local-id="${esc(b.id)}">
            ${coverCell(b.title ?? b.id, (b.authors ?? []).join('、'), b.coverUrl, false)}
            <span class="meta">
              <span class="title">${esc(b.title ?? b.id)}</span>
              <span class="authors">${esc((b.authors ?? []).join('、'))}${b.fraction != null ? ` · ${Math.round(b.fraction * 100)}%` : ''}</span>
            </span>
            <span class="badge local">已下載</span>
          </button>`,
          )
          .join('')}
      </div>
    `
    section.querySelectorAll('button[data-local-id]').forEach((btn) =>
      btn.addEventListener('click', async () => {
        const rec = local.find((b) => b.id === (btn as HTMLElement).dataset.localId)
        if (rec?.filePath) await openRecord(rec.id, rec.filePath)
      }),
    )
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
    updateBackButton()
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
  const s = await loadSettings()
  app.innerHTML = `
    <main class="screen">
      <h1>Calibre Reader 設定</h1>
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
          <label for="downloadDir">電子書下載目錄</label>
          <input id="downloadDir" readonly placeholder="App 內部目錄（預設）" value="${esc(s.downloadDirPath ?? '')}" />
          <div class="actions">
            <button type="button" id="pick-dir-btn">選擇目錄</button>
            <button type="button" id="clear-dir-btn" ${s.downloadDirUri ? '' : 'hidden'}>清除（改用內部目錄）</button>
          </div>
        </div>
        <div class="actions">
          <button type="submit" class="primary">儲存設定</button>
          <button type="button" id="test-btn">測試連線</button>
          <button type="button" id="shelf-btn" ${s.serverUrl ? '' : 'hidden'}>返回書庫</button>
        </div>
        <p class="status" id="status" role="status"></p>
      </form>
      <div class="field">
        <label for="local-epub">開啟本機 EPUB（測試用）</label>
        <input id="local-epub" type="file" accept=".epub,application/epub+zip" />
      </div>
      <div class="field">
        <label>閱讀紀錄（進度與書籤）</label>
        <div class="actions">
          <button type="button" id="export-btn">匯出紀錄</button>
          <button type="button" id="import-btn">匯入紀錄</button>
        </div>
        <p class="hint">匯出成 JSON 檔，可在另一台裝置匯入還原進度與書籤。</p>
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

  app.querySelector('#shelf-btn')?.addEventListener('click', async () => {
    await saveSettings(readForm())
    void showShelf()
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
