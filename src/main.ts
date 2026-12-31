import './style.css'
import './fonts.css'
import { App } from '@capacitor/app'
import { Capacitor } from '@capacitor/core'
import { resolveBack, type NavScreen } from './back'
import type { PdfHandle } from './pdf'
import { openBook, type ReaderHandle, type ReaderPrefs } from './reader'
import { showSettingsScreen } from './settings'
import { showShelf } from './shelf'
import {
  addBookmark,
  flushProgressSave,
  getBook,
  loadReaderPrefs,
  loadSettings,
  removeBookmark,
  saveReaderPrefs,
  upsertBook,
  upsertProgress,
  type ReaderTheme,
} from './store'
import { app, closeOverlay, esc, openOverlay } from './ui'
import { bindVolumeKeys, setVolumeKeysEnabled } from './volume'

const FONTS = ['Noto Serif TC', 'LXGW WenKai TC', 'Noto Sans TC']
const THEMES: ReaderTheme[] = ['paper', 'sepia', 'night']

let currentReader: ReaderHandle | null = null
let currentPdf: PdfHandle | null = null
let currentPager: { prev(): Promise<void>; next(): Promise<void> } | null = null
let currentPrefs: ReaderPrefs | null = null
let navScreen: NavScreen = 'settings'
let shelfFeedDepth = 0
let shelfNotice: { text: string; error?: boolean } | null = null
// Invalidates async reader work when the visible screen changed (back press, new open).
let screenToken = 0

function takeNotice() {
  const n = shelfNotice
  shelfNotice = null
  return n
}

// Token of the reader flow that currently owns the native volume keys (null = unclaimed).
let volumeOwner: number | null = null

async function teardownReader() {
  closeOverlay()
  try {
    await setVolumeKeysEnabled(false)
  } catch {
    // native bridge unavailable
  }
  volumeOwner = null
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
}

async function closeReader() {
  screenToken++
  await teardownReader()
  try {
    await flushProgressSave()
  } catch {
    // keep closing even if the progress write failed
  }
  await showShelfOrSettings()
}

async function openReaderFor(blob: Blob, bookId: string, format: 'epub' | 'pdf') {
  const token = ++screenToken
  try {
    await showReader(blob, bookId, format, token)
  } catch (err) {
    if (token !== screenToken) return
    await teardownReader()
    shelfNotice = {
      text: `無法開啟這本書：${err instanceof Error ? err.message : String(err)}`,
      error: true,
    }
    await showShelfOrSettings()
  }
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

async function showReader(blob: Blob, bookId: string, format: 'epub' | 'pdf', token: number) {
  navScreen = 'reader'
  // Give up on an open whose screen is gone. Before we enabled the native
  // volume keys we never touch them; a newer flow enables them itself.
  const destroyIfStale = (h: ReaderHandle | PdfHandle): boolean => {
    if (token === screenToken) return false
    try {
      h.destroy()
    } catch {
      // teardown best effort
    }
    return true
  }
  // Same, but after claiming the volume keys and enabling them: undo the
  // enable only if this flow still owns them. If a newer reader claimed them,
  // leave the native state to it.
  const giveUpAfterEnable = async (h: ReaderHandle | PdfHandle): Promise<boolean> => {
    if (token === screenToken) return false
    if (volumeOwner === token) {
      volumeOwner = null
      try {
        await setVolumeKeysEnabled(false)
      } catch {
        // native bridge unavailable
      }
    }
    try {
      h.destroy()
    } catch {
      // teardown best effort
    }
    return true
  }
  const prefs = await loadReaderPrefs()
  if (token !== screenToken) return
  currentPrefs = prefs
  const record = await getBook(bookId)
  if (token !== screenToken) return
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
    const pdf = await openPdf(host, blob, {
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
    if (destroyIfStale(pdf)) return
    currentPdf = pdf
    currentPager = pdf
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
    if (destroyIfStale(pdf)) return
    volumeOwner = token
    await setVolumeKeysEnabled(true)
    if (await giveUpAfterEnable(pdf)) return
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
  const reader = await openBook(
    host,
    { blob, initialCfi: record?.cfi },
    prefs,
    (cfi, fraction) => void upsertProgress(bookId, cfi, fraction),
    { onToggleToolbar: toggleChrome },
  )
  if (destroyIfStale(reader)) return
  currentReader = reader
  currentPager = reader
  await bindVolumeKeys({
    isInverted: () => currentPrefs?.invertVolumeKeys ?? false,
    onPage: (turn) => void (turn === 'prev' ? currentPager?.prev() : currentPager?.next()),
  })
  if (destroyIfStale(reader)) return
  volumeOwner = token
  await setVolumeKeysEnabled(true)
  if (await giveUpAfterEnable(reader)) return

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
      { theme: currentPrefs?.theme ?? 'paper' },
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
        { theme: currentPrefs?.theme ?? 'paper' },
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

function renderShelf() {
  screenToken++
  navScreen = 'shelf'
  shelfFeedDepth = 0
  void showShelf({
    openReader: openReaderFor,
    showSettings: renderSettings,
    takeNotice,
    setFeedDepth: (depth) => {
      shelfFeedDepth = depth
    },
  })
}

function renderSettings() {
  screenToken++
  navScreen = 'settings'
  closeOverlay()
  void showSettingsScreen({ showShelf: renderShelf })
}

async function showShelfOrSettings() {
  const s = await loadSettings()
  if (s.serverUrl) renderShelf()
  else renderSettings()
}

document.addEventListener('visibilitychange', () => {
  if (document.hidden) void flushProgressSave()
})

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
      renderShelf()
      break
    case 'exit':
      if (Capacitor.isNativePlatform()) await App.exitApp()
      break
  }
})

void showShelfOrSettings()
