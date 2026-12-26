import './style.css'
import './fonts.css'
import { fetchOpds } from './opds'
import { openBook, type ReaderHandle, type ReaderPrefs } from './reader'
import { bindVolumeKeys, setVolumeKeysEnabled } from './volume'
import {
  flushProgressSave,
  getBook,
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
  return raw.trim().replace(/\/+$/, '')
}

let currentReader: ReaderHandle | null = null
let currentPrefs: ReaderPrefs | null = null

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
  const prefs = await loadReaderPrefs()
  currentPrefs = prefs
  const record = await getBook(bookId)
  app.innerHTML = `
    <div class="reader-root" data-theme="${prefs.theme}">
      <div class="reader-bar" id="reader-bar">
        <button id="btn-back" class="primary">返回</button>
        <button id="btn-toc">目錄</button>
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

  on('#btn-back', async () => {
    await setVolumeKeysEnabled(false)
    await flushProgressSave()
    currentReader?.destroy()
    currentReader = null
    void showSettingsScreen()
  })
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

async function showSettingsScreen() {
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
        <div class="actions">
          <button type="submit" class="primary">儲存設定</button>
          <button type="button" id="test-btn">測試連線</button>
        </div>
        <p class="status" id="status" role="status"></p>
      </form>
      <div class="field">
        <label for="local-epub">開啟本機 EPUB（測試用）</label>
        <input id="local-epub" type="file" accept=".epub,application/epub+zip" />
      </div>
    </main>
  `

  const form = app.querySelector<HTMLFormElement>('#settings-form')!
  const status = app.querySelector<HTMLElement>('#status')!
  const readForm = () => ({
    serverUrl: normalizeServerUrl(app.querySelector<HTMLInputElement>('#serverUrl')!.value),
    username: app.querySelector<HTMLInputElement>('#username')!.value.trim(),
    password: app.querySelector<HTMLInputElement>('#password')!.value,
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

  app.querySelector<HTMLInputElement>('#local-epub')!.addEventListener('change', async (e) => {
    const file = (e.target as HTMLInputElement).files?.[0]
    if (file) await showReader(file, 'local:' + file.name + ':' + file.size)
  })
}

void showSettingsScreen()
