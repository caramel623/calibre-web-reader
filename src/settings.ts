import { importBookFile, scanCustomLibrary } from './download'
import { fetchOpds, normalizeOpdsUrl } from './opds'
import {
  createExportFile,
  pickDirectory,
  pickFiles,
  pickImportFile,
  readTextFile,
  writeTextFile,
} from './storageDir'
import { exportRecords, importRecords, loadSettings, saveSettings } from './store'
import { app, esc } from './ui'

export interface SettingsDeps {
  showShelf(): void
}

export async function showSettingsScreen(deps: SettingsDeps) {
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
    </main>
  `

  const form = app.querySelector<HTMLFormElement>('#settings-form')!
  const status = app.querySelector<HTMLElement>('#status')!
  let pendingDir: { uri: string; path: string } | null = s.downloadDirUri
    ? { uri: s.downloadDirUri, path: s.downloadDirPath ?? '' }
    : null
  const readForm = () => ({
    serverUrl: normalizeOpdsUrl(app.querySelector<HTMLInputElement>('#serverUrl')!.value),
    username: app.querySelector<HTMLInputElement>('#username')!.value.trim(),
    password: app.querySelector<HTMLInputElement>('#password')!.value,
    downloadDirUri: pendingDir?.uri,
    downloadDirPath: pendingDir?.path,
  })

  app.querySelector('#settings-back')?.addEventListener('click', () => deps.showShelf())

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
      const feed = await fetchOpds(settings.serverUrl, settings, settings.serverUrl)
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
      } catch {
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
      const { added, failed } = await scanCustomLibrary()
      const failedMsg = failed.length ? `；無法處理 ${failed.length} 個（${failed.join('、')}）` : ''
      status.className = failed.length ? 'status error' : 'status ok'
      status.textContent = added.length
        ? `新增 ${added.length} 本：${added.map((b) => b.title).join('、')}${failedMsg}`
        : `沒有新書（或尚未設定下載目錄）。${failedMsg}`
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
}
