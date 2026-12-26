import './style.css'
import { fetchOpds } from './opds'
import { loadSettings, saveSettings } from './store'

const app = document.querySelector('#app')!

function normalizeServerUrl(raw: string): string {
  return raw.trim().replace(/\/+$/, '')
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
          <input id="serverUrl" inputmode="url" placeholder="https://example.com/opds" autocomplete="off" value="${s.serverUrl}" />
        </div>
        <div class="field">
          <label for="username">使用者名稱</label>
          <input id="username" autocomplete="username" value="${s.username}" />
        </div>
        <div class="field">
          <label for="password">密碼</label>
          <input id="password" type="password" autocomplete="current-password" value="${s.password}" />
        </div>
        <div class="actions">
          <button type="submit" class="primary">儲存設定</button>
          <button type="button" id="test-btn">測試連線</button>
        </div>
        <p class="status" id="status" role="status"></p>
      </form>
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
    const settings = readForm()
    await saveSettings(settings)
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
}

void showSettingsScreen()
