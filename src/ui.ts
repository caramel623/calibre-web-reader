export const app = document.querySelector('#app')!

export function esc(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
}

export function closeOverlay() {
  app.querySelectorAll('.overlay').forEach((o) => o.remove())
}

export function openOverlay(
  title: string,
  render: (body: HTMLElement) => void,
  opts?: { theme?: string },
) {
  closeOverlay()
  const ov = document.createElement('div')
  ov.className = 'overlay' + (opts?.theme ? ' reader-overlay' : '')
  if (opts?.theme) ov.dataset.theme = opts.theme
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
